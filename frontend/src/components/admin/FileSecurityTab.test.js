import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import FileSecurityTab, { describeDetail, formatBytes } from './FileSecurityTab';
import { cj } from '../clinical/clinicalApi';

jest.mock('../clinical/clinicalApi', () => ({ cj: jest.fn() }));

const held = {
  id: '11111111-1111-4111-8111-111111111111', area: 'messages', origin: 'upload', status: 'quarantined', file_name: 'referral.docx',
  detected_type: 'docx', size_bytes: 20480, sha256: 'a'.repeat(64), reasons: ['Contains embedded objects (another file or program inside the document)'],
  context: { threadSubject: 'Referral' }, uploaded_by_name: 'Doctor Tester', uploaded_by_kind: 'user', uploaded_at: '2026-12-16T09:00:00Z',
};
const policy = {
  installed: true,
  settings: { recheck_on_release: true, fingerprint_list_enabled: true, fingerprint_frequency: 'daily', compare_new_fingerprints: true, last_fingerprint_sync_at: null },
  policy: {
    types: [{ key: 'pdf', label: 'PDF' }, { key: 'csv', label: 'CSV spreadsheet' }, { key: 'jpeg', label: 'JPEG image' }, { key: 'png', label: 'PNG image' }],
    areas: [
      { key: 'messages', label: 'Secure messages', configurable: true, quarantine: true, allowed: ['pdf', 'csv'] },
      { key: 'images', label: 'Photos', configurable: false, quarantine: false, allowed: ['jpeg', 'png'] },
    ],
    alwaysRefused: ['Programs and installers', 'Scripts', 'Archives', 'Macro-enabled Office files'],
  },
  frequencies: ['daily', 'every3days', 'weekly', 'monthly'],
  feed: { fingerprints: 1234, last_run: null },
};

const route = (overrides = {}) => (path, opts) => {
  if (overrides[path]) return overrides[path](opts);
  if (path === '/file-security/access') return Promise.resolve({ view: true, approve: true, policyView: true, policyEdit: true });
  if (path.startsWith('/file-security/quarantine?')) return Promise.resolve({ items: [held], counts: { quarantined: 1, released: 0, blocked: 0 } });
  if (path.endsWith('/release')) return Promise.resolve({ status: 'released', message: 'Released and delivered.' });
  if (path.endsWith('/block')) return Promise.resolve({ status: 'blocked', message: 'Blocked permanently.' });
  if (path === '/file-security/blocked') return Promise.resolve({ items: [{ id: 'b1', file_name: 'test.txt', reason: 'Anti-virus test file (EICAR)', source: 'scan', sha256: 'b'.repeat(64), uploaded_by_name: 'Pat', blocked_at: '2026-12-16T10:00:00Z' }] });
  if (path.startsWith('/file-security/events')) return Promise.resolve({ items: [{ id: 'e1', event: 'released', file_name: 'referral.docx', actor_name: 'Admin Tester', actor_kind: 'user', created_at: '2026-12-16T11:00:00Z', detail: { uploadedBy: 'Doctor Tester', note: 'Expected' } }] });
  if (path === '/file-security/policy' && (!opts || !opts.method)) return Promise.resolve(policy);
  if (path === '/file-security/policy') return Promise.resolve({ ok: true });
  return Promise.resolve({});
};

beforeEach(() => cj.mockReset());

test('lists a held file with who sent it and why, and releases it with a note', async () => {
  cj.mockImplementation(route());
  const notify = jest.fn();
  render(<FileSecurityTab theme="light" addNotification={notify} />);
  const list = await screen.findByTestId('quarantine-list');
  expect(within(list).getByText('referral.docx')).toBeInTheDocument();
  expect(within(list).getByText(/Doctor Tester/)).toBeInTheDocument();
  expect(within(list).getByText(/embedded objects/)).toBeInTheDocument();
  fireEvent.click(within(list).getByText('Release'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Expected referral' } });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Release' }));
  await waitFor(() => expect(cj).toHaveBeenCalledWith(`/file-security/quarantine/${held.id}/release`, { method: 'POST', body: { note: 'Expected referral' } }));
  expect(notify).toHaveBeenCalledWith('success', 'Released and delivered.');
});

