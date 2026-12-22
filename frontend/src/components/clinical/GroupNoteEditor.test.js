import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

jest.mock('./clinicalApi', () => ({ cj: jest.fn() }));
const { cj } = require('./clinicalApi');
const GroupNoteEditor = require('./GroupNoteEditor').default;

const formats = { dap: { label: 'DAP', individual: [['data', 'Data'], ['assessment', 'Assessment'], ['plan', 'Plan']] }, free: { label: 'Free text', individual: [['note', 'Note']] } };
const draft = (over = {}) => ({
  session: { id: 's1', title: 'Skills group' },
  note: { id: 'n1', format: 'dap', shared: {}, status: 'draft' },
  clients: [{ patient_id: 'p1', name: 'Ann Lee', attendance: 'attended', individual: {} }, { patient_id: 'p2', name: 'Ben Lee', attendance: 'attended', individual: {} }],
  formats, shared_fields: [['topic', 'Topic and goals'], ['interventions', 'Interventions and activities'], ['process', 'Group process']],
  ...over,
});

beforeEach(() => cj.mockReset());

test('writes the shared part once and a part per member, then saves', async () => {
  cj.mockResolvedValueOnce(draft()).mockImplementation(async (url, opts) => draft({ note: { id: 'n1', format: 'dap', shared: opts.body.shared, status: 'draft' } }));
  render(<GroupNoteEditor theme="light" sessionId="s1" addNotification={jest.fn()} />);
  fireEvent.change(await screen.findByLabelText('Shared: Topic and goals'), { target: { value: 'Grounding' } });
  fireEvent.change(screen.getByLabelText('Ann Lee: Data'), { target: { value: 'Calmer' } });
  fireEvent.click(screen.getAllByRole('radio', { name: 'Did not attend' })[1]);
  fireEvent.click(screen.getByText('Save draft'));
  await waitFor(() => expect(cj).toHaveBeenCalledWith('/group-sessions/s1/note', expect.objectContaining({ method: 'PUT' })));
  const body = cj.mock.calls.find((c) => c[1] && c[1].method === 'PUT')[1].body;
  expect(body.shared.topic).toBe('Grounding');
  expect(body.clients.find((c) => c.patient_id === 'p1').individual.data).toBe('Calmer');
});

test('warns that the shared part goes into every chart, and hides fields for a no-show', async () => {
  cj.mockResolvedValueOnce(draft({ clients: [{ patient_id: 'p1', name: 'Ann Lee', attendance: 'no_show', individual: {} }] }));
  render(<GroupNoteEditor theme="dark" sessionId="s1" />);
  expect(await screen.findByText(/copied into every member's chart/)).toBeInTheDocument();
  expect(screen.queryByLabelText('Ann Lee: Data')).toBeNull();
});

test('Part 2 switch appears only when the practice uses Part 2', async () => {
  cj.mockResolvedValue(draft());
  const { unmount } = render(<GroupNoteEditor theme="light" sessionId="s1" part2Enabled={false} />);
  await screen.findByLabelText('Ann Lee: Data');
  expect(screen.queryByLabelText('Part 2 protection for Ann Lee')).toBeNull();
  unmount();
  render(<GroupNoteEditor theme="light" sessionId="s1" part2Enabled />);
  expect(await screen.findByLabelText('Part 2 protection for Ann Lee')).toBeInTheDocument();
});

test('signing asks first, then saves and signs', async () => {
  const onSigned = jest.fn();
  cj.mockImplementation(async (url, opts = {}) => {
    if (url.endsWith('/sign')) return { ...draft({ note: { id: 'n1', format: 'dap', shared: { topic: 'x' }, status: 'signed', signed_at: new Date().toISOString() } }), filed: [{}, {}] };
    return draft();
  });
  render(<GroupNoteEditor theme="light" sessionId="s1" onSigned={onSigned} addNotification={jest.fn()} />);
  fireEvent.click(await screen.findByText('Sign and file in charts'));
  expect(screen.getByText(/files it in 2 member charts/)).toBeInTheDocument();
  fireEvent.click(screen.getByText('Sign and file'));
  await waitFor(() => expect(onSigned).toHaveBeenCalled());
  expect(cj.mock.calls.map((c) => (c[1] && c[1].method) || 'GET')).toEqual(['GET', 'PUT', 'POST']);
  expect(await screen.findByText(/Signed/)).toBeInTheDocument();
  expect(screen.queryByText('Save draft')).toBeNull();
});
