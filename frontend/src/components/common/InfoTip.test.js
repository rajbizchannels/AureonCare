import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent } from '@testing-library/react';
import InfoTip from './InfoTip';
import { getSetupTip, SETUP_TIP_KEYS } from '../../constants/integrationSetupTips';

const tip = { title: 'Availity', steps: ['Create an app at developer.availity.com', 'Copy the client ID and secret'], note: 'Claims go by 837 upload.' };

test('hidden until hovered; hover shows the steps; leaving hides them', () => {
  render(<InfoTip tip={tip} label="How to set up Availity" theme="light" />);
  const button = screen.getByRole('button', { name: 'How to set up Availity' });
  expect(screen.getByRole('tooltip', { hidden: true })).not.toBeVisible();
  fireEvent.mouseEnter(button.parentElement);
  expect(screen.getByRole('tooltip')).toBeVisible();
  expect(screen.getByText('Create an app at developer.availity.com')).toBeVisible();
  fireEvent.mouseLeave(button.parentElement);
  expect(screen.getByRole('tooltip', { hidden: true })).not.toBeVisible();
});

test('keyboard focus shows it, the button is described by it, Escape closes it', () => {
  render(<InfoTip tip={tip} label="How to set up Availity" theme="dark" />);
  const button = screen.getByRole('button', { name: 'How to set up Availity' });
  const tooltip = screen.getByRole('tooltip', { hidden: true });
  expect(button).toHaveAttribute('aria-describedby', tooltip.id);
  fireEvent.focus(button);
  expect(screen.getByRole('tooltip')).toBeVisible();
  expect(screen.getByText('Claims go by 837 upload.')).toBeVisible();
  fireEvent.keyDown(button, { key: 'Escape' });
  expect(screen.getByRole('tooltip', { hidden: true })).not.toBeVisible();
});

test('tap toggles it open and closed (touch screens)', () => {
  render(<InfoTip tip={tip} label="Help" theme="light" />);
  const button = screen.getByRole('button', { name: 'Help' });
  fireEvent.click(button);
  expect(screen.getByRole('tooltip')).toBeVisible();
  fireEvent.click(button);
  expect(screen.getByRole('tooltip', { hidden: true })).not.toBeVisible();
});

test('renders nothing without steps', () => {
  const { container } = render(<InfoTip tip={null} theme="light" />);
  expect(container).toBeEmptyDOMElement();
});

test("tips fill in this installation's redirect and webhook URLs", () => {
  const urls = { appOrigin: 'https://app.example.test', apiOrigin: 'https://api.example.test' };
  expect(getSetupTip('zoom', urls).steps.join(' ')).toContain('https://api.example.test/api/integrations/oauth/zoom/callback');
  expect(getSetupTip('whatsapp', { ...urls, whatsappWebhookUrl: 'https://x.test/api/whatsapp-webhook' }).steps.join(' '))
    .toContain('https://x.test/api/whatsapp-webhook');
  for (const key of ['optum', 'availity', 'ssi_group', 'surescripts', 'labcorp']) expect(SETUP_TIP_KEYS).toContain(key);
});
