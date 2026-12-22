import React, { useState } from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent } from '@testing-library/react';
import DynamicFormRenderer from './DynamicFormRenderer';
import { FORM_TEMPLATES } from '../../data/formTemplates';

jest.mock('./SignatureCapture', () => () => null);

const FIELDS = [
  { id: 'meds', type: 'medication_list', label: 'Current medications' },
  { id: 'insurer', type: 'payer', label: 'Insurance company' },
];

const Host = ({ initial = {}, onData = () => {}, ...rest }) => {
  const [data, setData] = useState(initial);
  return <DynamicFormRenderer fields={FIELDS} formData={data} onChange={(d) => { setData(d); onData(d); }} {...rest} />;
};

describe('DynamicFormRenderer — medication_list and payer fields', () => {
  it('draws both types (no "cannot be shown" notice)', () => {
    render(<Host />);
    expect(screen.queryByText(/cannot be shown/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Current medications')).toBeInTheDocument();
    expect(screen.getByLabelText('Insurance company')).toBeInTheDocument();
  });

  it('answers saved as text show as chips; new medicines are stored as a list', async () => {
    const onData = jest.fn();
    const searchMedications = jest.fn().mockResolvedValue([{ genericName: 'atorvastatin', strength: '20 mg' }]);
    render(<Host initial={{ meds: 'Metformin 500 mg\nAspirin 81 mg' }} onData={onData} searchMedications={searchMedications} />);
    expect(screen.getByText('Metformin 500 mg')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Current medications'), { target: { value: 'atorv' } });
    fireEvent.click(await screen.findByText('atorvastatin 20 mg'));
    expect(onData).toHaveBeenLastCalledWith({ meds: ['Metformin 500 mg', 'Aspirin 81 mg', 'atorvastatin 20 mg'] });
  });

  it("offers the practice's payers and keeps a typed one", async () => {
    const onData = jest.fn();
    render(<Host onData={onData} loadPayers={() => Promise.resolve([{ id: 'p', name: 'Cigna' }])} />);
    const input = screen.getByLabelText('Insurance company');
    fireEvent.focus(input);
    fireEvent.click(await screen.findByText('Cigna'));
    expect(onData).toHaveBeenLastCalledWith({ insurer: 'Cigna' });
    fireEvent.change(input, { target: { value: 'Village Health Plan' } });
    expect(onData).toHaveBeenLastCalledWith({ insurer: 'Village Health Plan' });
  });

  it('is read-only in a preview', () => {
    render(<Host initial={{ meds: ['A'], insurer: 'Cigna' }} readOnly theme="dark" />);
    expect(screen.queryByRole('button', { name: /Remove/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Insurance company')).toBeDisabled();
  });

  it("the library's intake questionnaire asks for medicines as a medication list, and insurers as payers", () => {
    const intake = FORM_TEMPLATES.find((t) => t.slug === 'patient-intake-questionnaire');
    expect(intake.fields.find((f) => f.id === 'medications_list').type).toBe('medication_list');
    const ins = FORM_TEMPLATES.find((t) => t.slug === 'insurance-verification');
    expect(ins.fields.filter((f) => f.type === 'payer').map((f) => f.id)).toEqual(['primary_insurer', 'secondary_insurer']);
  });
});
