// /api/archive — a practice's archives. Every handler works on the signed-in practice's own
// archive schema in the archive database (services/archiveStore.js); nothing here can list,
// read, restore or delete another practice's archive.
const express = require('express');
const router = express.Router();
const { requireAdmin } = require('../middleware/auth');
const archiveStore = require('../services/archiveStore');

router.use(requireAdmin);
// Archiving is opt-in (archiveDb.js). Without an archive database, say so plainly; the list of
// archivable modules still answers.
router.use((req, res, next) => {
  if (require('../archiveDb').archiveConfigured || req.path === '/modules') return next();
  return res.status(503).json({ error: 'Archive storage is not set up on this server.', code: 'ARCHIVE_NOT_CONFIGURED' });
});

const ctxOf = (req) => ({
  db: req.db,
  tenantSchema: req.tenant && req.tenant.schemaName,
  practiceId: req.tenant && req.tenant.practiceId,
  user: req.user,
});

const fail = (res, e, what) => {
  if (e.statusCode && e.statusCode < 500) return res.status(e.statusCode).json({ error: e.message, code: e.code });
  if (e.statusCode === 503) return res.status(503).json({ error: e.message, code: e.code });
  console.error(`[archive] ${what}:`, e.message);
  // The archive database cannot be reached: say so (no address or password in the message).
  if (['ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', '28P01', '28000', '3D000'].includes(e.code)) {
    const why = /^28/.test(e.code) ? 'the user name or password in AC_ARCH_URI was refused'
      : e.code === '3D000' ? 'the database named in AC_ARCH_URI does not exist'
        : 'its address could not be reached (with Supabase, use the connection pooler address, not db.<ref>.supabase.co)';
    return res.status(503).json({ error: `The archive database is not reachable: ${why}.`, code: 'ARCHIVE_UNREACHABLE' });
  }
  return res.status(500).json({ error: `Failed to ${what}` });
};

router.get('/modules', (req, res) => {
  res.json({
    modules: Object.entries(archiveStore.MODULES).map(([key, m]) => ({
      key, name: m.name, description: m.description, tableCount: m.tables.length, tables: m.tables,
    })),
  });
});

router.post('/create', async (req, res) => {
  try {
    const { archiveName, description, selectedModules, retentionDays } = req.body || {};
    const archive = await archiveStore.createArchive(ctxOf(req), { name: archiveName, description, modules: selectedModules, retentionDays });
    res.json({ success: true, message: 'Archive created successfully', archive });
  } catch (e) { fail(res, e, 'create archive'); }
});

router.get('/list', async (req, res) => {
  try {
    const status = String(req.query.status || '').trim() || null;
    const archives = await archiveStore.listArchives(ctxOf(req).tenantSchema, { status });
    res.json({ archives, count: archives.length });
  } catch (e) { fail(res, e, 'list archives'); }
});

router.get('/stats/summary', async (req, res) => {
  try { res.json({ stats: await archiveStore.stats(ctxOf(req).tenantSchema) }); }
  catch (e) { fail(res, e, 'get archive statistics'); }
});

router.get('/:id', async (req, res) => {
  try { res.json({ archive: await archiveStore.getArchive(ctxOf(req).tenantSchema, req.params.id) }); }
  catch (e) { fail(res, e, 'get archive'); }
});

router.get('/:id/browse', async (req, res) => {
  try {
    const { table, limit, offset } = req.query;
    res.json(await archiveStore.browse(ctxOf(req).tenantSchema, req.params.id, { table, limit, offset }));
  } catch (e) { fail(res, e, 'browse archive'); }
});

router.post('/:id/restore', async (req, res) => {
  try { res.json(await archiveStore.restore(ctxOf(req), req.params.id, { tables: req.body && req.body.tables })); }
  catch (e) { fail(res, e, 'restore archive'); }
});

router.delete('/:id', async (req, res) => {
  try { res.json(await archiveStore.remove(ctxOf(req), req.params.id)); }
  catch (e) { fail(res, e, 'delete archive'); }
});

module.exports = router;