test('block asks for confirmation and says it cannot be undone', async () => {
  cj.mockImplementation(route());
  render(<FileSecurityTab theme="dark" addNotification={jest.fn()} />);
  fireEvent.click(await screen.findByText('Block'));
  expect(screen.getByText(/cannot be undone/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Block permanently' }));
  await waitFor(() => expect(cj).toHaveBeenCalledWith(`/file-security/quarantine/${held.id}/block`, expect.objectContaining({ method: 'POST' })));
});

test('reviewers without approve see no Release or Block, and no Policy tab without policy access', async () => {
  cj.mockImplementation(route({ '/file-security/access': () => Promise.resolve({ view: true, approve: false, policyView: false, policyEdit: false }) }));
  render(<FileSecurityTab theme="light" />);
  await screen.findByTestId('quarantine-list');
  expect(screen.queryByText('Release')).toBeNull();
  expect(screen.queryByRole('tab', { name: /Policy/ })).toBeNull();
});

test('shows the blocked list and the activity log', async () => {
  cj.mockImplementation(route());
  render(<FileSecurityTab theme="light" />);
  fireEvent.click(await screen.findByRole('tab', { name: /Blocked/ }));
  expect(await screen.findByText('Anti-virus test file (EICAR)')).toBeInTheDocument();
  expect(screen.getByText('Blocked automatically by the scan')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: /Activity log/ }));
  const table = await screen.findByTestId('activity-table');
  expect(within(table).getByText('Released')).toBeInTheDocument();
  expect(within(table).getByText('Admin Tester')).toBeInTheDocument();
  expect(within(table).getByText(/Sent by Doctor Tester/)).toBeInTheDocument();
});

test('policy uses switches per type, keeps fixed areas fixed, and saves frequency and options', async () => {
  cj.mockImplementation(route());
  render(<FileSecurityTab theme="light" addNotification={jest.fn()} />);
  fireEvent.click(await screen.findByRole('tab', { name: /Policy/ }));
  const csvSwitches = await screen.findAllByRole('switch', { name: 'CSV spreadsheet' });
  expect(csvSwitches[0]).toBeChecked();
  fireEvent.click(csvSwitches[0]);
  const jpeg = screen.getAllByRole('switch', { name: 'JPEG image' });
  expect(jpeg[jpeg.length - 1]).toBeDisabled(); // the photo area is fixed
  fireEvent.change(screen.getByDisplayValue('Every day'), { target: { value: 'weekly' } });
  fireEvent.click(screen.getByRole('switch', { name: 'Check stored files against new fingerprints' }));
  fireEvent.click(screen.getByText('Save policy'));
  await waitFor(() => expect(cj).toHaveBeenCalledWith('/file-security/policy', expect.objectContaining({ method: 'PUT' })));
  const body = cj.mock.calls.find(([p, o]) => p === '/file-security/policy' && o && o.method === 'PUT')[1].body;
  expect(body.allowed.messages).toEqual(['pdf']);
  expect(body.fingerprint_frequency).toBe('weekly');
  expect(body.compare_new_fingerprints).toBe(false);
  expect(body.recheck_on_release).toBe(true);
});

test('helpers', () => {
  expect(formatBytes(2048)).toBe('2.0 KB');
  expect(describeDetail({ event: 'refused', detail: { reasons: ['Programs are not accepted'] } })).toBe('Programs are not accepted');
  expect(describeDetail({ event: 'cleaned', detail: { cleaned: ['scripts'] } })).toBe('Removed: scripts');
  expect(describeDetail({ event: 'blocked', detail: { removed: [{ result: { cloud: [
    { provider: 'google_drive', label: 'Google Drive', outcome: 'deleted' },
    { provider: 'onedrive', label: 'OneDrive', outcome: 'failed' }] } }] } }))
    .toBe('Removed 1 stored copy (1 of 2 cloud copies deleted) · Could not delete from OneDrive; remove it there by hand');
});
