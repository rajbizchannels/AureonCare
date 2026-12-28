// Recurring patient memberships (migration 113): a plan billed every month, quarter or year,
// with included sessions per period and a discount on other services.
//
// Two ways to bill:
//   invoice — the practice issues an invoice at the start of each period (the daily job
//             runBilling); the patient pays it any way the practice accepts (card link, portal,
//             cash). An invoice more than 14 days overdue puts the membership "past due"
//             (benefits pause) until it is paid.
//   card    — a Stripe subscription on the PRACTICE's own connected account (Card payments):
//             the patient enters their card once on Stripe's page; each renewal is charged
//             automatically and recorded here from the Connect webhook (invoice.paid).

const platformBilling = require('./platformBilling');
const { practiceCurrency } = require('./planCatalog');
const connect = require('./stripeConnect');

const INTERVAL_MONTHS = { month: 1, quarter: 3, year: 12 };
const err = (status, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, ...extra });
const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

/** start + n intervals, keeping the day of the month where possible (31 Jan + 1 month → 28/29 Feb). */
function addInterval(date, interval, n = 1) {
  const d = new Date(`${ymd(date)}T00:00:00Z`);
  const day = d.getUTCDate();
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + INTERVAL_MONTHS[interval] * n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return ymd(t);
}

function validatePlan(b) {
  if (!String(b.name || '').trim()) return 'A plan needs a name.';
  if (!(Number(b.price) >= 0)) return 'Price must be zero or more.';
  if (b.billing_interval && !INTERVAL_MONTHS[b.billing_interval]) return 'billing_interval is month, quarter or year.';
  if (b.included_sessions != null && b.included_sessions !== '' && !(Number.isInteger(Number(b.included_sessions)) && Number(b.included_sessions) >= 0)) return 'included_sessions is a whole number (empty = unlimited).';
  if (b.discount_percent != null && !(Number(b.discount_percent) >= 0 && Number(b.discount_percent) <= 100)) return 'discount_percent is 0–100.';
  if (b.min_term_periods != null && !(Number(b.min_term_periods) >= 1 && Number(b.min_term_periods) <= 36)) return 'min_term_periods is 1–36.';
  return null;
}

// ── Plans come from Offerings (migration 129) ───────────────────────────────────────────────
// A plan is an offering of kind 'membership': the offering holds the catalogue entry (name, description,
// category, active, online); membership_plans holds the billing terms. A plan can be joined only while its
// offering is active and not deleted. PLAN_SQL selects plans with the offering's name and description.
const PLAN_SQL = `SELECT p.id, p.price, p.billing_interval, p.included_sessions, p.included_offering_ids, p.discount_percent, p.signup_fee,
         p.min_term_periods, p.available_online, p.is_active, p.created_by, p.created_at, p.updated_at,
         COALESCE(o.name, p.name) AS name, COALESCE(o.description, p.description) AS description,
         p.offering_id, o.category_id AS offering_category_id,
         (p.is_active AND (o.id IS NULL OR (o.is_active AND o.deleted_at IS NULL))) AS available,
         o.deleted_at AS offering_deleted_at
    FROM membership_plans p LEFT JOIN healthcare_offerings o ON o.id = p.offering_id`;

