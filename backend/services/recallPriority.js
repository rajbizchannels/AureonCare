/**
 * Recall screening: who to contact first, and how. For each due recall it works out, from the
 * practice's own records, how likely the patient is to rebook and how urgent a call is, with the
 * reasons in plain words, so staff can screen the list and pick up the phone. Rules-based and
 * explainable — it works without any AI provider. The optional AI suggestion (feature
 * 'recall_outreach' in services/ai/featureCatalog.js) builds on the summary from describe().
 */

const DAY = 86400000;
const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
const daysBetween = (a, b) => Math.round((new Date(`${iso(b)}T00:00:00Z`) - new Date(`${iso(a)}T00:00:00Z`)) / DAY);

/** History per patient: visits, no-shows, cancellations (two years), and how they answered earlier recalls. */
async function historyFor(db, patientIds) {
  if (!patientIds.length) return new Map();
  const { rows: appts } = await db.query(
    `SELECT patient_id,
            count(*) FILTER (WHERE status = 'completed' AND start_time > now() - interval '24 months')::int AS completed,
            count(*) FILTER (WHERE status IN ('no_show', 'no-show') AND start_time > now() - interval '24 months')::int AS no_shows,
            count(*) FILTER (WHERE status IN ('cancelled', 'canceled') AND start_time > now() - interval '24 months')::int AS cancellations,
            max(start_time) FILTER (WHERE status = 'completed') AS last_visit,
            count(*) FILTER (WHERE start_time > now() AND status NOT IN ('cancelled', 'canceled', 'no_show', 'no-show'))::int AS upcoming
       FROM appointments WHERE patient_id = ANY($1::uuid[]) GROUP BY patient_id`, [patientIds]);
  const { rows: recalls } = await db.query(
    `SELECT patient_id,
            count(*) FILTER (WHERE status IN ('booked', 'done') AND booked_appointment_id IS NOT NULL)::int AS answered,
            count(*) FILTER (WHERE status = 'dismissed')::int AS dismissed
       FROM patient_recalls WHERE patient_id = ANY($1::uuid[]) GROUP BY patient_id`, [patientIds]);
  const out = new Map(patientIds.map((id) => [String(id), { completed: 0, no_shows: 0, cancellations: 0, last_visit: null, upcoming: 0, answered: 0, dismissed: 0 }]));
  for (const r of appts) Object.assign(out.get(String(r.patient_id)) || {}, r);
  for (const r of recalls) Object.assign(out.get(String(r.patient_id)) || {}, r);
  return out;
}

/**
 * Score one due recall. Returns { score 0–100 (contact first = higher), level: high|medium|low,
 * rebook: likely|uncertain|unlikely, channel, reasons[] }.
 */
function scoreRecall(r, h, today = iso(new Date())) {
  const reasons = [];
  const overdue = Math.max(0, daysBetween(r.due_date, today));
  const dueIn = Math.max(0, daysBetween(today, r.due_date));
  let score = 0;

  // Urgency: how far past due.
  if (overdue > 0) {
    score += Math.min(40, 10 + overdue / 3);
    reasons.push(overdue > 60 ? `Overdue by ${Math.round(overdue / 30)} months` : `Overdue by ${overdue} days`);
  } else if (dueIn <= 14) {
    score += 8;
    reasons.push(`Due in ${dueIn} days`);
  }

  // Likelihood to rebook, from the patient's own history.
  const seen = h.completed + h.no_shows;
  const attendance = seen ? h.completed / seen : null;
  let rebookPoints = 0;
  if (h.answered > 0) { rebookPoints += 2; reasons.push(`Booked after ${h.answered === 1 ? 'an earlier recall' : `${h.answered} earlier recalls`}`); }
  if (attendance !== null && attendance >= 0.9 && h.completed >= 2) { rebookPoints += 1; reasons.push('Reliable attender'); }
  if (h.no_shows >= 2) { rebookPoints -= 2; reasons.push(`${h.no_shows} missed appointments in two years`); } else if (h.no_shows === 1) { rebookPoints -= 1; reasons.push('One missed appointment in two years'); }
  if (h.dismissed >= 2) { rebookPoints -= 1; reasons.push('Earlier recalls were dismissed'); }
  if (h.last_visit && daysBetween(h.last_visit, today) > 730) { rebookPoints -= 1; reasons.push('No visit for over two years'); }
  const rebook = rebookPoints >= 2 ? 'likely' : rebookPoints <= -2 ? 'unlikely' : 'uncertain';

  // A personal call is worth most where a nudge changes the outcome: uncertain patients, overdue.
  if (rebook === 'uncertain') score += 20;
  else if (rebook === 'likely') score += 12;
  else score += 6;

  // Contact so far.
  const contacts = Number(r.contact_count || 0);
  const lastContact = r.last_contacted_at ? daysBetween(r.last_contacted_at, today) : null;
  if (!contacts) { score += 15; reasons.push('Not contacted yet'); }
  else if (lastContact !== null && lastContact < 7) { score -= 25; reasons.push(`Contacted ${lastContact === 0 ? 'today' : `${lastContact} days ago`}`); }
  else if (contacts >= 3) { score -= 5; reasons.push(`Contacted ${contacts} times already`); }
  if (contacts >= 1 && r.email && !r.phone) reasons.push('Email reminders sent; no phone number');

  // Already has something booked.
  if (h.upcoming > 0) { score -= 30; reasons.push('Has an upcoming appointment'); }

  const channel = r.phone && (contacts >= 1 || rebook !== 'likely') ? 'phone' : r.email ? 'email' : r.phone ? 'phone' : 'none';
  if (channel === 'none') reasons.push('No phone or email on file');
  score = Math.max(0, Math.min(100, Math.round(score)));
  const level = score >= 55 ? 'high' : score >= 30 ? 'medium' : 'low';
  return { score, level, rebook, channel, reasons };
}

/** Adds `priority` to each due recall row (rows from services/recalls.list). */
async function annotate(db, rows) {
  const due = rows.filter((r) => r.status === 'due');
  const hist = await historyFor(db, [...new Set(due.map((r) => String(r.patient_id)))]);
  return rows.map((r) => (r.status === 'due'
    ? { ...r, priority: scoreRecall(r, hist.get(String(r.patient_id)) || { completed: 0, no_shows: 0, cancellations: 0, upcoming: 0, answered: 0, dismissed: 0 }) }
    : r));
}

/** A short, name-free summary of one recall for the AI outreach suggestion. */
function describe(r) {
  const p = r.priority || {};
  return [
    `Recall: ${r.label}. Due ${iso(r.due_date)}${r.overdue ? ' (overdue)' : ''}.`,
    `Contact attempts so far: ${r.contact_count || 0}${r.last_contacted_at ? `, last on ${iso(r.last_contacted_at)}` : ''}.`,
    `Channels on file: ${[r.phone && 'phone', r.email && 'email'].filter(Boolean).join(', ') || 'none'}.`,
    p.reasons && p.reasons.length ? `Signals: ${p.reasons.join('; ')}.` : '',
    p.rebook ? `Rules-based estimate: rebooking ${p.rebook}; suggested channel ${p.channel}.` : '',
    r.notes ? `Staff notes: ${String(r.notes).slice(0, 500)}` : '',
  ].filter(Boolean).join('\n');
}

module.exports = { scoreRecall, annotate, historyFor, describe };
