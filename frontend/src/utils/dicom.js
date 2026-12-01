/**
 * A small DICOM reader for the imaging upload: enough to turn a single-image DICOM file (an X-ray,
 * an intra-oral sensor image, one CT/MRI/CBCT slice) into a viewing copy in the browser.
 *
 * Supported: uncompressed pixel data (implicit or explicit VR little endian), 8 or 16 bits,
 * MONOCHROME1/2 and RGB; and baseline JPEG (8-bit) pixel data, passed through as the JPEG itself.
 * Anything else (JPEG 2000, JPEG-LS, lossless JPEG, RLE, big endian, deflate, multi-frame) is
 * reported so the user can export a JPEG or PNG from the imaging software instead.
 *
 * Patient identifiers in the file (name, ID, birth date) are never read out or uploaded: only the
 * fields in KEEP are returned as metadata.
 */

const TS = {
  IMPLICIT_LE: '1.2.840.10008.1.2',
  EXPLICIT_LE: '1.2.840.10008.1.2.1',
  EXPLICIT_BE: '1.2.840.10008.1.2.2',
  DEFLATE: '1.2.840.10008.1.2.1.99',
  JPEG_BASELINE: '1.2.840.10008.1.2.4.50',
};
const TS_NAMES = {
  '1.2.840.10008.1.2.4.51': 'JPEG extended (12-bit)', '1.2.840.10008.1.2.4.57': 'lossless JPEG', '1.2.840.10008.1.2.4.70': 'lossless JPEG',
  '1.2.840.10008.1.2.4.80': 'JPEG-LS', '1.2.840.10008.1.2.4.81': 'JPEG-LS', '1.2.840.10008.1.2.4.90': 'JPEG 2000', '1.2.840.10008.1.2.4.91': 'JPEG 2000',
  '1.2.840.10008.1.2.5': 'RLE', [TS.EXPLICIT_BE]: 'big-endian', [TS.DEFLATE]: 'deflated',
};
const LONG_VR = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV']);

// Tags we read: [group, element] → name and VR (VR is needed for implicit-VR files).
const TAGS = {
  '00020010': ['TransferSyntaxUID', 'UI'],
  '00080020': ['StudyDate', 'DA'], '00080060': ['Modality', 'CS'], '00080070': ['Manufacturer', 'LO'],
  '00081030': ['StudyDescription', 'LO'], '0008103E': ['SeriesDescription', 'LO'], '00081090': ['ManufacturerModelName', 'LO'],
  '00180015': ['BodyPartExamined', 'CS'], '00181164': ['ImagerPixelSpacing', 'DS'], '00185101': ['ViewPosition', 'CS'],
  '00280002': ['SamplesPerPixel', 'US'], '00280004': ['PhotometricInterpretation', 'CS'], '00280006': ['PlanarConfiguration', 'US'],
  '00280008': ['NumberOfFrames', 'IS'], '00280010': ['Rows', 'US'], '00280011': ['Columns', 'US'], '00280030': ['PixelSpacing', 'DS'],
  '00280100': ['BitsAllocated', 'US'], '00280101': ['BitsStored', 'US'], '00280103': ['PixelRepresentation', 'US'],
  '00281050': ['WindowCenter', 'DS'], '00281051': ['WindowWidth', 'DS'], '00281052': ['RescaleIntercept', 'DS'], '00281053': ['RescaleSlope', 'DS'],
  '7FE00010': ['PixelData', 'OW'],
};
export const KEEP = ['Modality', 'StudyDate', 'BodyPartExamined', 'ViewPosition', 'Manufacturer', 'ManufacturerModelName', 'Rows', 'Columns',
  'PixelSpacing', 'ImagerPixelSpacing', 'WindowCenter', 'WindowWidth', 'PhotometricInterpretation', 'BitsStored', 'TransferSyntaxUID', 'SeriesDescription', 'StudyDescription'];

export class DicomError extends Error {}

const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');

/** True when the bytes look like a DICOM file (preamble + "DICM"). */
export function isDicom(buf) {
  const b = new Uint8Array(buf);
  return b.length > 132 && b[128] === 0x44 && b[129] === 0x49 && b[130] === 0x43 && b[131] === 0x4d;
}

