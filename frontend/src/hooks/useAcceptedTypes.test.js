import { DEFAULTS, listsFor, refusalFor } from './useAcceptedTypes';

test('accept lists are built from the allowed types', () => {
  const l = listsFor(['pdf', 'png']);
  expect(l.extensions).toEqual(['pdf', 'png']);
  expect(l.accept).toBe('.pdf,.png');
});

test('files outside the allowed types cannot be chosen', () => {
  expect(refusalFor({ name: 'scan.PDF' }, DEFAULTS.messages)).toBeNull();
  expect(refusalFor({ name: 'clip.mp4' }, DEFAULTS.messages)).toMatch(/\.mp4 files are not accepted/);
  expect(refusalFor({ name: 'setup.exe' }, DEFAULTS.medical_records)).toMatch(/not accepted/);
  expect(refusalFor({ name: 'notes' }, DEFAULTS.messages)).toMatch(/no file extension/);
  expect(refusalFor({ name: 'scan.dcm' }, DEFAULTS.messages)).toMatch(/not accepted/);
  expect(refusalFor({ name: 'scan.dcm' }, DEFAULTS.medical_records)).toBeNull();
});
