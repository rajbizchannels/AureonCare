/**
 * Where the parts of AureonCare are, in development (this repository) and once installed.
 *
 * Installed, electron-builder puts them beside the app in the resources folder:
 *   resources/backend        the AureonCare server (backend/)
 *   resources/node_modules   the server's dependencies
 *   resources/web            the web app (frontend/build)
 *   resources/pg             PostgreSQL (bin/, lib/, share/)
 *   resources/licence-public-key.pem  AureonCare's licence key
 */
const fs = require('fs');
const path = require('path');

const repo = path.join(__dirname, '..', '..');
const res = process.resourcesPath && fs.existsSync(path.join(process.resourcesPath, 'backend')) ? process.resourcesPath : null;

function pgPlatformDir() {
  const plat = { win32: 'windows', darwin: 'darwin', linux: 'linux' }[process.platform];
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  return path.join(__dirname, '..', 'node_modules', '@embedded-postgres', `${plat}-${arch}`, 'native');
}

const installed = Boolean(res);
const backend = process.env.AC_DESKTOP_BACKEND || (res ? path.join(res, 'backend') : path.join(repo, 'backend'));
const web = process.env.AC_DESKTOP_WEB || (res ? path.join(res, 'web') : path.join(repo, 'frontend', 'build'));
const pgRoot = process.env.AC_DESKTOP_PG || (res ? path.join(res, 'pg') : pgPlatformDir());
const licenceKey = process.env.AC_DESKTOP_LICENCE_KEY || (res ? path.join(res, 'licence-public-key.pem') : path.join(__dirname, '..', 'build', 'licence-public-key.pem'));
const oauthClients = process.env.AC_DESKTOP_OAUTH_CLIENTS || (res ? path.join(res, 'oauth-clients.json') : path.join(__dirname, '..', 'resources', 'oauth-clients.json'));
const ui = path.join(__dirname, '..', 'ui');

const exe = (name) => path.join(pgRoot, 'bin', process.platform === 'win32' ? `${name}.exe` : name);

module.exports = { installed, backend, web, pgRoot, licenceKey, oauthClients, ui, exe };
