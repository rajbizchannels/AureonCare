import { passwordProblem, PASSWORD_MIN_LENGTH } from './passwordPolicy';

test('matches the server policy', () => {
  expect(PASSWORD_MIN_LENGTH).toBe(12);
  expect(passwordProblem('')).toMatch(/required/);
  expect(passwordProblem('Ab1!short')).toMatch(/at least 12/);
  expect(passwordProblem('alllowercase123!')).toMatch(/uppercase/);
  expect(passwordProblem('NoNumbersHere!!')).toMatch(/number/);
  expect(passwordProblem('A-Strong-Passphrase!23')).toBeNull();
});
