import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import HerbalFormulasPanel, { Warnings } from './HerbalFormulasPanel';
import { cj } from './clinicalApi';

jest.mock('./clinicalApi', () => ({ cj: jest.fn(), pdfBlob: jest.fn() }));
jest.mock('../../utils/openPdf', () => ({ openPdf: jest.fn(() => Promise.resolve()) }));

const forms = { decoction: { label: 'Raw herbs (decoction)', unit: 'g' }, granules: { label: 'Concentrated granules', unit: 'g', defaultRatio: 5 }, powder: { label: 'Powder or capsules', unit: 'g' }, liquid: { label: 'Liquid extract / tincture', unit: 'ml' } };
const ganCao = { ref: 'gan_cao', key: 'gan_cao', name: 'Gan Cao', latin: 'Glycyrrhizae Radix', system: 'tcm', source: 'library', dose: { min: 2, max: 10, unit: 'g' } };
const haiZao = { ref: 'hai_zao', key: 'hai_zao', name: 'Hai Zao', latin: 'Sargassum', system: 'tcm', source: 'library', dose: { min: 6, max: 12, unit: 'g' } };

function api({ formulas = [] } = {}) {
  cj.mockImplementation((path, opts) => {
    if (path === '/herbal/library') return Promise.resolve({ forms, note: 'Pending review by a qualified herbalist.', interactionGroups: {} });
    if (path === '/herbal/templates') return Promise.resolve([{ id: 'lib:x', source: 'library', name: 'Gan Cao Hai Zao', form: 'decoction', items: [{ herb: 'gan_cao', amount: 6 }, { herb: 'hai_zao', amount: 9 }] }]);
    if (path.startsWith('/herbal/patients/') && !opts) return Promise.resolve(formulas);
    if (path.startsWith('/herbal/herbs?')) return Promise.resolve([ganCao]);
    if (path === '/herbal/herbs/gan_cao') return Promise.resolve(ganCao);
    if (path === '/herbal/herbs/hai_zao') return Promise.resolve(haiZao);
    if (path === '/herbal/check') {
      const refs = opts.body.items.map((i) => i.herb);
      const warnings = refs.includes('hai_zao') && refs.includes('gan_cao')
        ? [{ level: 'stop', code: 'incompatible', herb: null, text: 'Gan Cao is traditionally incompatible with Hai Zao.' }] : [];
      return Promise.resolve({ items: [], warnings, medicines: ['Warfarin 3 mg'] });
    }
    if (path.startsWith('/herbal/patients/') && opts?.method === 'POST') return Promise.resolve({ id: 'f1' });
    return Promise.resolve({});
  });
}

test('warnings show their level', () => {
  render(<Warnings dark={false} warnings={[{ level: 'stop', code: 'x', text: 'Serious thing' }, { level: 'info', code: 'y', text: 'A note' }]} />);
  expect(screen.getByText('Serious thing')).toBeInTheDocument();
  expect(screen.getByText('Serious:')).toBeInTheDocument();
  expect(screen.getByText('Note:')).toBeInTheDocument();
});

test('starting from a formula runs the safety checks; finalising needs the serious warnings acknowledged', async () => {
  api();
  const notify = jest.fn();
  render(<HerbalFormulasPanel patientId="p1" theme="light" addNotification={notify} />);
  await screen.findByText('No formulas yet.');
  await screen.findByRole('option', { name: 'Gan Cao Hai Zao' });
  fireEvent.change(screen.getByLabelText('Start from a formula'), { target: { value: 'lib:x' } });
  expect(await screen.findByLabelText('Gan Cao per day')).toHaveValue(6);
  expect(await screen.findByText('Gan Cao is traditionally incompatible with Hai Zao.', {}, { timeout: 2000 })).toBeInTheDocument();
  expect(screen.getByText(/Checked against current medicines: Warfarin 3 mg/)).toBeInTheDocument();
  const finalise = screen.getByRole('button', { name: /Finalise/ });
  expect(finalise).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/I have reviewed the serious warnings/));
  expect(finalise).not.toBeDisabled();
  fireEvent.click(finalise);
  await waitFor(() => expect(cj).toHaveBeenCalledWith('/herbal/patients/p1', expect.objectContaining({
    method: 'POST', body: expect.objectContaining({ finalise: true, acknowledge: true, items: [{ herb: 'gan_cao', amount: 6 }, { herb: 'hai_zao', amount: 9 }] }),
  })));
});

test('a finalised formula offers dispensing and a label', async () => {
  api({ formulas: [{ id: 'f2', name: 'Si Jun Zi Tang', status: 'final', form: 'decoction', days: 7, created_at: '2026-12-16T10:00:00Z', items: [{ name: 'Dang Shen', amount: 12, unit: 'g' }], warnings: [] }] });
  render(<HerbalFormulasPanel patientId="p1" theme="dark" addNotification={jest.fn()} />);
  expect(await screen.findByText('Si Jun Zi Tang')).toBeInTheDocument();
  expect(screen.getByText('Ready to dispense')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Dispense/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Label/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Edit/ })).toBeNull();
});