/** Create or update the offering behind a plan, with its membership price line. Returns the offering id. */
async function syncPlanOffering(db, plan) {
  let offeringId = plan.offering_id;
  if (!offeringId) {
    let { rows: [cat] } = await db.query("SELECT id FROM service_categories WHERE lower(name) = 'memberships' AND deleted_at IS NULL LIMIT 1");
    if (!cat) {
      ({ rows: [cat] } = await db.query(
        "INSERT INTO service_categories (name, description, is_active) VALUES ('Memberships', 'Membership plans billed every month, quarter or year', true) RETURNING id"));
    }
    const { rows: [o] } = await db.query(
      `INSERT INTO healthcare_offerings (name, description, category_id, is_active, available_online, offering_kind)
       VALUES ($1, $2, $3, $4, $5, 'membership') RETURNING id`,
      [plan.name, plan.description || null, cat.id, plan.is_active !== false, Boolean(plan.available_online)]);
    offeringId = o.id;
    await db.query('UPDATE membership_plans SET offering_id = $2 WHERE id = $1', [plan.id, offeringId]);
  } else {
    await db.query(
      `UPDATE healthcare_offerings SET name = $2, description = $3, is_active = $4, available_online = $5, offering_kind = 'membership', updated_at = now()
        WHERE id = $1`, [offeringId, plan.name, plan.description || null, plan.is_active !== false, Boolean(plan.available_online)]);
  }
  const label = `Per ${plan.billing_interval || 'month'}`;
  const { rowCount } = await db.query(
    "UPDATE offering_pricing SET base_price = $2, final_price = $2, pricing_name = $3, updated_at = now() WHERE offering_id = $1 AND pricing_type = 'membership'",
    [offeringId, Number(plan.price), label]);
  if (!rowCount) {
    await db.query("INSERT INTO offering_pricing (offering_id, pricing_type, pricing_name, base_price, final_price, is_active) VALUES ($1, 'membership', $2, $3, $3, true)",
      [offeringId, label, Number(plan.price)]);
  }
  return offeringId;
}

/** After an offering is edited in Offerings: keep the plan's own copy of the name in step (used on invoices). */
async function onOfferingChanged(db, offeringId) {
  await db.query(
    `UPDATE membership_plans p SET name = o.name, description = o.description, available_online = o.available_online, updated_at = now()
       FROM healthcare_offerings o WHERE o.id = p.offering_id AND o.id = $1`, [offeringId]).catch((e) => { if (e.code !== '42P01' && e.code !== '42703') throw e; });
}

