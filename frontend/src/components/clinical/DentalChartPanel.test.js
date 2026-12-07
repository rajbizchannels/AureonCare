import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import DentalChartPanel from './DentalChartPanel';
import { cj } from './clinicalApi';

jest.mock('./clinicalApi', () => ({ cj: jest.fn() }));

const META = {
  conditions: { caries: 'Caries', crown: 'Crown', root_canal: 'Root canal' },
  surfaces: ['M', 'O', 'D', 'B', 'L', 'I'],
  permanent: [{ fdi: '36', universal: '19' }],
  primary: [],
};
const CODES = [
  { code: 'D2740', description: 'Crown - porcelain/ceramic', payer_rules: [{ source: 'Delta', frequency: '1 per 5 years' }] },
  { code: 'D3330', description: 'Endodontic therapy, molar tooth', payer_rules: [] },
];

beforeEach(() => {
  cj.mockImplementation(async (path, opts) => {
    if (path === '/dental-chart/meta') return META;
    if (path.startsWith('/dental-chart/codes')) return CODES;
    if (path.startsWith('/dental-chart/patients/') && (!opts || opts.method === 'GET')) return { teeth: [], entries: [], treatmentPlan: [] };
    if (opts && opts.method === 'POST') return { id: 'e1' };
    return {};
  });
});

const openTooth = async (theme = 'light') => {
  render(<DentalChartPanel patientId="pat-1" theme={theme} addNotification={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: /^36/ }));
};
const posts = () => cj.mock.calls.filter(([, o]) => o && o.method === 'POST').map(([, o]) => o.body);

describe('DentalChartPanel CDT codes', () => {
  it('a condition keeps the single CDT code field', async () => {
    await openTooth();
    expect(screen.getByPlaceholderText('e.g. D2391')).toBeInTheDocument();
    expect(screen.queryByTestId('cdt-multi')).not.toBeInTheDocument();
  });

  it('planned treatment takes several CDT codes as chips, saved as one entry each with its own fee', async () => {
    await openTooth('dark');
    fireEvent.change(screen.getByDisplayValue('Condition found'), { target: { value: 'planned' } });
    const multi = screen.getByTestId('cdt-multi');
    const search = () => within(multi).getByRole('textbox');

    fireEvent.change(search(), { target: { value: 'endo' } });
    fireEvent.click(await within(multi).findByText('Endodontic therapy, molar tooth'));
    fireEvent.change(search(), { target: { value: 'crown' } });
    fireEvent.click(await within(multi).findByText('Crown - porcelain/ceramic'));

    // Chips, each with a fee and the payer's frequency guidance.
    expect(within(multi).getAllByText('(CDT)')).toHaveLength(2);
    expect(within(multi).getByText('1 per 5 years', { exact: false })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Fee for D3330'), { target: { value: '900' } });
    fireEvent.change(screen.getByLabelText('Fee for D2740'), { target: { value: '1100' } });

    fireEvent.click(screen.getByRole('button', { name: 'Add to chart' }));
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts().map((b) => [b.cdt_code, b.fee, b.entry_type, b.tooth])).toEqual([
      ['D3330', '900', 'planned', '36'],
      ['D2740', '1100', 'planned', '36'],
    ]);
    await waitFor(() => expect(within(screen.getByTestId('cdt-multi')).queryByText('(CDT)')).not.toBeInTheDocument());
  });

  it('planned treatment with no code still saves one entry with the general fee', async () => {
    await openTooth();
    fireEvent.change(screen.getByDisplayValue('Condition found'), { target: { value: 'completed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to chart' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].cdt_code).toBeNull();
  });
});
