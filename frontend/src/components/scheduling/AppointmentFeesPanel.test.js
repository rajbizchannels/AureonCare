import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AppointmentFeesPanel from './AppointmentFeesPanel';
import { cj } from '../clinical/clinicalApi';

jest.mock('../clinical/clinicalApi', () => ({ cj: jest.fn() }));

test('edits and saves the deposit and fees of a type', async () => {
  cj.mockImplementation(async (path, opts) => (opts && opts.method === 'PUT'
    ? { id: 1, name: 'Consultation', deposit_amount: '30.00', deposit_scope: 'all', no_show_fee: null, late_cancel_fee: null, late_cancel_hours: 24 }
    : [{ id: 1, name: 'Consultation', deposit_amount: null, deposit_scope: 'online', no_show_fee: null, late_cancel_fee: null, late_cancel_hours: 24 }]));
  render(<AppointmentFeesPanel theme="light" />);
  fireEvent.change(await screen.findByLabelText('Consultation deposit'), { target: { value: '30' } });
  fireEvent.change(screen.getByLabelText('Consultation deposit scope'), { target: { value: 'all' } });
  fireEvent.click(screen.getByRole('button', { name: /Save/ }));
  await waitFor(() => expect(cj).toHaveBeenCalledWith('/appointment-fees/types/1', { method: 'PUT', body: { deposit_amount: '30', deposit_scope: 'all' } }));
});
