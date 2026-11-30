/**
 * Automatic adjustments when an invoice is created for a patient:
 *
 *  1. Member pricing. The patient's active membership discount applies to every line that does not
 *     already carry a bigger discount. A visit already counted against the membership's included
 *     sessions (membership_usage for that appointment) is priced at zero.
 *  2. Deposits. Paid, unused deposits for the patient's visits (one appointment, when given) come
 *     off as "Less deposit paid" lines, never taking the invoice below zero.
 *
 * Both are on by default; the caller can switch either off for one invoice.
 * Lines are { description, quantity, unitPrice, discountPercent, total, offeringId, ... }.
 */
const { round2 } = require('./invoiceHelpers');
const memberships = require('./memberships');
const fees = require('./appointmentFees');

const lineTotal = (l) => round2(Number(l.quantity || 1) * Number(l.unitPrice || 0) * (1 - Number(l.discountPercent || 0) / 100));

async function adjustNewInvoice(db, patientId, items, { appointmentId = null, memberPricing = true, deposits = true } = {}) {
  const out = { items: (items || []).map((l) => ({ ...l, total: l.total != null ? round2(l.total) : lineTotal(l) })), notes: [], depositAppointmentIds: [], changed: false };
  if (!patientId || !out.items.length) return out;

  if (memberPricing) {
    const b = await memberships.benefits(db, patientId);
    if (b.member) {
      // A visit counted against the membership's included sessions costs nothing.
      let included = null;
      if (appointmentId) {
        const { rows: [u] } = await db.query(
          `SELECT u.*, a.offering_id, p.name AS plan_name FROM membership_usage u
             JOIN appointments a ON a.id = u.appointment_id
             JOIN patient_memberships m ON m.id = u.membership_id JOIN membership_plans p ON p.id = m.plan_id
            WHERE u.appointment_id::text = $1`, [appointmentId]);
        if (u) {
          included = out.items.find((l) => u.offering_id && String(l.offeringId || '') === String(u.offering_id)) || out.items[0];
          included.discountPercent = 100;
          included.total = 0;
          included.description = `${included.description || 'Visit'} (included in ${u.plan_name})`;
          out.notes.push(`Visit included in membership (${u.plan_name}).`);
          out.changed = true;
        }
      }
      const pct = Number(b.discountPercent || 0);
      if (pct > 0) {
        let n = 0;
        for (const l of out.items) {
          if (l === included || Number(l.unitPrice || 0) <= 0 || Number(l.discountPercent || 0) >= pct) continue;
          l.discountPercent = pct; l.total = lineTotal(l); n += 1;
        }
        if (n) { out.notes.push(`Member discount ${pct}% (${b.memberships.map((m) => m.plan).join(', ')}).`); out.changed = true; }
      }
    }
  }

  if (deposits) {
    let room = round2(out.items.reduce((s, l) => s + Number(l.total || 0), 0));
    for (const a of await fees.depositsToApply(db, patientId, { appointmentId })) {
      const amount = round2(Math.min(Number(a.deposit_amount || 0), room));
      if (!(amount > 0)) break;
      out.items.push({ description: `Less deposit paid${a.deposit_invoice_number ? ` (${a.deposit_invoice_number})` : ''}`, quantity: 1, unitPrice: -amount, discountPercent: 0, total: -amount });
      out.depositAppointmentIds.push(a.id);
      room = round2(room - amount);
      out.changed = true;
    }
    if (out.depositAppointmentIds.length) out.notes.push('Deposit paid in advance has been taken off.');
  }
  return out;
}

/** Invoice totals from adjusted lines, keeping the caller's tax. */
function totalsFor(items, taxAmount = 0) {
  const gross = round2(items.filter((l) => Number(l.unitPrice) > 0).reduce((s, l) => s + Number(l.quantity || 1) * Number(l.unitPrice), 0));
  const net = round2(items.reduce((s, l) => s + Number(l.total || 0), 0));
  const deposits = round2(-items.filter((l) => Number(l.unitPrice) < 0).reduce((s, l) => s + Number(l.total || 0), 0));
  const discount = round2(gross - net - deposits);
  const total = round2(Math.max(net + Number(taxAmount || 0), 0));
  return { subtotal: round2(gross - deposits), discount, total };
}

module.exports = { adjustNewInvoice, totalsFor, lineTotal };
