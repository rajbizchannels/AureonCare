import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPaymentResult, blankPaymentDraft, canRecordPayments, canViewPayments, canVoidPayments, filterInvoices,
  isVoidable, methodLabel, parseAmount, paymentBody, paymentProblem, withTotals,
} from '../src/lib/payments.ts';

const today = '2026-12-09';
const draft = (extra = {}) => ({ ...blankPaymentDraft(80, today), ...extra });

test('roles: billing roles record, admin voids, others only look', () => {
  assert.equal(canRecordPayments('admin'), true);
  assert.equal(canRecordPayments('billing_manager'), true);
  assert.equal(canRecordPayments('receptionist'), false);
  assert.equal(canRecordPayments('doctor'), false);
  assert.equal(canVoidPayments('admin'), true);
  assert.equal(canVoidPayments('billing_manager'), false);
  assert.equal(canViewPayments('receptionist'), true);
  assert.equal(canViewPayments('patient'), false);
  assert.equal(canViewPayments('nurse'), false);
  assert.equal(canViewPayments('doctor'), true);
});

test('the draft starts at the balance due, in cash, today', () => {
  assert.deepEqual(blankPaymentDraft(80, today), { method: 'cash', amount: '80.00', reference: '', receivedOn: today, notes: '' });
  assert.equal(blankPaymentDraft(0, today).amount, '');
});

test('parseAmount takes a comma decimal and refuses junk', () => {
  assert.equal(parseAmount('12,50'), 12.5);
  assert.equal(parseAmount(' 40 '), 40);
  assert.ok(Number.isNaN(parseAmount('12.345')));
  assert.ok(Number.isNaN(parseAmount('ten')));
});

test('paymentProblem mirrors the server checks', () => {
  assert.equal(paymentProblem(draft(), 80, today), null);
  assert.equal(paymentProblem(draft({ amount: '0' }), 80, today).field, 'amount');
  assert.match(paymentProblem(draft({ amount: '90' }), 80, today).message, /more than the balance due \(80\.00\)/);
  assert.equal(paymentProblem(draft({ method: 'cheque' }), 80, today).field, 'reference');
  assert.equal(paymentProblem(draft({ method: 'cheque', reference: '000123' }), 80, today), null);
  assert.equal(paymentProblem(draft({ receivedOn: '2026-12-10' }), 80, today).field, 'received_on');
  assert.equal(paymentProblem(draft({ receivedOn: '9/12/2026' }), 80, today).field, 'received_on');
});

test('paymentBody sends only what was entered', () => {
  assert.deepEqual(paymentBody(draft({ amount: '25,5', reference: ' 77 ', notes: '' })), {
    method: 'cash', amount: 25.5, reference: '77', received_on: today,
  });
});

test('void is offered only for a completed manual payment', () => {
  const p = { id: '1', manual: true, status: 'completed', voidedAt: null };
  assert.equal(isVoidable(p), true);
  assert.equal(isVoidable({ ...p, manual: false }), false);
  assert.equal(isVoidable({ ...p, status: 'voided', voidedAt: '2026-12-09' }), false);
});

test('methodLabel names manual and card methods', () => {
  assert.equal(methodLabel('bank_transfer'), 'Bank transfer');
  assert.equal(methodLabel('check'), 'Cheque');
  assert.equal(methodLabel('credit_card'), 'Card');
});

test('filterInvoices keeps open balances and searches number and patient', () => {
  const rows = [
    { id: 'a', invoiceNumber: 'INV-1', patientName: 'Robin Demo', status: 'sent', totalAmount: '80', amountPaid: '0', balanceDue: '80' },
    { id: 'b', invoiceNumber: 'INV-2', patientName: 'Casey Sample', status: 'paid', totalAmount: '50', amountPaid: '50', balanceDue: '0' },
    { id: 'c', invoiceNumber: 'INV-3', patientName: 'Robin Demo', status: 'draft', totalAmount: '20', amountPaid: '0', balanceDue: '20' },
  ];
  assert.deepEqual(filterInvoices(rows, 'open').map((r) => r.id), ['a']);
  assert.deepEqual(filterInvoices(rows, 'all', 'robin').map((r) => r.id), ['a', 'c']);
  assert.deepEqual(filterInvoices(rows, 'all', 'inv-2').map((r) => r.id), ['b']);
});

test('applyPaymentResult puts the new payment first and replaces a voided one', () => {
  const inv = { id: 'a', invoiceNumber: 'INV-1', status: 'partially_paid', totalAmount: 80, amountPaid: 30, balanceDue: 50 };
  const old = { id: 'p1', amount: 10, status: 'completed' };
  const state = applyPaymentResult({ invoice: inv, payments: [old] }, { payment: { id: 'p2', amount: 20 }, invoice: inv });
  assert.deepEqual(state.payments.map((p) => p.id), ['p2', 'p1']);
  const voided = applyPaymentResult(state, { payment: { ...old, status: 'voided' }, invoice: { ...inv, balanceDue: 60 } });
  assert.deepEqual(voided.payments.map((p) => [p.id, p.status]), [['p1', 'voided'], ['p2', undefined]]);
  assert.equal(withTotals({ id: 'a', status: 'sent', balanceDue: '80' }, voided.invoice).balanceDue, 60);
});
