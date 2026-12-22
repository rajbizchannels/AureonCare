import { TextEncoder } from 'util'; // jsdom has no TextEncoder
import { parseDicom, isDicom, toRgba, defaultWindow, pixelSpacing, DicomError } from './dicom';

/** Builds a small DICOM file (explicit VR little endian unless `implicit`). */
function makeDicom({ rows = 4, cols = 3, bits = 16, ts = '1.2.840.10008.1.2.1', implicit = false, photometric = 'MONOCHROME2', extra = [], pixels } = {}) {
  const parts = [];
  const u16 = (n) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, n, true); return b; };
  const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
  const str = (s) => { let t = s; if (t.length % 2) t += ' '; return new TextEncoder().encode(t); };
  const el = (g, e, vr, value, forceExplicit) => {
    const exp = forceExplicit || !implicit;
    const long = ['OB', 'OW', 'SQ', 'UN', 'UT'].includes(vr);
    const head = exp
      ? (long ? [u16(g), u16(e), new TextEncoder().encode(vr), new Uint8Array(2), u32(value.length)] : [u16(g), u16(e), new TextEncoder().encode(vr), u16(value.length)])
      : [u16(g), u16(e), u32(value.length)];
    parts.push(...head, value);
  };
  parts.push(new Uint8Array(128), new TextEncoder().encode('DICM'));
  el(0x0002, 0x0010, 'UI', str(ts), true);
  el(0x0008, 0x0060, 'CS', str('DX'));
  el(0x0010, 0x0010, 'PN', str('Doe^Jane'));
  el(0x0008, 0x0020, 'DA', str('20260515'));
  el(0x0028, 0x0002, 'US', u16(1));
  el(0x0028, 0x0004, 'CS', str(photometric));
  el(0x0028, 0x0010, 'US', u16(rows));
  el(0x0028, 0x0011, 'US', u16(cols));
  el(0x0028, 0x0030, 'DS', str('0.1\\0.1'));
  el(0x0028, 0x0100, 'US', u16(bits));
  el(0x0028, 0x0101, 'US', u16(bits === 16 ? 12 : 8));
  el(0x0028, 0x0103, 'US', u16(0));
  for (const [g, e, vr, v] of extra) el(g, e, vr, v);
  const n = rows * cols;
  const px = pixels || (bits === 16 ? new Uint8Array(new Uint16Array(Array.from({ length: n }, (_, i) => i * 100)).buffer) : new Uint8Array(Array.from({ length: n }, (_, i) => i * 10)));
  el(0x7fe0, 0x0010, bits === 16 ? 'OW' : 'OB', px);
  const total = parts.reduce((s, p) => s + p.length, 0); const out = new Uint8Array(total); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out.buffer;
}

test('reads an explicit-VR 16-bit X-ray: size, spacing and safe metadata only', () => {
  const buf = makeDicom();
  expect(isDicom(buf)).toBe(true);
  const d = parseDicom(buf);
  expect(d.info.Rows).toBe(4);
  expect(d.info.Columns).toBe(3);
  expect(d.pixel.native).toBeInstanceOf(Uint16Array);
  expect(d.pixel.native[11]).toBe(1100);
  expect(pixelSpacing(d.info)).toBeCloseTo(0.1);
  expect(d.meta.Modality).toBe('DX');
  expect(d.meta.StudyDate).toBe('20260515');
  expect(JSON.stringify(d.meta)).not.toMatch(/Jane|Doe/);
});

test('reads implicit-VR files too', () => {
  const d = parseDicom(makeDicom({ implicit: true, ts: '1.2.840.10008.1.2' }));
  expect(d.info.Rows).toBe(4);
  expect(d.pixel.native[5]).toBe(500);
});

test('windows to 8-bit grey: the darkest pixel is black, the brightest white; MONOCHROME1 is inverted', () => {
  const d = parseDicom(makeDicom());
  const w = defaultWindow(d);
  expect(w.width).toBe(1100);
  const rgba = toRgba(d, w);
  expect(rgba[0]).toBe(0);
  expect(rgba[11 * 4]).toBe(255);
  expect(rgba[3]).toBe(255);
  const inv = toRgba(parseDicom(makeDicom({ photometric: 'MONOCHROME1' })));
  expect(inv[0]).toBe(255);
});

test('8-bit images use their own values', () => {
  const d = parseDicom(makeDicom({ bits: 8 }));
  expect(d.pixel.native).toBeInstanceOf(Uint8Array);
  expect(d.pixel.native[3]).toBe(30);
});

test('JPEG 2000 and other compressions are refused with advice to export a JPEG or PNG', () => {
  expect(() => parseDicom(makeDicom({ ts: '1.2.840.10008.1.2.4.90' }))).toThrow(DicomError);
  expect(() => parseDicom(makeDicom({ ts: '1.2.840.10008.1.2.4.90' }))).toThrow(/JPEG 2000.*Export it as JPEG or PNG/);
});

test('a cut-short file is refused', () => {
  const buf = makeDicom();
  expect(() => parseDicom(buf.slice(0, buf.byteLength - 10))).toThrow(DicomError);
});