async function tx(pool, schema, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO ${schema}, public, control`);
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}

/** The invoice for one period (idempotent on membership + period start). */
async function invoiceForPeriod(db, m, plan, periodStart, periodEnd, { status = 'sent', signupFee = 0, paid = 0 } = {}) {
  const total = Math.round((Number(m.price) + Number(signupFee || 0)) * 100) / 100;
  const number = (await db.query('SELECT generate_invoice_number() AS n')).rows[0].n;
  const { rows: [inv] } = await db.query(
    `INSERT INTO billing_invoices (invoice_number, patient_id, status, issue_date, due_date, subtotal, discount_amount, tax_amount, total_amount,
                                   amount_paid, balance_due, notes, membership_id, membership_period_start)
     VALUES ($1, $2, $3, $4::date, $4::date, $5::numeric, 0, 0, $5::numeric, $6::numeric, $5::numeric - $6::numeric, $7, $8, $4::date)
     ON CONFLICT (membership_id, membership_period_start) WHERE membership_id IS NOT NULL DO NOTHING RETURNING *`,
    [number, m.patient_id, status, periodStart, total, paid, `Membership: ${plan.name} (${periodStart} to ${periodEnd})`, m.id]);
  if (!inv) return null;
  await db.query(
    `INSERT INTO billing_invoice_items (invoice_id, description, quantity, unit_price, discount_percent, total, sort_order)
     VALUES ($1, $2, 1, $3, 0, $3, 0)`, [inv.id, `${plan.name} — ${periodStart} to ${periodEnd}`, Number(m.price)]);
  if (Number(signupFee) > 0) {
    await db.query(`INSERT INTO billing_invoice_items (invoice_id, description, quantity, unit_price, discount_percent, total, sort_order)
                    VALUES ($1, 'Joining fee', 1, $2, 0, $2, 1)`, [inv.id, Number(signupFee)]);
  }
  return inv;
}

/**
 * Enrols a patient. Invoice billing: active at once, first invoice issued. Card billing: pending
 * until the patient completes Stripe's page (returns its URL).
 */
async function enroll(pool, schema, practiceId, { patientId, planId, billingMethod = 'invoice', startDate, successUrl, cancelUrl, actorId, patientEmail }) {
  if (!['invoice', 'card'].includes(billingMethod)) throw err(400, 'billing_method is invoice or card.');
  const start = startDate || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) throw err(400, 'start_date must be YYYY-MM-DD.');
  if (billingMethod === 'card') {
    const st = await connect.status(pool, practiceId);
    if (!st.ready) throw err(409, 'Card payments are not set up for this practice (Settings → Card payments).', { code: 'card_payments_not_ready' });
  }
  const created = await tx(pool, schema, async (db) => {
    const { rows: [plan] } = await db.query(`${PLAN_SQL} WHERE p.id::text = $1`, [planId]);
    if (!plan || !plan.available) throw err(404, 'Membership plan not found or no longer offered.');
    const { rows: [pt] } = await db.query('SELECT id, email FROM patients WHERE id::text = $1::text', [patientId]);
    if (!pt) throw err(404, 'Patient not found.');
    const { rows: [dup] } = await db.query("SELECT id FROM patient_memberships WHERE patient_id = $1 AND plan_id = $2 AND status IN ('pending_payment', 'active', 'past_due')", [pt.id, plan.id]);
    if (dup) throw err(409, 'The patient already has this membership.');
    const end = addInterval(start, plan.billing_interval);
    const { rows: [m] } = await db.query(
      `INSERT INTO patient_memberships (patient_id, plan_id, status, billing_method, price, billing_interval, included_sessions, start_date,
                                        current_period_start, current_period_end, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [pt.id, plan.id, billingMethod === 'card' ? 'pending_payment' : 'active', billingMethod, plan.price, plan.billing_interval, plan.included_sessions,
        start, billingMethod === 'card' ? null : start, billingMethod === 'card' ? null : end, actorId || null]);
    let invoice = null;
    if (billingMethod === 'invoice') invoice = await invoiceForPeriod(db, m, plan, start, end, { signupFee: plan.signup_fee });
    return { membership: m, plan, invoice, email: patientEmail || pt.email };
  });
  if (billingMethod !== 'card') return created;
  // Stripe subscription on the practice's own account.
  const { membership: m, plan } = created;
  try {
    const { rows: [p] } = await pool.query('SELECT stripe_account_id FROM public.practices WHERE id::text = $1::text', [practiceId]);
    const currency = (await practiceCurrency(pool, practiceId)) || 'eur';
    const months = INTERVAL_MONTHS[plan.billing_interval];
    const meta = { aureoncare_kind: 'membership', practice_id: String(practiceId), membership_id: String(m.id) };
    const fee = connect.feeBps();
    const session = await platformBilling.stripe().checkout.sessions.create({
      mode: 'subscription',
      line_items: [
        { quantity: 1, price_data: { currency, unit_amount: connect.toMinor(plan.price, currency), product_data: { name: plan.name },
          recurring: months === 12 ? { interval: 'year' } : { interval: 'month', interval_count: months } } },
        ...(Number(plan.signup_fee) > 0 ? [{ quantity: 1, price_data: { currency, unit_amount: connect.toMinor(plan.signup_fee, currency), product_data: { name: 'Joining fee' } } }] : []),
      ],
      subscription_data: { metadata: meta, ...(fee ? { application_fee_percent: fee / 100 } : {}) },
      metadata: meta,
      client_reference_id: String(m.id),
      ...(created.email ? { customer_email: created.email } : {}),
      success_url: successUrl, cancel_url: cancelUrl || successUrl,
    }, { stripeAccount: p.stripe_account_id });
    await pool.query(`UPDATE ${schema}.patient_memberships SET checkout_session_id = $2 WHERE id = $1`, [m.id, session.id]);
    return { ...created, checkoutUrl: session.url };
  } catch (e) {
    await pool.query(`DELETE FROM ${schema}.patient_memberships WHERE id = $1 AND status = 'pending_payment'`, [m.id]);
    throw e;
  }
}

/**
 * Daily job for invoice-billed memberships, in every practice: ends those cancelled at period
 * end, issues the next period's invoice, and marks memberships past due (or active again).
 */
