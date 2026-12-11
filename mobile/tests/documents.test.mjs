import test from 'node:test';
import assert from 'node:assert/strict';
import {
  documentFilename, documentKey, documentPath, downloadError, mimeFor, safeFilename,
} from '../src/lib/documents.ts';

const portal = { portal: true, patientId: 'pat-1' };
const staff = { portal: false };

test('a portal session downloads through /patient-portal, staff through the staff routes', () => {
  assert.equal(documentPath({ kind: 'superbill', invoiceId: 'inv 9' }, portal), '/patient-portal/pat-1/invoices/inv%209/superbill');
  assert.equal(documentPath({ kind: 'superbill', invoiceId: 'inv9' }, staff), '/billing/invoices/inv9/superbill');
  assert.equal(documentPath({ kind: 'invoice', invoiceId: 'inv 9' }, portal), '/patient-portal/pat-1/invoices/inv%209/pdf');
  assert.equal(documentPath({ kind: 'invoice', invoiceId: 'inv9' }, staff), '/billing/invoices/inv9/pdf');
  assert.equal(documentPath({ kind: 'mealPlan', planId: 'mp1' }, portal), '/patient-portal/pat-1/meal-plans/mp1/pdf');
  assert.equal(documentPath({ kind: 'mealPlan', planId: 'mp1' }, staff), '/meal-plans/mp1/pdf');
  assert.equal(documentPath({ kind: 'sickNote', noteId: 'n1' }, portal), '/patient-portal/pat-1/sick-notes/n1/pdf');
  assert.equal(documentPath({ kind: 'sickNote', noteId: 'n1' }, staff), '/sick-notes/n1/pdf');
  assert.equal(
    documentPath({ kind: 'record', recordId: 'r1', attachmentId: 'a1' }, portal),
    '/patient-portal/pat-1/medical-records/r1/attachments/a1'
  );
  assert.equal(documentPath({ kind: 'record', recordId: 'r1', attachmentId: 'a1' }, staff), '/medical-records/r1/attachments/a1');
});

test('a patient statement is always their own; staff name the patient; bad dates are dropped', () => {
  assert.equal(documentPath({ kind: 'statement', patientId: 'someone-else' }, portal), '/patient-portal/pat-1/statement');
  assert.equal(
    documentPath({ kind: 'statement', patientId: 'p2', from: '2026-01-01', to: '2026-12-31' }, staff),
    '/billing/patients/p2/statement?from=2026-01-01&to=2026-12-31'
  );
  assert.equal(documentPath({ kind: 'statement', patientId: 'p2', from: '01/01/2026' }, staff), '/billing/patients/p2/statement');
});

test('a portal path without a patient is refused rather than guessed', () => {
  assert.throws(() => documentPath({ kind: 'sickNote', noteId: 'n1' }, { portal: true }), /patient is required/);
});

test('file names are safe for the cache and keep a real extension', () => {
  assert.equal(safeFilename('Lab results (May).PDF'), 'Lab-results-May.pdf');
  assert.equal(safeFilename('../../etc/passwd'), 'etc-passwd.pdf');
  assert.equal(safeFilename('scan.jpeg'), 'scan.jpeg');
  assert.equal(safeFilename(''), 'document.pdf');
  assert.equal(safeFilename(null, 'note', 'txt'), 'note.txt');
  assert.equal(safeFilename('...'), 'document.pdf');
  const long = safeFilename('x'.repeat(300));
  assert.ok(long.length <= 80 && long.endsWith('.pdf'));
});

test('each document has a readable name', () => {
  assert.equal(documentFilename({ kind: 'superbill', invoiceId: 'i', invoiceNumber: 'INV-0042' }), 'superbill-INV-0042.pdf');
  assert.equal(documentFilename({ kind: 'statement', patientId: 'p' }), 'statement-this-year.pdf');
  assert.equal(documentFilename({ kind: 'mealPlan', planId: 'm', title: 'Low FODMAP, week 1' }), 'meal-plan-Low-FODMAP-week-1.pdf');
  assert.equal(documentFilename({ kind: 'sickNote', noteId: 'n', reference: 'SN-2026-07' }), 'sick-note-SN-2026-07.pdf');
  assert.equal(documentFilename({ kind: 'record', recordId: 'r', attachmentId: 'a', name: 'X-ray.png' }), 'X-ray.png');
});

test('the viewer gets the server type, or one guessed from the name', () => {
  assert.equal(mimeFor('a.pdf', 'application/pdf; charset=binary'), 'application/pdf');
  assert.equal(mimeFor('a.png', 'application/octet-stream'), 'image/png');
  assert.equal(mimeFor('a.JPG'), 'image/jpeg');
  assert.equal(mimeFor('a.xyz'), 'application/octet-stream');
});

test('the cache key separates actors and documents', () => {
  const doc = { kind: 'sickNote', noteId: 'n1' };
  assert.notEqual(documentKey(doc, portal), documentKey(doc, staff));
  assert.equal(documentKey(doc, portal), documentKey({ ...doc }, portal));
});

test('a failed download says why', () => {
  assert.equal(downloadError(404, '{"error":"Invoice not found"}'), 'Invoice not found');
  assert.match(downloadError(401, '<html>'), /session has ended/);
  assert.match(downloadError(403), /do not have access/);
  assert.match(downloadError(500, ''), /failed \(500\)/);
});
