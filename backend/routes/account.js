// Self-service account deletion for a signed-in staff member (services/accountDeletion.js).
// Patients use the portal twin: /api/patient-portal/:patientId/account/deletion and …/delete.
//
//   GET    /api/account/deletion  what would be deleted and kept, and anything that blocks it
//   DELETE /api/account           { confirm: 'DELETE MY ACCOUNT', password } or
//                                 { confirm, provider: 'google'|'microsoft', accessToken }
const express = require('express');
const { authenticate } = require('../middleware/auth');
const AD = require('../services/accountDeletion');
const authCookies = require('../utils/authCookies');

const router = express.Router();

const send = (res, e, what) => {
  if (e.statusCode) return res.status(e.statusCode).json(e.body || { error: e.message });
  console.error(`[account] ${what}:`, e.message);
  return res.status(500).json({ error: `Failed to ${what}` });
};

router.get('/deletion', authenticate, async (req, res) => {
  try { res.json(await AD.preview(req.app.locals.pool, req.user.id)); } catch (e) { send(res, e, 'load the deletion summary'); }
});

router.delete('/', authenticate, async (req, res) => {
  const base = req.app.locals.pool; // shared identity tables only (public.users, memberships)
  try {
    const account = await AD.accountOf(base, req.user.id);
    if (!account) return res.status(404).json({ error: 'Account not found' });
    await AD.verify(base, req.body, { email: account.email, hashes: [account.password_hash], personId: account.id, scope: 'staff' });
    const blockers = await AD.blockersFor(base, account.id);
    if (blockers.length) return res.status(409).json({ error: 'This account cannot be deleted yet.', blockers });
    const out = await AD.performDeletion(base, account.id, {
      kind: 'staff', ip: req.ip, oldEmail: account.email, firstName: account.first_name,
      extraPracticeIds: [req.tenant && req.tenant.practiceId],
    });
    try { authCookies.clearAuthCookies(res); } catch (_) { /* header-only clients */ }
    res.json(out);
  } catch (e) { send(res, e, 'delete the account'); }
});

module.exports = router;
