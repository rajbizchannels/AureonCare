/**
 * Sealing for AureonCare Connect (migration 159): a delivery waiting in the cloud for an
 * installed server is encrypted to that installation's X25519 public key at once, so only the
 * installation can open it.
 *
 *   key = SHA-256("aureoncare-connect-v1" ‖ X25519(ephemeral, installation) ‖ ephemeral public key)
 *   AES-256-GCM with a random 96-bit IV; the ephemeral key is new for every delivery.
 */
const crypto = require('crypto');

const b64 = (buf) => buf.toString('base64');
const unb64 = (s) => Buffer.from(String(s || ''), 'base64');

function keyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
}

function derive(shared, ephDer) {
  return crypto.createHash('sha256').update('aureoncare-connect-v1').update(shared).update(ephDer).digest();
}

/** Whether a PEM string is an X25519 public key. */
function isPublicKey(pem) {
  try { return crypto.createPublicKey(String(pem)).asymmetricKeyType === 'x25519'; } catch (_) { return false; }
}

/** Encrypt a JSON value to a public key. → { v, e, iv, ct, tag } */
function sealFor(publicKeyPem, value) {
  const eph = crypto.generateKeyPairSync('x25519');
  const ephDer = eph.publicKey.export({ type: 'spki', format: 'der' });
  const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: crypto.createPublicKey(publicKeyPem) });
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', derive(shared, ephDer), iv);
  const ct = Buffer.concat([c.update(Buffer.from(JSON.stringify(value), 'utf8')), c.final()]);
  return { v: 1, e: b64(ephDer), iv: b64(iv), ct: b64(ct), tag: b64(c.getAuthTag()) };
}

/** Open a sealed value with the matching private key. Throws if it was changed or is not ours. */
function openWith(privateKeyPem, sealed) {
  if (!sealed || sealed.v !== 1) throw new Error('Unknown sealed format');
  const ephDer = unb64(sealed.e);
  const shared = crypto.diffieHellman({
    privateKey: crypto.createPrivateKey(privateKeyPem),
    publicKey: crypto.createPublicKey({ key: ephDer, format: 'der', type: 'spki' }),
  });
  const d = crypto.createDecipheriv('aes-256-gcm', derive(shared, ephDer), unb64(sealed.iv));
  d.setAuthTag(unb64(sealed.tag));
  return JSON.parse(Buffer.concat([d.update(unb64(sealed.ct)), d.final()]).toString('utf8'));
}

const newToken = () => crypto.randomBytes(32).toString('base64url');
const hashToken = (t) => crypto.createHash('sha256').update(String(t || '')).digest('hex');

module.exports = { keyPair, isPublicKey, sealFor, openWith, newToken, hashToken };
