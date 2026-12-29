import { isPhoneValid, validateOptionalPhone, normalisePhone } from './validators';

test('German mobile numbers in every common form are accepted', () => {
  for (const n of ['+49 1512 6071606', '+4915126071606', '0049 1512 6071606', '4915126071606']) {
    expect(validateOptionalPhone(n)).toBeNull();
    expect(isPhoneValid(n)).toBe(true);
  }
});

test('numbers are saved in international form', () => {
  expect(normalisePhone('0049 1512 6071606')).toBe('+4915126071606');
  expect(normalisePhone('+44 7700 900123')).toBe('+447700900123');
  expect(normalisePhone('4915126071606')).toBe('+4915126071606');
  expect(normalisePhone('0151 2345678')).toBe('0151 2345678'); // local: kept as typed
});

test('other countries still checked, and nonsense refused', () => {
  expect(validateOptionalPhone('+1 555 123 4567')).toBeNull();
  expect(validateOptionalPhone('+44 7700 900123')).toBeNull();
  expect(validateOptionalPhone('+1 555 123')).not.toBeNull();
  expect(validateOptionalPhone('12345')).toMatch(/country code/);
  expect(validateOptionalPhone('')).toBeNull();
});

describe('validatePhone (practice settings)', () => {
  const { validatePhone } = require('./validators');
  it.each(['+49 30 1234567', '+49 (0)30 1234567', '0049 30 1234567', '030 1234567', '+44 20 7946 0958', '(555) 123-4567', '+1 555 123 4567'])('accepts %s', (n) => {
    expect(validatePhone(n).isValid).toBe(true);
  });
  it.each(['12', 'abc', '+49 1'])('rejects %s', (n) => {
    expect(validatePhone(n).isValid).toBe(false);
  });
  it('requires a number', () => { expect(validatePhone('').isValid).toBe(false); });
});
