import React, { useState } from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PayerCombobox from './PayerCombobox';

const PAYERS = [
  { id: 'p2', name: 'United Health', payer_id: '87726' },
  { id: 'p1', name: 'Aetna', payer_id: '60054' },
  { id: 'p3', name: 'Old Payer', payer_id: 'X', is_active: false },
];

const Host = ({ initial = '', theme = 'light', onPick = () => {}, loadPayers }) => {
  const [value, setValue] = useState(initial);
  return (
    <PayerCombobox id="payer" theme={theme} label="Insurance Provider" value={value}
      loadPayers={loadPayers} onChange={(name, payer) => { setValue(name); onPick(name, payer); }} />
  );
};

describe('PayerCombobox', () => {
  it("lists the practice's active payers, sorted, once", async () => {
    const loadPayers = jest.fn().mockResolvedValue(PAYERS);
    render(<Host loadPayers={loadPayers} />);
    fireEvent.focus(screen.getByLabelText('Insurance Provider'));
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Aetna60054', 'United Health87726']);
    expect(loadPayers).toHaveBeenCalledTimes(1);
  });

  it('picking a payer reports its name and row', async () => {
    const onPick = jest.fn();
    render(<Host loadPayers={() => Promise.resolve(PAYERS)} onPick={onPick} />);
    const input = screen.getByLabelText('Insurance Provider');
    fireEvent.focus(input);
    fireEvent.click(await screen.findByText('Aetna'));
    expect(onPick).toHaveBeenLastCalledWith('Aetna', PAYERS[1]);
    expect(input).toHaveValue('Aetna');
  });

  it('keeps a payer that is not listed as typed (free text)', async () => {
    const onPick = jest.fn();
    render(<Host loadPayers={() => Promise.resolve(PAYERS)} onPick={onPick} />);
    const input = screen.getByLabelText('Insurance Provider');
    await waitFor(() => expect(screen.queryByText('No payers listed — type the insurance company name.')).not.toBeInTheDocument());
    fireEvent.change(input, { target: { value: 'Local Mutual' } });
    expect(onPick).toHaveBeenLastCalledWith('Local Mutual', null);
    expect(screen.getByText(/“Local Mutual” is not in the list/)).toBeInTheDocument();
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });

  it('filters by what is typed and picks with the keyboard', async () => {
    const onPick = jest.fn();
    render(<Host loadPayers={() => Promise.resolve(PAYERS)} onPick={onPick} />);
    const input = screen.getByLabelText('Insurance Provider');
    fireEvent.focus(input);
    await screen.findByText('Aetna');
    fireEvent.change(input, { target: { value: 'unit' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenLastCalledWith('United Health', PAYERS[0]);
  });

  it('shows an old free-text value as it was', () => {
    render(<Host initial="Blue Cross Blue Shield" loadPayers={() => Promise.resolve([])} />);
    expect(screen.getByLabelText('Insurance Provider')).toHaveValue('Blue Cross Blue Shield');
  });

  it.each([['dark', 'bg-slate-800'], ['light', 'bg-white']])('uses the %s theme surface', (theme, cls) => {
    render(<Host theme={theme} loadPayers={() => Promise.resolve([])} />);
    expect(screen.getByLabelText('Insurance Provider')).toHaveClass(cls);
  });
});
