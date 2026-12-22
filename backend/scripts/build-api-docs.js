#!/usr/bin/env node
/**
 * Writes the Integration API's OpenAPI document (backend/openapi/v1.js) to
 * frontend/public/docs/api/openapi.json, which the reference page at /docs/api/ reads.
 * Run after changing the API: `npm run docs:api`. test/api-v1/openapi-docs.test.js fails when the
 * published copy is out of date.
 */
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', '..', 'frontend', 'public', 'docs', 'api', 'openapi.json');
const json = `${JSON.stringify(require('../openapi/v1'), null, 2)}\n`;
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, json);
console.log(`Wrote ${path.relative(process.cwd(), OUT)} (${json.length} bytes)`);
