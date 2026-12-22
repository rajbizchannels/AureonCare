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
