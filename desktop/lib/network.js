/**
 * Letting the practice's other computers use AureonCare.
 *
 * When "other computers" is switched on, this computer serves AureonCare over HTTPS on the
 * office network (port 47312), with a certificate made for it at setup. The AureonCare app on
 * the other computers finds this one by asking on the network (discovery, UDP port 47313), and
 * then trusts exactly this certificate (its fingerprint), so the connection is encrypted and
 * cannot be intercepted, with no certificate warnings and nothing to configure.
 *
 * The server itself listens on 127.0.0.1 only; everything from the network comes through here.
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const https = require('https');
const dgram = require('dgram');
const crypto = require('crypto');

const DISCOVERY_PORT = 47313;
const HELLO = 'AUREONCARE_DISCOVER_1';

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

function hostName() { return os.hostname().replace(/\.local$/i, ''); }

/** The certificate for this computer, made once and kept in <data>/tls. */
async function ensureCertificate(dataDir) {
  const dir = path.join(dataDir, 'tls');
  const keyFile = path.join(dir, 'server.key');
  const certFile = path.join(dir, 'server.crt');
  const host = hostName();
  const ips = lanAddresses();
  if (fs.existsSync(keyFile) && fs.existsSync(certFile)) {
    const cert = new crypto.X509Certificate(fs.readFileSync(certFile));
    const san = cert.subjectAltName || '';
    const fresh = new Date(cert.validTo) - Date.now() > 30 * 86400000;
    // Remade if this computer's name or network address changed, or it is near its end.
    if (fresh && san.includes(`DNS:${host}`) && ips.every((ip) => san.includes(`IP Address:${ip}`))) {
      return { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile), fingerprint: fingerprintOf(cert) };
    }
  }
  const selfsigned = require('selfsigned');
  const alt = [{ type: 2, value: host }, { type: 2, value: `${host}.local` }, { type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }]
    .concat(ips.map((ip) => ({ type: 7, ip })));
  const pems = await selfsigned.generate([{ name: 'commonName', value: `AureonCare on ${host}` }, { name: 'organizationName', value: 'AureonCare (this practice)' }], {
    keySize: 2048, days: 825, algorithm: 'sha256',
    extensions: [{ name: 'basicConstraints', cA: false }, { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true }, { name: 'subjectAltName', altNames: alt }],
  });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(keyFile, pems.private, { mode: 0o600 });
  fs.writeFileSync(certFile, pems.cert);
  return { key: pems.private, cert: pems.cert, fingerprint: fingerprintOf(new crypto.X509Certificate(pems.cert)) };
}

/** SHA-256 fingerprint as people compare it: 8 groups of 4. */
function fingerprintOf(x509) {
  return x509.fingerprint256.replace(/:/g, '').slice(0, 32).match(/.{4}/g).join(' ');
}
const sameFingerprint = (a, b) => String(a || '').replace(/[^0-9A-F]/gi, '').toUpperCase().slice(0, 32) === String(b || '').replace(/[^0-9A-F]/gi, '').toUpperCase().slice(0, 32);

/** HTTPS on the network, passed through to the server on 127.0.0.1 (pages, API and live updates). */
function startProxy({ port, appPort, key, cert }) {
  const target = { host: '127.0.0.1', port: appPort };
  const forwarded = (req) => ({
    ...req.headers,
    'x-forwarded-for': [req.headers['x-forwarded-for'], req.socket.remoteAddress].filter(Boolean).join(', '),
    'x-forwarded-proto': 'https',
    'x-forwarded-host': req.headers.host || '',
  });
  const server = https.createServer({ key, cert, minVersion: 'TLSv1.2' }, (req, res) => {
    const up = http.request({ ...target, method: req.method, path: req.url, headers: forwarded(req) }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' }); res.end('AureonCare is starting. Try again in a moment.'); });
    req.pipe(up);
  });
  // WebSocket upgrades (live updates).
  server.on('upgrade', (req, socket, head) => {
    const upstream = net.connect(target.port, target.host, () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (const [k, v] of Object.entries(forwarded(req))) lines.push(`${k}: ${v}`);
      upstream.write(lines.join('\r\n') + '\r\n\r\n');
      if (head && head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => resolve(server));
  });
}

/** Answer other AureonCare computers asking where the practice's server is. */
function startDiscoveryResponder(info) {
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  sock.on('message', (msg, rinfo) => {
    if (String(msg).trim() !== HELLO) return;
    const reply = Buffer.from(JSON.stringify({ app: 'aureoncare', ...info() }));
    sock.send(reply, rinfo.port, rinfo.address);
  });
  sock.on('error', () => { try { sock.close(); } catch (_) {} });
  sock.bind(DISCOVERY_PORT, '0.0.0.0');
  return sock;
}

/** Find practice servers on this network (a few seconds). → [{ name, url, fingerprint, host }] */
function discover(timeoutMs = 3000) {
  return new Promise((resolve) => {
    const found = new Map();
    const sock = dgram.createSocket('udp4');
    sock.on('message', (msg) => {
      try {
        const d = JSON.parse(String(msg));
        if (d.app === 'aureoncare' && d.url) found.set(d.url, d);
      } catch (_) { /* not ours */ }
    });
    sock.on('error', () => {});
    sock.bind(0, () => {
      sock.setBroadcast(true);
      const targets = new Set(['255.255.255.255']);
      for (const list of Object.values(os.networkInterfaces())) {
        for (const a of list || []) {
          if (a.family !== 'IPv4' || a.internal || !a.netmask) continue;
          const ip = a.address.split('.').map(Number), mask = a.netmask.split('.').map(Number);
          targets.add(ip.map((o, i) => (o & mask[i]) | (~mask[i] & 255)).join('.'));
        }
      }
      const send = () => targets.forEach((t) => sock.send(HELLO, DISCOVERY_PORT, t, () => {}));
      send(); setTimeout(send, 800);
    });
    setTimeout(() => { try { sock.close(); } catch (_) {} resolve([...found.values()]); }, timeoutMs);
  });
}

/** Look at a server by its address, to show its fingerprint before trusting it. */
function probe(address) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`); } catch (e) { return reject(new Error('That address does not look right.')); }
    if (!u.port) u.port = '47312';
    u.protocol = 'https:';
    const req = https.get({ host: u.hostname, port: u.port, path: '/api/self-hosted', rejectUnauthorized: false, timeout: 5000, agent: false }, (res) => {
      const cert = res.socket.getPeerX509Certificate && res.socket.getPeerX509Certificate();
      let body = ''; res.on('data', (d) => { body += d; });
      res.on('end', () => {
        let j = {}; try { j = JSON.parse(body); } catch (_) {}
        if (!j.selfHosted) return reject(new Error('That computer answered, but it is not an AureonCare practice server.'));
        resolve({ url: `https://${u.hostname}:${u.port}`, host: u.hostname, fingerprint: cert ? fingerprintOf(cert) : null, name: j.practiceName || u.hostname });
      });
    });
    req.on('timeout', () => req.destroy(new Error('No answer from that address. Is AureonCare running there, with "other computers" switched on?')));
    req.on('error', (e) => reject(new Error(/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|timeout|No answer/.test(e.message) ? 'No answer from that address. Is AureonCare running there, with "other computers" switched on?' : e.message)));
  });
}

module.exports = { ensureCertificate, startProxy, startDiscoveryResponder, discover, probe, lanAddresses, hostName, fingerprintOf, sameFingerprint, DISCOVERY_PORT };
