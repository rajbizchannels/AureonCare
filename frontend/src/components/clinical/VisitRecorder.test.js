import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import VisitRecorder, { formatTranscript } from './VisitRecorder';
import { cj } from './clinicalApi';

jest.mock('./clinicalApi', () => ({ cj: jest.fn() }));
jest.mock('../../api/apiService', () => ({ apiFetch: jest.fn() }));

describe('VisitRecorder', () => {
  beforeEach(() => cj.mockReset());

  it('labels speakers and swaps them', () => {
    const segs = [{ utterances: [{ speaker: 0, text: 'How is the pain?' }, { speaker: 1, text: 'Better.' }, { speaker: 1, text: 'Mostly.' }] }];
    expect(formatTranscript(segs)).toBe('Clinician: How is the pain?\nPatient: Better. Mostly.');
    expect(formatTranscript(segs, { swap: true })).toBe('Patient: How is the pain?\nClinician: Better. Mostly.');
    expect(formatTranscript([{ utterances: [{ speaker: null, text: 'Plain.' }] }])).toBe('Plain.');
  });

  it('says when speech-to-text is not set up', async () => {
    cj.mockResolvedValue({ configured: false });
    render(<VisitRecorder patientId="p1" />);
    expect(await screen.findByTestId('visit-recorder-off')).toBeInTheDocument();
  });

  it('will not record without the consent tick', async () => {
    cj.mockResolvedValue({ configured: true, diarization: true });
    render(<VisitRecorder patientId="p1" />);
    fireEvent.click(await screen.findByText('Record visit'));
    fireEvent.click(screen.getByText('Start recording'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/patient agreed/i));
    expect(cj).toHaveBeenCalledTimes(1); // status only, no consent posted
  });
});
