/**
 * Dental benefits out of an eligibility answer (X12 271), for the front desk and treatment estimates:
 *
 *   annualMaximum   { total, remaining, period }      benefit code F (limitation), service type 35 / 30
 *   deductible      { total, remaining }              code C on dental service types
 *   categories      [{ key, label, coveragePercent, patientPercent }]
 *                   coinsurance (code A) per dental service type; coverage = 100 - patient share
 *   orthodontics    { lifetimeMaximum, remaining, coveragePercent, ageLimit }
 *   frequencies     [{ procedureCode, serviceType, label, limit, lastServiceDate }]
 *   waitingPeriods / notes  free text the payer sends with limitations (waiting periods, missing-tooth clause …)
 *
 * fromMedicalNetwork(json)  Optum's JSON 271 (benefitsInformation[])
 * fromAvaility(plan)        Availity coverages (plans[].benefits[])
 *
 * Pure: no network, no database. Payers fill the 271 unevenly: anything not sent is null or empty,
 * never guessed. Field names follow the published schemas and have not yet been run against a live
 * dental payer from here.
 */

// X12 service type codes used for dental benefits, grouped the way dental plans describe them.
const DENTAL_TYPES = {
  '35': { key: 'dental', label: 'Dental care (general)' },
  '23': { key: 'diagnostic', label: 'Diagnostic', group: 'preventive' },
  '41': { key: 'preventive', label: 'Routine (preventive)', group: 'preventive' },
  '25': { key: 'restorative', label: 'Restorative (fillings)', group: 'basic' },
  '24': { key: 'periodontics', label: 'Periodontics', group: 'basic' },
  '26': { key: 'endodontics', label: 'Endodontics', group: 'basic' },
  '40': { key: 'oral_surgery', label: 'Oral surgery', group: 'basic' },
  '36': { key: 'crowns', label: 'Crowns', group: 'major' },
  '39': { key: 'prosthodontics', label: 'Prosthodontics (bridges, dentures)', group: 'major' },
  '27': { key: 'maxillofacial', label: 'Maxillofacial prosthetics', group: 'major' },
  '37': { key: 'accident', label: 'Dental accident' },
  '28': { key: 'adjunctive', label: 'Adjunctive dental services' },
  '38': { key: 'orthodontics', label: 'Orthodontics', group: 'orthodontics' },
};
const isDentalType = (code) => Object.prototype.hasOwnProperty.call(DENTAL_TYPES, String(code));

const money = (v) => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const pct = (v) => {
  if (v === undefined || v === null || v === '' || Number.isNaN(Number(v))) return null;
  const n = Number(v);
  return Math.round(n <= 1 ? n * 100 : n); // 271 sends 0.2 for 20 %; some feeds send 20
};
const fromYmd = (v) => {
  const s = String(v || '');
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return null;
};
const inNetwork = (b) => !b.inPlanNetworkIndicatorCode || ['Y', 'W'].includes(String(b.inPlanNetworkIndicatorCode));
const typesOf = (b) => (Array.isArray(b.serviceTypeCodes) ? b.serviceTypeCodes.map(String) : []);
const isIndividual = (b) => !b.coverageLevelCode || String(b.coverageLevelCode) === 'IND';
const textOf = (b) => (Array.isArray(b.additionalInformation) ? b.additionalInformation : [])
  .map((x) => x && (x.description || x.text)).filter(Boolean).join(' ');

// Time period qualifiers (X12 615 / EB06): how the payer counts a limit.
const PERIOD = { 6: 'hour', 7: 'day', 21: 'year', 22: 'service year', 23: 'calendar year', 24: 'year to date', 25: 'contract', 26: 'episode', 27: 'visit', 28: 'outlier', 29: 'remaining', 30: 'exceeded', 31: 'not exceeded', 32: 'lifetime', 33: 'lifetime remaining', 34: 'month', 35: 'week', 36: 'admission' };
const PLURAL = { hour: 'hours', day: 'days', year: 'years', month: 'months', week: 'weeks', visit: 'visits' };

/** "2 per 12 months" out of benefitsServiceDelivery ({ quantity, timePeriodQualifierCode, numOfPeriods }). */
function limitText(b) {
  const list = Array.isArray(b.benefitsServiceDelivery) ? b.benefitsServiceDelivery : [];
  for (const d of list) {
    const qty = d.quantity || d.benefitQuantity;
    const unit = PERIOD[Number(d.timePeriodQualifierCode)] || null;
    const n = Number(d.numOfPeriods || d.numberOfPeriods || 1);
    if (qty && unit) return `${Number(qty)} per ${n > 1 ? `${n} ${PLURAL[unit] || unit}` : unit}`;
    if (qty) return `${Number(qty)} allowed`;
  }
  if (b.benefitQuantity) {
    const unit = PERIOD[Number(b.timeQualifierCode)] || null;
    return `${Number(b.benefitQuantity)}${unit ? ` per ${unit}` : ' allowed'}`;
  }
  return null;
}