async function runBilling(pool, { today } = {}) {
  const day = today || new Date().toISOString().slice(0, 10);
  const { rows: tenants } = await pool.query("SELECT schema_name FROM control.tenants WHERE status = 'active'");
  const out = { practices: 0, renewed: 0, ended: 0, pastDue: 0, reactivated: 0 };
  for (const { schema_name: schema } of tenants) {
    if (!/^[a-z_][a-z0-9_]*$/.test(schema)) continue;
    try {
      const { rows: [has] } = await pool.query(`SELECT to_regclass('${schema}.patient_memberships') AS t`);
      if (!has.t) continue;
      const { rows: due } = await pool.query(
        `SELECT id FROM ${schema}.patient_memberships WHERE billing_method = 'invoice' AND status IN ('active', 'past_due') AND current_period_end <= $1`, [day]);
      const { rows: [{ n: any }] } = await pool.query(`SELECT count(*)::int AS n FROM ${schema}.patient_memberships WHERE status IN ('active', 'past_due')`);
      if (!any) continue;
      out.practices += 1;
      for (const { id } of due) {
        await tx(pool, schema, async (db) => {
          // Catch up period by period (a job that did not run for a while issues each missed period once).
          for (let guard = 0; guard < 24; guard += 1) {
            const { rows: [m] } = await db.query('SELECT * FROM patient_memberships WHERE id = $1 FOR UPDATE', [id]);
            if (!m || !['active', 'past_due'].includes(m.status) || ymd(m.current_period_end) > day) return;
            if (m.cancel_at_period_end) {
              await db.query("UPDATE patient_memberships SET status = 'ended', ended_at = now(), updated_at = now() WHERE id = $1", [m.id]);
              out.ended += 1; return;
            }
            const { rows: [plan] } = await db.query('SELECT * FROM membership_plans WHERE id = $1', [m.plan_id]);
            const start = ymd(m.current_period_end); const end = addInterval(start, m.billing_interval);
            const issued = await invoiceForPeriod(db, m, plan, start, end);
            if (issued) {
              await require('./patientBillingEmails').membershipCharged(db, { patientId: m.patient_id, planName: plan.name, amount: issued.total_amount,
                periodStart: start, periodEnd: end, invoiceNumber: issued.invoice_number, paid: false });
            }
            await db.query('UPDATE patient_memberships SET current_period_start = $2, current_period_end = $3, sessions_used = 0, updated_at = now() WHERE id = $1', [m.id, start, end]);
            out.renewed += 1;
          }
        });
      }
      // Past due: a membership invoice still owed 14+ days after its due date. Paid up again: active.
      const pd = await pool.query(
        `UPDATE ${schema}.patient_memberships m SET status = 'past_due', updated_at = now()
          WHERE m.billing_method = 'invoice' AND m.status = 'active' AND EXISTS (
            SELECT 1 FROM ${schema}.billing_invoices i WHERE i.membership_id = m.id AND i.balance_due > 0
               AND i.status NOT IN ('paid', 'cancelled', 'canceled', 'void') AND i.due_date <= $1::date - 14)`, [day]);
      const re = await pool.query(
        `UPDATE ${schema}.patient_memberships m SET status = 'active', updated_at = now()
          WHERE m.billing_method = 'invoice' AND m.status = 'past_due' AND NOT EXISTS (
            SELECT 1 FROM ${schema}.billing_invoices i WHERE i.membership_id = m.id AND i.balance_due > 0
               AND i.status NOT IN ('paid', 'cancelled', 'canceled', 'void') AND i.due_date <= $1::date - 14)`, [day]);
      out.pastDue += pd.rowCount; out.reactivated += re.rowCount;
    } catch (e) {
      console.error(`[memberships] billing for ${schema} failed:`, e.message);
    }
  }
  return out;
}

/** Periods completed or under way since the start (for the minimum term). */
function periodsServed(m, today = new Date().toISOString().slice(0, 10)) {
  let n = 0; let d = ymd(m.start_date);
  while (d <= today && n < 400) { n += 1; d = addInterval(m.start_date, m.billing_interval, n); }
  return n;
}

/**
 * Cancels: at the end of the current period (default) or immediately. The minimum term applies
 * to the patient; staff may override it with `force`.
 */
