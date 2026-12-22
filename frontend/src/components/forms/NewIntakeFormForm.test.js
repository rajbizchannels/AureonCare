import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import NewIntakeFormForm from './NewIntakeFormForm';

jest.mock('../../hooks/useAudit', () => ({
  useAudit: () => ({ logFormView: jest.fn(), logCreate: jest.fn(), logUpdate: jest.fn(), logError: jest.fn(), startAction: jest.fn() }),
}));

const PATIENTS = [{ id: 7, first_name: 'Rosa', last_name: 'Diaz', mrn: 'MRN7' }];
const api = { searchMedications: jest.fn(), getInsurancePayers: jest.fn(), createIntakeForm: jest.fn(), updateIntakeForm: jest.fn() };

beforeEach(() => {
  api.searchMedications.mockResolvedValue([{ genericName: 'lisinopril', strength: '10 mg', dosageForm: 'tablet', ndcCode: '1' }]);
  api.getInsurancePayers.mockResolvedValue([{ id: 'payer-1', name: 'Aetna', payer_id: '60054' }]);
  api.createIntakeForm.mockResolvedValue({ id: 'f1' });
  api.updateIntakeForm.mockResolvedValue({ id: 'f0' });
});

const renderForm = (editingForm = null, theme = 'light') => render(
  <NewIntakeFormForm theme={theme} api={api} patients={PATIENTS} editingForm={editingForm}
    onClose={jest.fn()} onSuccess={jest.fn()} addNotification={jest.fn()} />,
);

describe('NewIntakeFormForm — medications and insurance provider', () => {
  it('a form saved with free text shows its medicines as chips and keeps the typed insurer', () => {
    renderForm({
      id: 'f0', patient_id: '7', form_type: 'general', form_name: 'Old', status: 'draft',
      form_data: { current_medications: 'Metformin 500 mg\nAspirin 81 mg', insurance_provider: 'Blue Cross Blue Shield' },
    });
    expect(screen.getByText('Metformin 500 mg')).toBeInTheDocument();
    expect(screen.getByText('Aspirin 81 mg')).toBeInTheDocument();
    expect(screen.getByLabelText('Insurance Provider')).toHaveValue('Blue Cross Blue Shield');
  });

  it('saves picked and typed medicines and a payer from the list', async () => {
    renderForm(null, 'dark');
    fireEvent.click(screen.getAllByRole('combobox')[0]);
    fireEvent.click(await screen.findByRole('option', { name: /Rosa Diaz/ }));
    fireEvent.change(screen.getByPlaceholderText(/New Patient Intake/), { target: { value: 'Intake' } });

    const meds = screen.getByLabelText('Current Medications');
    fireEvent.change(meds, { target: { value: 'lisin' } });
    fireEvent.click(await screen.findByText('lisinopril 10 mg'));
    fireEvent.change(meds, { target: { value: 'Turmeric capsules' } });
    fireEvent.keyDown(meds, { key: 'Enter' });

    const payer = screen.getByLabelText('Insurance Provider');
    fireEvent.focus(payer);
    fireEvent.click(await screen.findByText('Aetna'));

    fireEvent.click(screen.getByRole('button', { name: /Create Form/ }));
    await waitFor(() => expect(api.createIntakeForm).toHaveBeenCalled());
    const { form_data: fd, patient_id: pid } = api.createIntakeForm.mock.calls[0][0];
    expect(String(pid)).toBe('7');
    expect(fd.current_medications_list).toEqual(['lisinopril 10 mg', 'Turmeric capsules']);
    expect(fd.current_medications).toBe('lisinopril 10 mg\nTurmeric capsules');
    expect(fd.insurance_provider).toBe('Aetna');
    expect(fd.insurance_payer_id).toBe('payer-1');
    expect(api.searchMedications).toHaveBeenCalledWith('lisin', null, null, 20);
  });

  it('a payer that is not listed is saved as typed, without a payer id', async () => {
    renderForm({ id: 'f0', patient_id: '7', form_type: 'general', form_name: 'Old', status: 'draft', form_data: { insurance_payer_id: 'payer-1', insurance_provider: 'Aetna' } });
    fireEvent.change(screen.getByLabelText('Insurance Provider'), { target: { value: 'Small Local Mutual' } });
    fireEvent.click(screen.getByRole('button', { name: /Update Form/ }));
    await waitFor(() => expect(api.updateIntakeForm).toHaveBeenCalled());
    const { form_data: fd } = api.updateIntakeForm.mock.calls[0][1];
    expect(fd.insurance_provider).toBe('Small Local Mutual');
    expect(fd.insurance_payer_id).toBeNull();
    expect(fd.current_medications_list).toEqual([]);
  });
});