function lastServiceOf(b) {
  const d = b.benefitsDateInformation || {};
  return fromYmd(d.latestVisitOrConsultation || d.lastVisit || d.service || d.dateOfLastUpdate || null);
}

/** Optum's JSON 271 → the dental summary, or null when the answer carries no dental benefits. */
function fromMedicalNetwork(json) {
  const all = Array.isArray(json && json.benefitsInformation) ? json.benefitsInformation : [];
  const rows = all.filter((b) => typesOf(b).some(isDentalType) && inNetwork(b));
  if (!rows.length) return null;

  const has = (b, code) => typesOf(b).includes(code);
  const first = (pred) => rows.find(pred) || null;

  // Annual maximum: limitation (F) with an amount, on general dental (35) — calendar or service year;
  // "remaining" comes as time qualifier 29.
  const maxRows = rows.filter((b) => b.code === 'F' && money(b.benefitAmount) !== null && has(b, '35') && isIndividual(b));
  const maxTotal = maxRows.find((b) => ['23', '22', '21', '25'].includes(String(b.timeQualifierCode)));
  const maxLeft = maxRows.find((b) => String(b.timeQualifierCode) === '29');
  const annualMaximum = maxTotal || maxLeft ? {
    total: maxTotal ? money(maxTotal.benefitAmount) : null,
    remaining: maxLeft ? money(maxLeft.benefitAmount) : null,
    period: maxTotal ? PERIOD[Number(maxTotal.timeQualifierCode)] : null,
  } : null;

  const dedTotal = first((b) => b.code === 'C' && has(b, '35') && isIndividual(b) && ['23', '22', '21'].includes(String(b.timeQualifierCode)));
  const dedLeft = first((b) => b.code === 'C' && has(b, '35') && isIndividual(b) && String(b.timeQualifierCode) === '29');
  const deductible = dedTotal || dedLeft ? {
    total: dedTotal ? money(dedTotal.benefitAmount) : null,
    remaining: dedLeft ? money(dedLeft.benefitAmount) : null,
  } : null;

  // Coverage by category: coinsurance (A) is what the PATIENT pays.
  const categories = [];
  for (const [code, t] of Object.entries(DENTAL_TYPES)) {
    if (code === '35') continue;
    const row = first((b) => b.code === 'A' && has(b, code) && !b.procedureCode && !(b.compositeMedicalProcedureIdentifier));
    if (!row || pct(row.benefitPercent) === null) continue;
    const patientPercent = pct(row.benefitPercent);
    categories.push({ key: t.key, label: t.label, group: t.group || null, serviceType: code, patientPercent, coveragePercent: 100 - patientPercent });
  }

  // Orthodontics: lifetime maximum (time 32) and what is left of it (33), age limit if sent.
  const orthoMax = first((b) => b.code === 'F' && has(b, '38') && String(b.timeQualifierCode) === '32' && money(b.benefitAmount) !== null);
  const orthoLeft = first((b) => b.code === 'F' && has(b, '38') && String(b.timeQualifierCode) === '33' && money(b.benefitAmount) !== null);
  const orthoCat = categories.find((c) => c.key === 'orthodontics');
  const orthoAge = first((b) => has(b, '38') && /age/i.test(textOf(b)));
  const orthodontics = orthoMax || orthoLeft || orthoCat ? {
    lifetimeMaximum: orthoMax ? money(orthoMax.benefitAmount) : null,
    remaining: orthoLeft ? money(orthoLeft.benefitAmount) : null,
    coveragePercent: orthoCat ? orthoCat.coveragePercent : null,
    ageLimit: orthoAge ? textOf(orthoAge) : null,
  } : null;

  // Frequency limits: limitations carrying a quantity, usually per procedure code (D0120, D1110, D0274 …).
  const frequencies = [];
  for (const b of rows) {
    if (b.code !== 'F' || money(b.benefitAmount) !== null) continue;
    const limit = limitText(b);
    if (!limit) continue;
    const proc = (b.compositeMedicalProcedureIdentifier && b.compositeMedicalProcedureIdentifier.procedureCode) || b.procedureCode || null;
    const st = typesOf(b).find(isDentalType);
    frequencies.push({
      procedureCode: proc, serviceType: st || null,
      label: (b.compositeMedicalProcedureIdentifier && b.compositeMedicalProcedureIdentifier.description) || (st && DENTAL_TYPES[st].label) || proc,
      limit, lastServiceDate: lastServiceOf(b),
    });
  }

  const notes = [...new Set(rows.map(textOf).filter(Boolean))];
  return {
    annualMaximum, deductible, categories, orthodontics, frequencies,
    waitingPeriods: notes.filter((t) => /waiting/i.test(t)),
    missingToothClause: notes.some((t) => /missing tooth/i.test(t)) ? notes.find((t) => /missing tooth/i.test(t)) : null,
    notes: notes.filter((t) => !/waiting|missing tooth/i.test(t)).slice(0, 20),
  };
}

