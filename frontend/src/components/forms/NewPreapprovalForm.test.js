/* eslint-disable testing-library/no-node-access -- a chip's remove button and a box's input are found from their label/chip. */
import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import NewPreapprovalForm from './NewPreapprovalForm';

jest.mock('../../hooks/useAudit', () => ({
  useAudit: () => ({ logFormView: jest.fn(), logCreate: jest.fn(), logError: jest.fn(), startAction: jest.fn() }),
}));
jest.mock('../integrations/AIAssistButton', () => () => null);
let mockFeatures = { dentalChart: false };
jest.mock('../clinical/clinicalApi', () => ({ useClinicalFeatures: () => mockFeatures }));

const PATIENTS = [{ id: 'pat-1', first_name: 'Rosa', last_name: 'Diaz', mrn: 'MRN1', insurance_payer_id: 'payer-1' }];
const api = {
  getDiagnoses: jest.fn(), getInsurancePayers: jest.fn(), checkClearinghouseStatus: jest.fn(),
  searchMedicalCodes: jest.fn(), createPreapproval: jest.fn(), getMedicalCodeByCode: jest.fn(),
};

beforeEach(() => {
  mockFeatures = { dentalChart: false };
  api.getDiagnoses.mockResolvedValue([]);
  api.getInsurancePayers.mockResolvedValue([{ id: 'payer-1', name: 'Aetna', payer_id: '60054' }]);
  api.checkClearinghouseStatus.mockResolvedValue({ hasClearinghouse: false });
  api.createPreapproval.mockResolvedValue({ id: 'pa-1' });
  api.searchMedicalCodes.mockImplementation(async (q, type) => {
    if (type === 'icd') return [{ code: 'I10', description: 'Essential hypertension', type: 'ICD-10' }, { code: 'E11.9', description: 'Type 2 diabetes', type: 'ICD-10' }];
    if (type === 'cpt') return [{ code: '99213', description: 'Office visit', type: 'CPT', pa_type: 1 }];
    if (type === 'cdt') return [{ code: 'D2740', description: 'Crown - porcelain/ceramic', type: 'CDT' }];
    return [];
  });
});

const renderForm = (theme = 'light') => render(
  <NewPreapprovalForm theme={theme} api={api} patients={PATIENTS} onClose={jest.fn()} onSuccess={jest.fn()} addNotification={jest.fn()} t={{}} />,
);

/** The search box of the code multi-select under this label. */
const codeInput = (label) => within(screen.getByText(label).closest('div')).getByRole('textbox');

/** ThemedSelect: open the visible combobox and click the patient. */
const choosePatient = async () => {
  fireEvent.click(screen.getAllByRole('combobox')[0]);
  fireEvent.click(await screen.findByRole('option', { name: /Rosa Diaz/ }));
  await screen.findByText('Aetna');
};

const pick = async (placeholder, query, text) => {
  fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: query } });
  fireEvent.click(await screen.findByText(text));
};

describe('NewPreapprovalForm codes', () => {
  it('shows ICD-10 and CPT codes as chips, as the Diagnosis form does, and sends { code, display }', async () => {
    renderForm();
    await choosePatient();
    fireEvent.change(screen.getByPlaceholderText(/MRI of the spine/), { target: { value: 'Knee MRI' } });

    await pick('Search for ICD codes by code or description...', 'hyp', 'Essential hypertension');
    await pick('Search for CPT codes by code or description...', 'off', 'Office visit');
    // The box keeps the chosen code as a chip and its input takes another.
    fireEvent.change(codeInput('Diagnosis Codes (ICD-10)'), { target: { value: 'diab' } });
    fireEvent.click(await screen.findByText('Type 2 diabetes'));

    expect(screen.getByText('I10')).toBeInTheDocument();
    expect(screen.getByText('E11.9')).toBeInTheDocument();
    expect(screen.getByText('99213')).toBeInTheDocument();
    expect(screen.getByText(/Selected: 2/)).toBeInTheDocument();

    // Remove one chip.
    const chip = screen.getByText('E11.9').parentElement;
    fireEvent.click(within(chip).getByRole('button'));
    expect(screen.queryByText('E11.9')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Submit Pre-Authorization Request/ }));
    fireEvent.click(await screen.findByText('Save Only'));
    await waitFor(() => expect(api.createPreapproval).toHaveBeenCalled());
    const body = api.createPreapproval.mock.calls[0][0];
    expect(JSON.parse(body.diagnosis_codes)).toEqual([{ code: 'I10', display: 'Essential hypertension' }]);
    expect(JSON.parse(body.procedure_codes)).toEqual([{ code: '99213', display: 'Office visit' }]);
  });

  it('offers CDT codes as chips for a dental practice, sent with the procedure codes', async () => {
    mockFeatures = { dentalChart: true };
    renderForm('dark');
    await choosePatient();
    fireEvent.change(screen.getByPlaceholderText(/MRI of the spine/), { target: { value: 'Crown 36' } });
    await pick('Search for CDT codes by code or description...', 'crown', 'Crown - porcelain/ceramic');
    expect(screen.getByText('D2740')).toBeInTheDocument();
    expect(screen.getByText('(CDT)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Submit Pre-Authorization Request/ }));
    fireEvent.click(await screen.findByText('Save Only'));
    await waitFor(() => expect(api.createPreapproval).toHaveBeenCalled());
    expect(JSON.parse(api.createPreapproval.mock.calls[0][0].procedure_codes)).toEqual([{ code: 'D2740', display: 'Crown - porcelain/ceramic' }]);
  });

  it('has no CDT field outside dentistry', () => {
    renderForm();
    expect(screen.queryByPlaceholderText('Search for CDT codes by code or description...')).not.toBeInTheDocument();
  });
});
