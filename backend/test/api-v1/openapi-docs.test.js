// The published OpenAPI copy (frontend/public/docs/api/openapi.json) matches backend/openapi/v1.js.
const fs = require('fs');
const path = require('path');
const want = `${JSON.stringify(require('../../openapi/v1'), null, 2)}\n`;
const file = path.join(__dirname, '..', '..', '..', 'frontend', 'public', 'docs', 'api', 'openapi.json');
const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
if (have !== want) { console.log('  FAIL docs/api/openapi.json is out of date: run `npm run docs:api`'); process.exit(1); }
console.log('  ok   docs/api/openapi.json is up to date\n\n1/1 checks passed.');
