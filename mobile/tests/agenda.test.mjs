import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canPatientCancel, cancelledMessage, daySummary, formatMoney, greetingFor, isJoinable, nextStatusStep, nextVisit,
  relativeTo, totalOutstanding, unpaidInvoices,
} from '../src/lib/agenda.ts';
import { wallClock } from '../src/lib/time.ts';

const NOW = new Date(2026, 11, 8, 10, 0, 0).getTime();
const at = (minutes) => wallClock(new Date(NOW + minutes * 60_000));
const visit = (id, startMin, extra = {}) => ({
  id, status: 'scheduled', start_time: at(startMin), end_time: at(startMin + 30), ...extra,
});

test('next visit is the one in progress, else the soonest still to start', () => {
  const rows = [visit('later', 120), visit('soon', 30), visit('past', -90)];
  assert.equal(nextVisit(rows, NOW)?.id, 'soon');
  const running = [visit('later', 60), visit('now', -10)];
  assert.equal(nextVisit(running, NOW)?.id, 'now', 'a visit that started 10 minutes ago is still next');
});

test('next visit skips closed visits and unreadable rows', () => {
  const rows = [
    visit('gone', 10, { status: 'cancelled' }),
    visit('done', 20, { status: 'completed' }),
    visit('noshow', 25, { status: 'no_show' }),
    { id: 'junk', status: 'scheduled', start_time: 'not a date' },
    visit('real', 40),
  ];
  assert.equal(nextVisit(rows, NOW)?.id, 'real');
  assert.equal(nextVisit([], NOW), undefined);
});

test('join opens 15 minutes early and closes at the scheduled end', () => {
  const v = visit('v', 20, { meeting_url: 'https://example.test/j/1' });
  assert.equal(isJoinable(v, NOW), false, '20 minutes out is too early');
  assert.equal(isJoinable(v, NOW + 5 * 60_000), true, '15 minutes out is fine');
  assert.equal(isJoinable(v, NOW + 45 * 60_000), true, 'during the visit');
  assert.equal(isJoinable(v, NOW + 51 * 60_000), false, 'after the end');
  assert.equal(isJoinable({ ...v, meeting_url: null }, NOW + 25 * 60_000), false, 'no link, no join');
  assert.equal(isJoinable({ ...v, status: 'cancelled' }, NOW + 25 * 60_000), false);
});

test('a patient may cancel only an open visit that has not started', () => {
  assert.equal(canPatientCancel(visit('a', 60), NOW), true);
  assert.equal(canPatientCancel(visit('b', -5), NOW), false, 'already started');
  assert.equal(canPatientCancel(visit('c', 60, { status: 'cancelled' }), NOW), false);
  assert.equal(canPatientCancel(visit('d', 60, { status: 'in_progress' }), NOW), false);
});

test('relative times read naturally', () => {
  assert.equal(relativeTo(at(1), NOW), 'in 1 minute');
  assert.equal(relativeTo(at(40), NOW), 'in 40 minutes');
  assert.equal(relativeTo(at(60), NOW), 'in 1 hour');
  assert.equal(relativeTo(at(3 * 24 * 60), NOW), 'in 3 days');
  assert.equal(relativeTo(at(-5), NOW), 'now');
  assert.equal(relativeTo('garbage', NOW), '');
});

test('greeting follows the clock', () => {
  assert.equal(greetingFor(new Date(2026, 0, 1, 8)), 'Good morning');
  assert.equal(greetingFor(new Date(2026, 0, 1, 13)), 'Good afternoon');
  assert.equal(greetingFor(new Date(2026, 0, 1, 20)), 'Good evening');
});

test('day summary counts booked, remaining and done', () => {
  const rows = [
    visit('a', -120, { status: 'completed' }),
    visit('b', -10),
    visit('c', 60),
    visit('d', 90, { status: 'cancelled' }),
  ];
  assert.deepEqual(daySummary(rows, NOW), { booked: 3, remaining: 2, done: 1 });
});

test('status steps only move a visit forward', () => {
  assert.equal(nextStatusStep('scheduled')?.status, 'in_progress');
  assert.equal(nextStatusStep('confirmed')?.status, 'in_progress');
  assert.equal(nextStatusStep('in_progress')?.status, 'completed');
  assert.equal(nextStatusStep('completed'), null);
  assert.equal(nextStatusStep('no_show'), null);
  assert.equal(nextStatusStep('cancelled'), null);
});

test('outstanding invoices: unpaid only, oldest due first, summed in cents', () => {
  const invoices = [
    { id: 'paid', status: 'paid', balanceDue: '0.00', dueDate: '2026-11-01' },
    { id: 'late', status: 'sent', balanceDue: '40.10', dueDate: '2026-11-15' },
    { id: 'new', status: 'sent', balanceDue: 20.2, dueDate: '2026-12-20' },
    { id: 'void', status: 'void', balanceDue: '99', dueDate: '2026-10-01' },
    { id: 'nodate', status: 'partially_paid', balanceDue: '0.1', dueDate: null },
  ];
  assert.deepEqual(unpaidInvoices(invoices).map((i) => i.id), ['late', 'new', 'nodate']);
  assert.equal(totalOutstanding(invoices), 60.4);
  assert.equal(totalOutstanding([]), 0);
});

test('money falls back to two decimals without a currency', () => {
  assert.equal(formatMoney(12.5, null), '12.50');
  assert.match(formatMoney(12.5, 'USD'), /12\.50/);
  assert.equal(formatMoney(3, 'NOT-A-CODE'), '3.00');
});

test('cancelledMessage mentions a late-cancellation fee and where to pay it', () => {
  assert.equal(cancelledMessage(undefined), 'Appointment cancelled.');
  assert.equal(cancelledMessage({ amount: 0 }), 'Appointment cancelled.');
  const msg = cancelledMessage({ amount: '25.00', invoiceNumber: 'INV-0042' }, null);
  assert.match(msg, /late-cancellation fee of 25\.00/);
  assert.match(msg, /INV-0042/);
  assert.match(msg, /Billing/);
});
