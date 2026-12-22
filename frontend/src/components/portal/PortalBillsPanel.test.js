import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PortalBillsPanel from './PortalBillsPanel';

jest.mock('./PortalMembershipSection', () => () => null);
jest.mock('../../utils/openPdf', () => ({ openPdf: jest.fn(() => Promise.resolve()) }));
// eslint-disable-next-line import/first
import { openPdf } from '../../utils/openPdf';

const invoice = { id: 'i1', invoiceNumber: 'INV-1', issueDate: '2026-12-01', status: 'sent', balanceDue: 80, totalAmount: 80 };
const visa = { id: 'pm_1', brand: 'visa', last4: '4242', expMonth: 12, expYear: 2099 };

const makeApi = (over = {}) => ({
  portalGetInvoices: jest.fn().mockResolvedValue({ invoices: [invoice], cardPayments: true, currency: 'USD' }),
  portalListCards: jest.fn().mockResolvedValue({ enabled: true, cards: [visa], autopayCardId: null, practiceName: 'Test Clinic' }),
  portalInvoicePdf: jest.fn(),
  portalSuperbill: jest.fn(),
  portalStatement: jest.fn(),
  portalPayInvoice: jest.fn().mockResolvedValue({ url: 'https://stripe.test/pay' }),
  portalPayWithSavedCard: jest.fn().mockResolvedValue({ status: 'paid', amount: 80 }),
  portalEnableAutopay: jest.fn().mockResolvedValue({ enabled: true }),
  portalDisableAutopay: jest.fn(),
  portalRemoveCard: jest.fn(),
  portalStartCardSetup: jest.fn(),
  ...over,
});

beforeEach(() => { jest.spyOn(window, 'confirm').mockReturnValue(true); openPdf.mockReset(); openPdf.mockImplementation(() => Promise.resolve()); });
afterEach(() => jest.restoreAllMocks());

test('offers the plain invoice PDF next to the superbill', async () => {
  const api = makeApi();
  render(<PortalBillsPanel theme="light" api={api} patientId="p1" addNotification={jest.fn()} />);
  await userEvent.click(await screen.findByTestId('portal-invoice-pdf'));
  expect(openPdf).toHaveBeenCalledWith(expect.any(Function), 'invoice-INV-1.pdf');
  await openPdf.mock.calls[0][0]();
  expect(api.portalInvoicePdf).toHaveBeenCalledWith('p1', 'i1');
});

test('pays a bill in one click with the saved card, then reloads the bills', async () => {
  const api = makeApi();
  const note = jest.fn();
  render(<PortalBillsPanel theme="light" api={api} patientId="p1" addNotification={note} />);
  await userEvent.click(await screen.findByTestId('pay-saved'));
  expect(api.portalPayWithSavedCard).toHaveBeenCalledWith('p1', 'i1', 'pm_1');
  await waitFor(() => expect(note).toHaveBeenCalledWith('success', expect.stringMatching(/Paid/)));
  expect(api.portalGetInvoices).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Pay with another card')).toBeInTheDocument();
});

test('autopay needs the patient to tick the consent wording first', async () => {
  const api = makeApi();
  render(<PortalBillsPanel theme="light" api={api} patientId="p1" addNotification={jest.fn()} />);
  await userEvent.click(await screen.findByTestId('autopay-pm_1'));
  const turnOn = screen.getByRole('button', { name: 'Turn on autopay' });
  expect(turnOn).toBeDisabled();
  expect(screen.getByText(/I authorise Test Clinic to charge my card ending 4242/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('checkbox'));
  await userEvent.click(turnOn);
  expect(api.portalEnableAutopay).toHaveBeenCalledWith('p1', 'pm_1');
});

test('without saved cards there is only Pay now and no one-click button', async () => {
  const api = makeApi({ portalListCards: jest.fn().mockResolvedValue({ enabled: true, cards: [] }) });
  render(<PortalBillsPanel theme="light" api={api} patientId="p1" addNotification={jest.fn()} />);
  expect(await screen.findByText(/No saved cards/)).toBeInTheDocument();
  expect(screen.queryByTestId('pay-saved')).toBeNull();
  expect(screen.getByText('Pay now')).toBeInTheDocument();
});
