import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import MfaResetModal from './MfaResetModal';

const person = { id: 'u1', firstName: 'Dana', lastName: 'Doctor', email: 'd@example.com' };
const mkApi = (over = {}) => ({
  getUserMfaResets: jest.fn().mockResolvedValue({ resets: [{ id: 'r0', created_at: '2026-11-01T10:00:00Z', category_label: 'New or replaced phone', reason: 'Upgraded phone in November', reset_by_name: 'Ann Admin' }] }),
  resetUserMfa: jest.fn().mockResolvedValue({ reset: true, message: 'done' }),
  ...over,
});

describe('MfaResetModal', () => {
  it('needs a category and a reason of at least 10 characters', async () => {
    const api = mkApi();
    render(<MfaResetModal person={person} theme="light" api={api} onClose={() => {}} onDone={() => {}} />);
    const go = screen.getByRole('button', { name: /Reset 2FA/ });
    expect(go).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Lost or stolen phone'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'short' } });
    expect(go).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '  Phone stolen; confirmed in person  ' } });
    expect(go).not.toBeDisabled();
  });

  it('sends the category and trimmed reason, then reports back', async () => {
    const api = mkApi(); const onDone = jest.fn();
    render(<MfaResetModal person={person} theme="dark" api={api} onClose={() => {}} onDone={onDone} />);
    fireEvent.click(screen.getByLabelText('Security concern'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' Suspicious sign-in alert from IT ' } });
    fireEvent.click(screen.getByRole('button', { name: /Reset 2FA/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.resetUserMfa).toHaveBeenCalledWith('u1', { category: 'security_concern', reason: 'Suspicious sign-in alert from IT' });
  });

  it('shows earlier resets with who did them and why', async () => {
    render(<MfaResetModal person={person} theme="light" api={mkApi()} onClose={() => {}} onDone={() => {}} />);
    expect(await screen.findByText('Upgraded phone in November')).toBeInTheDocument();
    expect(screen.getByText(/Ann Admin/)).toBeInTheDocument();
  });

  it('shows the server error and stays open', async () => {
    const api = mkApi({ resetUserMfa: jest.fn().mockRejectedValue(new Error('Dana does not have two-factor authentication set up.')) });
    const onDone = jest.fn();
    render(<MfaResetModal person={person} theme="light" api={api} onClose={() => {}} onDone={onDone} />);
    fireEvent.click(screen.getByLabelText('Other'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Testing the reset flow here' } });
    fireEvent.click(screen.getByRole('button', { name: /Reset 2FA/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('does not have two-factor');
    expect(onDone).not.toHaveBeenCalled();
  });
});
