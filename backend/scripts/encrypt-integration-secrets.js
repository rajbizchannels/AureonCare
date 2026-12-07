#!/usr/bin/env node
/**
 * Seals integration secrets stored in plain text before encryption at rest was added (see
 * services/sealIntegrationSecrets.js). The daily cron does the same; this runs it on demand.
 *   npm run secrets:encrypt            seal everything
 *   npm run secrets:encrypt -- --dry   count what would be sealed, change nothing
 */
const path = require('path');
const pool = require(path.join(__dirname, '..', 'db.js'));
const { sealAll } = require(path.join(__dirname, '..', 'services', 'sealIntegrationSecrets.js'));

const dry = process.argv.includes('--dry');
sealAll(pool, { dry })
  .then((out) => { console.log(`${dry ? 'Would seal' : 'Sealed'} secrets in ${out.rows} row(s).`, out.byTable); return pool.end(); })
  .catch((e) => { console.error('secrets:encrypt failed:', e.message); process.exit(1); });