/**
 * Availity coverages → the same summary. Availity groups amounts per benefit:
 * plans[0].benefits[] = { type (service type), name, amounts: { coInsurance, deductibles, maximums, limitations … } }.
 */
function fromAvaility(plan) {
  const list = Array.isArray(plan && plan.benefits) ? plan.benefits : [];
  const rows = list.filter((b) => isDentalType(b.type || b.serviceTypeCode || b.code));
  if (!rows.length) return null;
  const code = (b) => String(b.type || b.serviceTypeCode || b.code);
  const entry = (group) => {
    if (!group) return null;
    const arr = Array.isArray(group) ? group : (group.inNetwork || group.notApplicableNetwork || group.outOfNetwork || []);
    return arr.find((x) => /individual/i.test(String(x.level || x.coverageLevel || ''))) || arr[0] || null;
  };
  const general = rows.find((b) => code(b) === '35') || {};
  const ga = general.amounts || {};
  const max = entry(ga.maximums || ga.maximum || ga.benefitMaximum);
  const ded = entry(ga.deductibles || ga.deductible);
  const categories = [];
  for (const b of rows) {
    const c = code(b);
    if (c === '35') continue;
    const co = entry((b.amounts || {}).coInsurance || (b.amounts || {}).coinsurance);
    const p = co ? pct(co.amount !== undefined ? co.amount : co.percent) : null;
    if (p === null) continue;
    categories.push({ key: DENTAL_TYPES[c].key, label: DENTAL_TYPES[c].label, group: DENTAL_TYPES[c].group || null, serviceType: c, patientPercent: p, coveragePercent: 100 - p });
  }
  const frequencies = [];
  for (const b of rows) {
    const lims = (b.amounts && (b.amounts.limitations || b.amounts.frequencies)) || [];
    for (const l of (Array.isArray(lims) ? lims : entry(lims) ? [entry(lims)] : [])) {
      const qty = l.quantity || l.amount;
      if (!qty) continue;
      frequencies.push({
        procedureCode: l.procedureCode || null, serviceType: code(b), label: l.description || DENTAL_TYPES[code(b)].label,
        limit: `${Number(qty)}${l.period || l.timePeriod ? ` per ${String(l.period || l.timePeriod).toLowerCase()}` : ' allowed'}`,
        lastServiceDate: fromYmd(l.lastServiceDate || l.lastVisitDate),
      });
    }
  }
  const ortho = rows.find((b) => code(b) === '38');
  const orthoMax = ortho ? entry((ortho.amounts || {}).maximums || (ortho.amounts || {}).lifetimeMaximum) : null;
  const orthoCat = categories.find((c) => c.key === 'orthodontics');
  const notes = rows.flatMap((b) => (Array.isArray(b.additionalInformation) ? b.additionalInformation : [])
    .map((x) => x && (x.description || x.text))).filter(Boolean);
  return {
    annualMaximum: max ? { total: money(max.amount !== undefined ? max.amount : max.totalAmount), remaining: money(max.remaining !== undefined ? max.remaining : max.remainingAmount), period: null } : null,
    deductible: ded ? { total: money(ded.amount !== undefined ? ded.amount : ded.totalAmount), remaining: money(ded.remaining !== undefined ? ded.remaining : ded.remainingAmount) } : null,
    categories,
    orthodontics: orthoMax || orthoCat ? {
      lifetimeMaximum: orthoMax ? money(orthoMax.amount !== undefined ? orthoMax.amount : orthoMax.totalAmount) : null,
      remaining: orthoMax ? money(orthoMax.remaining !== undefined ? orthoMax.remaining : orthoMax.remainingAmount) : null,
      coveragePercent: orthoCat ? orthoCat.coveragePercent : null, ageLimit: null,
    } : null,
    frequencies,
    waitingPeriods: notes.filter((t) => /waiting/i.test(t)),
    missingToothClause: notes.find((t) => /missing tooth/i.test(t)) || null,
    notes: notes.filter((t) => !/waiting|missing tooth/i.test(t)).slice(0, 20),
  };
}

module.exports = { fromMedicalNetwork, fromAvaility, DENTAL_TYPES, isDentalType };
