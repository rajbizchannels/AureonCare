import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

const mockApp = { language: 'ar', chooseLanguage: jest.fn() };
jest.mock('../../context/AppContext', () => ({ useOptionalApp: () => mockApp }));

const PublicPageShell = require('./PublicPageShell').default;

test('sets the reading direction and offers every language in the footer', () => {
  const { container } = render(<PublicPageShell><main className="min-h-screen">Page</main></PublicPageShell>);
  const root = container.firstChild;
  expect(root).toHaveAttribute('dir', 'rtl');
  expect(root).toHaveAttribute('lang', 'ar');

  const picker = screen.getByRole('combobox', { name: 'اللغة' });
  expect(picker).toHaveValue('ar');
  expect([...picker.options].map((o) => o.textContent)).toEqual(['English', 'Español', 'Français', 'Deutsch', 'العربية']);

  fireEvent.change(picker, { target: { value: 'de' } });
  expect(mockApp.chooseLanguage).toHaveBeenCalledWith('de');
});