/** Parses the file. Returns { meta, pixel: { native: TypedArray } | { jpeg: Uint8Array } }. */
export function parseDicom(arrayBuffer) {
  const dv = new DataView(arrayBuffer);
  const bytes = new Uint8Array(arrayBuffer);
  const out = {};
  let pos = isDicom(arrayBuffer) ? 132 : 0;
  let explicit = true;
  const text = (o, l) => { let s = ''; for (let i = 0; i < l; i++) { const c = bytes[o + i]; if (c) s += String.fromCharCode(c); } return s.trim(); };

  const readValue = (name, vr, o, len) => {
    if (vr === 'US') return dv.getUint16(o, true);
    if (vr === 'UL') return dv.getUint32(o, true);
    const s = text(o, len);
    if (vr === 'DS' || vr === 'IS') return s.split('\\').map(Number).filter((x) => Number.isFinite(x));
    return s;
  };

  // Skip an undefined-length value (a sequence or encapsulated data) up to its delimiter.
  const skipUndefined = (start) => {
    let p = start;
    while (p + 8 <= bytes.length) {
      const g = dv.getUint16(p, true); const e = dv.getUint16(p + 2, true);
      if (g === 0xfffe && e === 0xe0dd) return p + 8; // sequence delimiter
      if (g === 0xfffe && (e === 0xe000 || e === 0xe00d)) {
        const l = dv.getUint32(p + 4, true);
        p += 8;
        if (e === 0xe000 && l === 0xffffffff) p = skipItem(p);
        else if (e === 0xe000) p += l;
        continue;
      }
      throw new DicomError('This DICOM file could not be read (a sequence is malformed).');
    }
    return p;
  };
  // An undefined-length item: elements until the item delimiter.
  const skipItem = (start) => {
    let p = start;
    while (p + 8 <= bytes.length) {
      const g = dv.getUint16(p, true); const e = dv.getUint16(p + 2, true);
      if (g === 0xfffe && e === 0xe00d) return p + 8;
      p = element(p, true).next;
    }
    return p;
  };

  function element(p, nested = false) {
    const group = dv.getUint16(p, true); const elem = dv.getUint16(p + 2, true);
    const key = hex4(group) + hex4(elem);
    let vr; let len; let valueAt;
    const isExplicit = group === 0x0002 ? true : explicit;
    if (isExplicit) {
      vr = String.fromCharCode(bytes[p + 4], bytes[p + 5]);
      if (!/^[A-Z]{2}$/.test(vr)) { vr = (TAGS[key] || [])[1] || 'UN'; len = dv.getUint32(p + 4, true); valueAt = p + 8; }
      else if (LONG_VR.has(vr)) { len = dv.getUint32(p + 8, true); valueAt = p + 12; } else { len = dv.getUint16(p + 6, true); valueAt = p + 8; }
    } else {
      vr = (TAGS[key] || [])[1] || 'UN';
      len = dv.getUint32(p + 4, true); valueAt = p + 8;
    }
    if (key === '7FE00010' && !nested) return { key, vr, len, valueAt, next: len === 0xffffffff ? bytes.length : valueAt + len };
    if (len === 0xffffffff) return { key, vr, len, valueAt, next: skipUndefined(valueAt) };
    if (valueAt + len > bytes.length) throw new DicomError('This DICOM file is cut short.');
    if (!nested && TAGS[key] && key !== '7FE00010') out[TAGS[key][0]] = readValue(TAGS[key][0], vr, valueAt, len);
    return { key, vr, len, valueAt, next: valueAt + len };
  }

  let pixelEl = null;
  let sawMeta = false;
  while (pos + 8 <= bytes.length) {
    const group = dv.getUint16(pos, true);
    if (group !== 0x0002 && sawMeta && explicit === true && out.TransferSyntaxUID === TS.IMPLICIT_LE) explicit = false;
    if (group !== 0x0002 && !sawMeta && pos === 0) explicit = false; // no preamble: assume implicit VR
    if (group === 0x0002) sawMeta = true;
    if (group !== 0x0002 && sawMeta && out.TransferSyntaxUID && out.TransferSyntaxUID !== TS.IMPLICIT_LE) {
      if (![TS.EXPLICIT_LE, TS.JPEG_BASELINE].includes(out.TransferSyntaxUID)) {
        throw new DicomError(`This DICOM image is ${TS_NAMES[out.TransferSyntaxUID] || `compressed (${out.TransferSyntaxUID})`}, which the browser cannot open. Export it as JPEG or PNG from your imaging software and upload that.`);
      }
    }
    const el = element(pos);
    if (el.key === '7FE00010') { pixelEl = el; break; }
    pos = el.next;
  }
  if (!pixelEl) throw new DicomError('This DICOM file has no image in it.');
  if ((out.NumberOfFrames && out.NumberOfFrames[0] > 1)) throw new DicomError('This DICOM file holds several frames (a series or a cine loop). Export the one image you want as JPEG or PNG.');
  const rows = out.Rows; const cols = out.Columns;
  if (!rows || !cols) throw new DicomError('This DICOM file does not say how big the image is.');

  let pixel;
  if (out.TransferSyntaxUID === TS.JPEG_BASELINE || pixelEl.len === 0xffffffff) {
    // Encapsulated: an offset table item, then the fragments of the one frame.
    let p = pixelEl.valueAt; const frags = []; let first = true;
    while (p + 8 <= bytes.length) {
      const g = dv.getUint16(p, true); const e = dv.getUint16(p + 2, true); const l = dv.getUint32(p + 4, true);
      if (g === 0xfffe && e === 0xe0dd) break;
      if (!(g === 0xfffe && e === 0xe000)) throw new DicomError('The compressed image in this DICOM file is malformed.');
      if (!first) frags.push(bytes.subarray(p + 8, p + 8 + l));
      first = false; p += 8 + l;
    }
    if (out.TransferSyntaxUID !== TS.JPEG_BASELINE) throw new DicomError('This DICOM image is compressed in a way the browser cannot open. Export it as JPEG or PNG.');
    const total = frags.reduce((s, f) => s + f.length, 0); const jpeg = new Uint8Array(total); let o = 0;
    for (const f of frags) { jpeg.set(f, o); o += f.length; }
    pixel = { jpeg };
  } else {
    const spp = out.SamplesPerPixel || 1; const bits = out.BitsAllocated || 16;
    const n = rows * cols * spp;
    const need = n * (bits / 8);
    if (pixelEl.valueAt + need > bytes.length) throw new DicomError('The image data in this DICOM file is cut short.');
    const slice = arrayBuffer.slice(pixelEl.valueAt, pixelEl.valueAt + need);
    if (bits === 8) pixel = { native: new Uint8Array(slice) };
    else if (bits === 16) pixel = { native: out.PixelRepresentation === 1 ? new Int16Array(slice) : new Uint16Array(slice) };
    else throw new DicomError(`${bits}-bit DICOM images are not supported. Export the image as PNG.`);
  }
  const meta = {};
  for (const k of KEEP) if (out[k] !== undefined && out[k] !== '') meta[k] = out[k];
  return { meta, pixel, info: out };
}