async function cancel(pool, schema, practiceId, membershipId, { immediately = false, force = false, byPatient = false } = {}) {
  return tx(pool, schema, async (db) => {
    const { rows: [m] } = await db.query('SELECT m.*, p.min_term_periods FROM patient_memberships m JOIN membership_plans p ON p.id = m.plan_id WHERE m.id::text = $1 FOR UPDATE', [membershipId]);
    if (!m) throw err(404, 'Membership not found.');
    if (!['active', 'past_due', 'pending_payment'].includes(m.status)) throw err(409, `This membership is ${m.status}.`);
    if (byPatient && immediately) throw err(400, 'Patients cancel at the end of the current period.');
    // Minimum term: the membership may not END before start + min_term periods. Cancelling at the
    // period end ends it at current_period_end; cancelling immediately ends it today.
    if (m.status !== 'pending_payment' && !force) {
      const until = addInterval(m.start_date, m.billing_interval, Number(m.min_term_periods || 1));
      const endsOn = immediately ? new Date().toISOString().slice(0, 10) : ymd(m.current_period_end || addInterval(m.start_date, m.billing_interval));
      if (endsOn < until) throw err(409, `This plan has a minimum term until ${until}; it can be cancelled to end then.`, { code: 'min_term', until });
    }
    if (m.stripe_subscription_id) {
      const { rows: [p] } = await db.query('SELECT stripe_account_id FROM public.practices WHERE id::text = $1::text', [practiceId]);
      const opts = { stripeAccount: p && p.stripe_account_id };
      if (immediately) await platformBilling.stripe().subscriptions.cancel(m.stripe_subscription_id, {}, opts);
      else await platformBilling.stripe().subscriptions.update(m.stripe_subscription_id, { cancel_at_period_end: true }, opts);
    }
    const { rows: [u] } = immediately || m.status === 'pending_payment'
      ? await db.query("UPDATE patient_memberships SET status = 'cancelled', cancelled_at = now(), ended_at = now(), cancel_at_period_end = false, updated_at = now() WHERE id = $1 RETURNING *", [m.id])
      : await db.query('UPDATE patient_memberships SET cancel_at_period_end = true, cancelled_at = now(), updated_at = now() WHERE id = $1 RETURNING *', [m.id]);
    return u;
  });
}

/** The patient's active membership that covers this appointment and still has sessions left. */
async function coveringMembership(db, patientId, offeringId) {
  const { rows } = await db.query(
    `SELECT m.*, p.included_offering_ids, p.name AS plan_name FROM patient_memberships m JOIN membership_plans p ON p.id = m.plan_id
      WHERE m.patient_id = $1 AND m.status = 'active' AND (m.included_sessions IS NULL OR m.sessions_used < m.included_sessions)
        AND (m.included_sessions IS NULL OR m.included_sessions > 0)
        AND (cardinality(p.included_offering_ids) = 0 OR $2::uuid = ANY(p.included_offering_ids))
      ORDER BY (m.included_sessions IS NULL), m.current_period_end LIMIT 1`, [patientId, offeringId || null]);
  return rows[0] || null;
}

/** Counts a completed visit against the patient's membership (once per appointment). */
async function recordUse(db, appointment, { membershipId, note } = {}) {
  if (!appointment) return null;
  const m = membershipId
    ? (await db.query("SELECT * FROM patient_memberships WHERE id::text = $1 AND patient_id = $2 AND status = 'active'", [membershipId, appointment.patient_id])).rows[0]
    : await coveringMembership(db, appointment.patient_id, appointment.offering_id);
  if (!m) return null;
  if (m.included_sessions != null && m.sessions_used >= m.included_sessions) throw err(409, 'No sessions left in this period.');
  const { rows: [u] } = await db.query(
    `INSERT INTO membership_usage (membership_id, appointment_id, period_start, note) VALUES ($1, $2, $3, $4)
     ON CONFLICT (appointment_id) DO NOTHING RETURNING *`, [m.id, appointment.id || null, m.current_period_start || m.start_date, note || null]);
  if (!u) return null;
  await db.query('UPDATE patient_memberships SET sessions_used = sessions_used + 1, updated_at = now() WHERE id = $1', [m.id]);
  return { membershipId: m.id, usageId: u.id };
}

async function forPatient(db, patientId) {
  const { rows } = await db.query(
    `SELECT m.*, COALESCE(o.name, p.name) AS plan_name, p.discount_percent, p.included_offering_ids, p.min_term_periods, COALESCE(o.description, p.description) AS plan_description, p.offering_id
       FROM patient_memberships m JOIN membership_plans p ON p.id = m.plan_id LEFT JOIN healthcare_offerings o ON o.id = p.offering_id WHERE m.patient_id::text = $1 ORDER BY (m.status IN ('active', 'past_due', 'pending_payment')) DESC, m.created_at DESC`, [patientId]);
  return rows.map((m) => ({
    ...m, sessions_left: m.included_sessions == null ? null : Math.max(0, m.included_sessions - m.sessions_used),
    benefits_active: m.status === 'active',
  }));
}

