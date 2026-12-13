import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AdaPrintSetup from './AdaPrintSetup';
import { cj, pdfBlob } from '../clinical/clinicalApi';
import { openPdf } from '../../utils/openPdf';

jest.mock('../clinical/clinicalApi', () => ({ cj: jest.fn(), pdfBlob: jest.fn() }));
jest.mock('../../utils/openPdf', () => ({ openPdf: jest.fn(() => Promise.resolve()) }));

test('loads the offset, prints the alignment page and saves a new offset', async () => {
  cj.mockImplementation((path, opts) => Promise.resolve(opts && opts.method === 'PUT' ? { ...opts.body, edition: '2019' } : { offsetXmm: 1, offsetYmm: 0, edition: '2019' }));
  const notify = jest.fn();
  render(<AdaPrintSetup theme="light" addNotification={notify} />);
  fireEvent.click(screen.getByText('ADA printing'));
  expect(await screen.findByDisplayValue('1')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Print alignment page'));
  expect(openPdf).toHaveBeenCalledWith(expect.any(Function), 'ADA_alignment.pdf');
  openPdf.mock.calls[0][0]();
  expect(pdfBlob).toHaveBeenCalledWith('/claims/ada-print/alignment.pdf');
  fireEvent.change(screen.getByLabelText('Down (mm)'), { target: { value: '-2' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(cj).toHaveBeenCalledWith('/claims/ada-print/settings', { method: 'PUT', body: { offsetXmm: 1, offsetYmm: -2 } }));
  expect(notify).toHaveBeenCalledWith('success', 'ADA print alignment saved');
});

test('read-only for staff who cannot change it', async () => {
  cj.mockResolvedValue({ offsetXmm: 0, offsetYmm: 0, edition: '2019' });
  render(<AdaPrintSetup theme="dark" canEdit={false} />);
  fireEvent.click(screen.getByText('ADA printing'));
  await waitFor(() => expect(screen.getByLabelText('Right (mm)')).toBeDisabled());
  expect(screen.queryByText('Save')).toBeNull();
});
