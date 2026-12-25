// A throwaway licence key and a licence signed with it, for testing installers on build
// machines (they have no AureonCare database to issue a real one).
//   node test/make-test-licence.js <folder>  →  <folder>/test-key.pem, <folder>/test.aclicence
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const backend = process.env.AC_DESKTOP_BACKEND || path.join(__dirname, '..', '..', 'backend');
const { formatLicence } = require(path.join(backend, 'services', 'selfHostedLicence.js'));

const dir = process.argv[2] || '.';
fs.mkdirSync(dir, { recursive: true });
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const today = new Date().toISOString().slice(0, 10);
const until = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
const text = formatLicence({
  v: 1, id: crypto.randomUUID(), number: 'LIC-TEST-0001', licensee: 'Installer test', email: null, country: null,
  plan: 'onprem', maxProviders: 3, maxLocations: 1, validFrom: today, validUntil: until, issuedAt: new Date().toISOString(),
}, privateKey);
fs.writeFileSync(path.join(dir, 'test-key.pem'), publicKey.export({ type: 'spki', format: 'pem' }));
fs.writeFileSync(path.join(dir, 'test.aclicence'), text);
console.log(`test licence in ${dir}`);
