/**
 * Where the server keeps files it writes.
 *
 * In the cloud and in development, uploads live in backend/uploads. A self-hosted install runs
 * from a read-only program folder (Program Files, a macOS app bundle), so the desktop app points
 * AC_UPLOADS_DIR at the practice's data folder instead. Everything that stores or reads an
 * uploaded file goes through uploadsRoot(), so the two never disagree.
 */
const path = require('path');

function uploadsRoot() {
  const configured = (process.env.AC_UPLOADS_DIR || '').trim();
  return configured ? path.resolve(configured) : path.resolve(__dirname, '..', 'uploads');
}

/** The file behind a stored URL path such as /uploads/medical-records/2026-03-28/x.pdf, or null if it leaves the uploads folder. */
function uploadsFile(urlPath) {
  const root = uploadsRoot();
  const rel = String(urlPath || '').replace(/^\/+/, '').replace(/^uploads\//, '');
  const full = path.resolve(root, rel);
  return full.startsWith(root + path.sep) ? full : null;
}

module.exports = { uploadsRoot, uploadsFile };