/** What a member gets right now: discount and sessions left (for invoicing). */
async function benefits(db, patientId) {
  const active = (await forPatient(db, patientId)).filter((m) => m.status === 'active');
  return {
    member: active.length > 0,
    discountPercent: active.reduce((d, m) => Math.max(d, Number(m.discount_percent || 0)), 0),
    memberships: active.map((m) => ({ id: m.id, plan: m.plan_name, sessionsLeft: m.sessions_left, periodEnd: m.current_period_end })),
  };
}

// ── Connect webhook (card-billed memberships) ────────────────────────────────────
async function schemaForAccount(pool, account, practiceId) {
  const { rows: [t] } = await pool.query(
    `SELECT t.schema_name, p.id AS practice_id FROM public.practices p JOIN control.tenants t ON t.practice_id = p.id AND t.status = 'active'
      WHERE p.stripe_account_id = $1 AND ($2::text IS NULL OR p.id::text = $2)`, [account || '', practiceId || null]);
  return t && /^[a-z_][a-z0-9_]*$/.test(t.schema_name) ? t : null;
}
const subIdOf = (inv) => (typeof inv.subscription === 'string' ? inv.subscription : inv.subscription && inv.subscription.id)
  || (inv.parent && inv.parent.subscription_details && inv.parent.subscription_details.subscription) || null;

/** checkout.session.completed (mode subscription): the membership starts. */
async function onCheckoutCompleted(pool, event) {
  const s = event.data.object;
  const meta = s.metadata || {};
  if (meta.aureoncare_kind !== 'membership') return { handled: false };
  const t = await schemaForAccount(pool, event.account, meta.practice_id);
  if (!t) return { handled: false, reason: 'account_mismatch' };
  const subId = typeof s.subscription === 'string' ? s.subscription : s.subscription && s.subscription.id;
  const customer = typeof s.customer === 'string' ? s.customer : s.customer && s.customer.id;
  const { rows: [cur] } = await pool.query(`SELECT * FROM ${t.schema_name}.patient_memberships WHERE id::text = $1`, [meta.membership_id]);
  if (!cur || !['pending_payment', 'active'].includes(cur.status)) return { handled: false, reason: 'no_membership' };
  const start = cur.current_period_start ? ymd(cur.current_period_start) : new Date().toISOString().slice(0, 10);
  const end = cur.current_period_end ? ymd(cur.current_period_end) : addInterval(start, cur.billing_interval);
  const { rows: [m] } = await pool.query(
    `UPDATE ${t.schema_name}.patient_memberships SET status = 'active', stripe_subscription_id = $2, stripe_customer_id = $3,
            current_period_start = $4, current_period_end = $5, updated_at = now() WHERE id = $1 RETURNING *`,
    [cur.id, subId, customer, start, end]);
  return { handled: Boolean(m), membershipId: m && m.id };
}