/** Pixel spacing in mm (row direction), from PixelSpacing or ImagerPixelSpacing, or null. */
export function pixelSpacing(info) {
  const ps = (info.PixelSpacing && info.PixelSpacing[0]) || (info.ImagerPixelSpacing && info.ImagerPixelSpacing[0]);
  return ps > 0 && ps < 10 ? ps : null;
}

/** Default window (centre/width) for a native image: the file's own, or the data's range. */
export function defaultWindow(parsed) {
  const { info, pixel } = parsed;
  if (info.WindowCenter && info.WindowWidth && info.WindowWidth[0] > 0) return { center: info.WindowCenter[0], width: info.WindowWidth[0] };
  const slope = (info.RescaleSlope && info.RescaleSlope[0]) || 1; const icpt = (info.RescaleIntercept && info.RescaleIntercept[0]) || 0;
  let min = Infinity; let max = -Infinity; const d = pixel.native;
  for (let i = 0; i < d.length; i += 1) { const v = d[i] * slope + icpt; if (v < min) min = v; if (v > max) max = v; }
  return { center: (min + max) / 2, width: Math.max(1, max - min) };
}

/** Renders a native image into RGBA pixels (Uint8ClampedArray, rows × cols × 4) with a window. */
export function toRgba(parsed, win = defaultWindow(parsed)) {
  const { info, pixel } = parsed;
  const rows = info.Rows; const cols = info.Columns; const spp = info.SamplesPerPixel || 1;
  const out = new Uint8ClampedArray(rows * cols * 4); const d = pixel.native;
  if (spp === 3) {
    const planar = info.PlanarConfiguration === 1; const n = rows * cols;
    for (let i = 0; i < n; i += 1) {
      out[i * 4] = planar ? d[i] : d[i * 3]; out[i * 4 + 1] = planar ? d[n + i] : d[i * 3 + 1]; out[i * 4 + 2] = planar ? d[2 * n + i] : d[i * 3 + 2]; out[i * 4 + 3] = 255;
    }
    return out;
  }
  const slope = (info.RescaleSlope && info.RescaleSlope[0]) || 1; const icpt = (info.RescaleIntercept && info.RescaleIntercept[0]) || 0;
  const lo = win.center - win.width / 2; const span = win.width;
  const invert = info.PhotometricInterpretation === 'MONOCHROME1';
  for (let i = 0; i < rows * cols; i += 1) {
    let g = ((d[i] * slope + icpt - lo) / span) * 255;
    g = g < 0 ? 0 : g > 255 ? 255 : g;
    if (invert) g = 255 - g;
    out[i * 4] = g; out[i * 4 + 1] = g; out[i * 4 + 2] = g; out[i * 4 + 3] = 255;
  }
  return out;
}
