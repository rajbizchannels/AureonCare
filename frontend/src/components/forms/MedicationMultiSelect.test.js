/* eslint-disable testing-library/no-node-access -- the chip element carries the theme classes. */
import React, { useState } from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import MedicationMultiSelect, { toMedicationList, medicationLabel } from './MedicationMultiSelect';

const Host = ({ initial, search, theme = 'light', onValue = () => {} }) => {
  const [value, setValue] = useState(initial);
  return (
    <MedicationMultiSelect
      id="meds" theme={theme} label="Current Medications" value={value} search={search}
      onChange={(v) => { setValue(v); onValue(v); }}
    />
  );
};

describe('toMedicationList', () => {
  it('reads old free-text answers as one medicine per line', () => {
    expect(toMedicationList('Metformin 500 mg twice daily\nLisinopril 10 mg; Aspirin')).toEqual(
      ['Metformin 500 mg twice daily', 'Lisinopril 10 mg', 'Aspirin']);
  });
  it('keeps arrays, drops blanks and duplicates, and names catalogue rows', () => {
    expect(toMedicationList(['A', ' ', 'a', { genericName: 'metformin', strength: '500 mg' }])).toEqual(['A', 'metformin 500 mg']);
    expect(toMedicationList(null)).toEqual([]);
    expect(toMedicationList('')).toEqual([]);
  });
  it('does not repeat a strength already in the name', () => {
    expect(medicationLabel({ drugName: 'Amoxicillin 500 mg', strength: '500 mg' })).toBe('Amoxicillin 500 mg');
  });
});

describe('MedicationMultiSelect', () => {
  it('shows a legacy text value as chips', () => {
    render(<Host initial={'Metformin 500 mg\nLisinopril 10 mg'} />);
    expect(screen.getByText('Metformin 500 mg')).toBeInTheDocument();
    expect(screen.getByText('Lisinopril 10 mg')).toBeInTheDocument();
    expect(screen.getByText(/Listed: 2/)).toBeInTheDocument();
  });

  it('searches the catalogue (as ePrescribe does) and adds the picked medicine as a chip', async () => {
    const search = jest.fn().mockResolvedValue([
      { genericName: 'metformin', strength: '500 mg', dosageForm: 'tablet' },
      { genericName: 'metformin', strength: '850 mg', dosageForm: 'tablet' },
    ]);
    const onValue = jest.fn();
    render(<Host initial={[]} search={search} onValue={onValue} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'metf' } });
    fireEvent.click(await screen.findByText('metformin 850 mg'));
    expect(search).toHaveBeenCalledWith('metf');
    expect(onValue).toHaveBeenLastCalledWith(['metformin 850 mg']);
    expect(screen.getByRole('button', { name: 'Remove metformin 850 mg' })).toBeInTheDocument();
  });

  it('adds a medicine that is not listed as typed, on Enter', async () => {
    const search = jest.fn().mockResolvedValue([]);
    const onValue = jest.fn();
    render(<Host initial={['Aspirin 81 mg']} search={search} onValue={onValue} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'Grandma’s herbal tea' } });
    expect(screen.getByText('Add “Grandma’s herbal tea”')).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onValue).toHaveBeenLastCalledWith(['Aspirin 81 mg', 'Grandma’s herbal tea']);
    await waitFor(() => expect(input).toHaveValue(''));
  });

  it('does not add the same medicine twice, and removes chips', () => {
    const onValue = jest.fn();
    render(<Host initial={['Aspirin 81 mg']} onValue={onValue} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'aspirin 81 MG' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onValue).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Aspirin 81 mg' }));
    expect(onValue).toHaveBeenLastCalledWith([]);
  });

  it('Backspace in an empty box removes the last chip', () => {
    const onValue = jest.fn();
    render(<Host initial={['A', 'B']} onValue={onValue} />);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Backspace' });
    expect(onValue).toHaveBeenLastCalledWith(['A']);
  });

  it('is read-only when disabled', () => {
    render(<MedicationMultiSelect theme="light" value={['A']} onChange={() => {}} disabled />);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Remove/ })).not.toBeInTheDocument();
    expect(screen.getByText('A')).toBeInTheDocument();
  });

  it.each([['dark', 'bg-slate-800', 'bg-blue-900/50'], ['light', 'bg-white', 'bg-blue-100']])(
    'uses %s theme surfaces for the box and chips', (theme, box, chip) => {
      render(<Host initial={['A']} theme={theme} />);
      expect(screen.getByTestId('medication-chips')).toHaveClass(box);
      expect(screen.getByText('A').parentElement).toHaveClass(chip);
    });
});
