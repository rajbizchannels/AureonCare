// Mirrors backend/utils/passwordPolicy.js so forms say what the server will accept.
// The server is the authority (it also refuses passwords found in known breaches).
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
export const PASSWORD_HINT = `At least ${PASSWORD_MIN_LENGTH} characters, with lowercase and uppercase letters, a number and a symbol`;

/** @returns {string|null} what is wrong with the password, or null when it meets the policy */
export function passwordProblem(password) {
  const p = typeof password === 'string' ? password : '';
  if (!p) return 'Password is required';
  if (p.length < PASSWORD_MIN_LENGTH) return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long`;
  if (p.length > PASSWORD_MAX_LENGTH) return `Password must be at most ${PASSWORD_MAX_LENGTH} characters long`;
  if (!(/[a-z]/.test(p) && /[A-Z]/.test(p) && /[0-9]/.test(p) && /[^A-Za-z0-9]/.test(p))) {
    return 'Password must include lowercase, uppercase, a number, and a special character';
  }
  return null;
}
