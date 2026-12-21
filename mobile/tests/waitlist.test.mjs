import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canManageWaitlist, canRemoveFromWaitlist, mailtoUrl, offerHoursLeft, patientName, preferences, sortWaitlist,
  telUrl, timeWindow, waitlistStatus,
} from '../src/lib/waitlist.ts';

const entry = (extra = {}) => ({
  id: 1, patientId: 7, providerId: null, preferredDate: '2026-12-14', preferredTimeStart: null, preferredTimeEnd: null,
  appointmentType: null, reason: null, priority: 0, status: 'active', notifiedAt: null, expiresAt: null,
  createdAt: '2026-12-01T09:00:00Z', patientFirstName: 'Robin', patientLastName: 'Demo', patientEmail: null, patientPhone: null,
  ...extra,
});

test('only admin and receptionist manage the waitlist; only admin removes', () => {
  for (const r of ['admin', 'receptionist']) assert.equal(canManageWaitlist(r), true, r);
  for (const r of ['doctor', 'nurse', 'staff', 'billing_manager', 'crm_manager', 'patient', undefined]) assert.equal(canManageWaitlist(r), false, String(r));
  assert.equal(canRemoveFromWaitlist('admin'), true);
  assert.equal(canRemoveFromWaitlist('receptionist'), false);
});

test('preferences read as short phrases', () => {
  assert.deepEqual(preferences(entry()), ['Any time', 'Any clinician']);
  assert.deepEqual(
    preferences(entry({ preferredTimeStart: '9:00:00', preferredTimeEnd: '12:30:00', providerFirstName: 'Jordan', providerLastName: 'Lee', appointmentType: 'Follow-up' })),
    ['09:00–12:30', 'with Jordan Lee', 'Follow-up']
  );
  assert.equal(timeWindow('14:00', null), 'from 14:00');
  assert.equal(timeWindow(null, '11:00:00'), 'until 11:00');
  assert.equal(patientName(entry({ patientFirstName: null, patientLastName: null })), 'Patient');
});

test('sorted by priority, then longest waiting', () => {
  const rows = [
    entry({ id: 'new', createdAt: '2026-12-05T00:00:00Z' }),
    entry({ id: 'old', createdAt: '2026-11-20T00:00:00Z' }),
    entry({ id: 'urgent', priority: 5, createdAt: '2026-12-08T00:00:00Z' }),
  ];
  assert.deepEqual(sortWaitlist(rows).map((r) => r.id), ['urgent', 'old', 'new']);
});

test('statuses have a label and a tone; unknown ones pass through', () => {
  assert.deepEqual(waitlistStatus('notified'), { label: 'Offered', tone: 'accent' });
  assert.equal(waitlistStatus('scheduled').label, 'Booked');
  assert.equal(waitlistStatus('odd').label, 'odd');
});

test('call and email links are only built for usable contact details', () => {
  assert.equal(telUrl('+1 (555) 010-2030'), 'tel:+15550102030');
  assert.equal(telUrl('020 7946 0000'), 'tel:02079460000');
  assert.equal(telUrl('n/a'), null);
  assert.equal(mailtoUrl('not-an-email'), null);
  const url = mailtoUrl('robin@example.com', { firstName: 'Robin', practice: 'Demo Practice', date: 'Dec 14, 2026' });
  assert.ok(url.startsWith('mailto:robin@example.com?subject='));
  const body = decodeURIComponent(url.split('body=')[1]);
  assert.match(body, /Hello Robin/);
  assert.match(body, /around Dec 14, 2026 has become available at Demo Practice/);
});

test('an offer shows the hours it is still held', () => {
  const now = Date.parse('2026-12-09T10:00:00Z');
  assert.equal(offerHoursLeft('2026-12-10T08:00:00Z', now), 22);
  assert.equal(offerHoursLeft('2026-12-09T10:10:00Z', now), 1);
  assert.equal(offerHoursLeft('2026-12-09T09:00:00Z', now), null);
  assert.equal(offerHoursLeft(null, now), null);
});