/** invoice.paid: a period is paid — recorded as an invoice and a card payment; the period moves on. */
async function onInvoicePaid(pool, event) {
  const inv = event.data.object;
  const subId = subIdOf(inv);
  if (!subId) return { handled: false };
  const t = await schemaForAccount(pool, event.account);
  if (!t) return { handled: false, reason: 'account_not_connected' };
  return tx(pool, t.schema_name, async (db) => {
    const { rows: [m] } = await db.query('SELECT * FROM patient_memberships WHERE stripe_subscription_id = $1 FOR UPDATE', [subId]);
    if (!m) return { handled: false, reason: 'no_membership' };
    const { rows: [plan] } = await db.query('SELECT * FROM membership_plans WHERE id = $1', [m.plan_id]);
    const line = (inv.lines && inv.lines.data || []).find((l) => l.period) || {};
    const pStart = line.period ? ymd(new Date(line.period.start * 1000)) : new Date().toISOString().slice(0, 10);
    const pEnd = line.period ? ymd(new Date(line.period.end * 1000)) : addInterval(pStart, m.billing_interval);
    const currency = String(inv.currency || 'eur').toLowerCase();
    const amount = connect.fromMinor(inv.amount_paid || 0, currency);
    const local = await invoiceForPeriod(db, { ...m, price: amount }, plan, pStart, pEnd, { status: 'paid', paid: amount });
    if (local) {
      const number = (await db.query('SELECT generate_billing_payment_number() AS n')).rows[0].n;
      const intent = typeof inv.payment_intent === 'string' ? inv.payment_intent : null;
      await db.query(
        `INSERT INTO billing_payments (payment_number, invoice_id, patient_id, amount, payment_method, payment_date, status, transaction_id, notes,
                                       stripe_payment_intent_id, stripe_invoice_id)
         VALUES ($1, $2, $3, $4, 'credit_card', now(), 'completed', $5, 'Membership paid by card (Stripe)', $6, $5)
         ON CONFLICT (stripe_invoice_id) WHERE stripe_invoice_id IS NOT NULL DO NOTHING`,
        [number, local.id, m.patient_id, amount, inv.id, intent]);
      await require('./patientBillingEmails').membershipCharged(db, { patientId: m.patient_id, planName: plan.name, amount,
        periodStart: pStart, periodEnd: pEnd, invoiceNumber: local.invoice_number, paid: true });
    }
    const newPeriod = !m.current_period_start || ymd(m.current_period_start) !== pStart;
    await db.query(
      `UPDATE patient_memberships SET status = 'active', current_period_start = $2, current_period_end = $3,
              sessions_used = CASE WHEN $4 THEN 0 ELSE sessions_used END, updated_at = now() WHERE id = $1`, [m.id, pStart, pEnd, newPeriod]);
    return { handled: true, membershipId: m.id, recorded: Boolean(local) };
  });
}

async function onInvoiceFailed(pool, event) {
  const subId = subIdOf(event.data.object);
  const t = subId && await schemaForAccount(pool, event.account);
  if (!t) return { handled: false };
  const r = await pool.query(`UPDATE ${t.schema_name}.patient_memberships SET status = 'past_due', updated_at = now() WHERE stripe_subscription_id = $1 AND status = 'active'
    RETURNING patient_id, plan_id`, [subId]);
  // Told once, when it first goes past due (Stripe's retries do not repeat it).
  if (r.rows[0]) {
    try {
      const { withTenant } = require('../db/tenantClient');
      await withTenant(pool, t.schema_name, async (db) => {
        const { rows: [plan] } = await db.query('SELECT name FROM membership_plans WHERE id = $1', [r.rows[0].plan_id]);
        await require('./patientBillingEmails').membershipChargeFailed(db, { patientId: r.rows[0].patient_id, planName: (plan && plan.name) || 'membership' });
      });
    } catch (e) { console.error('[membership email]', e.message); }
  }
  return { handled: r.rowCount > 0 };
}

/** customer.subscription.updated / deleted: cancellation and status kept in step. */
async function onSubscriptionChanged(pool, event) {
  const sub = event.data.object;
  const t = await schemaForAccount(pool, event.account);
  if (!t) return { handled: false };
  const ended = event.type === 'customer.subscription.deleted' || sub.status === 'canceled';
  const status = ended ? 'ended' : ['past_due', 'unpaid'].includes(sub.status) ? 'past_due' : sub.status === 'active' ? 'active' : null;
  const r = await pool.query(
    `UPDATE ${t.schema_name}.patient_memberships SET status = COALESCE($2, status), cancel_at_period_end = $3,
            ended_at = CASE WHEN $2 = 'ended' THEN now() ELSE ended_at END, updated_at = now()
      WHERE stripe_subscription_id = $1 AND status NOT IN ('cancelled', 'ended')`, [sub.id, status, Boolean(sub.cancel_at_period_end)]);
  return { handled: r.rowCount > 0 };
}

module.exports = {
  PLAN_SQL, syncPlanOffering, onOfferingChanged,
  INTERVAL_MONTHS, addInterval, validatePlan, enroll, runBilling, cancel, recordUse, coveringMembership, forPatient, benefits, periodsServed,
  onCheckoutCompleted, onInvoicePaid, onInvoiceFailed, onSubscriptionChanged, invoiceForPeriod,
};
