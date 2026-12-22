import { useEffect, useState } from 'react';
import { cj } from '../components/clinical/clinicalApi';

// Which files an upload area accepts, so file pickers only offer those.
//
// The practice chooses the types for messages and patient documents under Settings →
// Security → File security; the server sends the current lists from /file-security/accept.
// Until they arrive (or if the request fails) the defaults below apply. The server checks
// every upload regardless: this only stops people choosing a file that would be refused.

const EXT = {
  pdf: ['pdf'],
  jpeg: ['jpg', 'jpeg', 'jpe', 'jfif'],
  png: ['png'],
  heic: ['heic', 'heif'],
  tiff: ['tif', 'tiff'],
  docx: ['docx'],
  xlsx: ['xlsx'],
  doc: ['doc'],
  xls: ['xls'],
  txt: ['txt', 'text', 'log', 'md', 'edi', 'x12', '835', '837'],
  csv: ['csv', 'tsv'],
  dicom: ['dcm', 'dicom'],
};

const DEFAULT_TYPES = {
  messages: ['pdf', 'jpeg', 'png', 'heic', 'tiff', 'docx', 'xlsx', 'doc', 'xls', 'txt', 'csv'],
  medical_records: ['pdf', 'jpeg', 'png', 'heic', 'tiff', 'docx', 'xlsx', 'doc', 'xls', 'txt', 'dicom'],
  images: ['jpeg', 'png'],
  data_import: ['csv', 'txt'],
};

export function listsFor(types) {
  const extensions = [...new Set(types.flatMap((t) => EXT[t] || []))];
  return { types, extensions, accept: extensions.map((e) => `.${e}`).join(',') };
}

export const DEFAULTS = Object.fromEntries(Object.entries(DEFAULT_TYPES).map(([a, t]) => [a, listsFor(t)]));

const extOf = (name) => {
  const m = /\.([A-Za-z0-9_-]{1,20})$/.exec(String(name || '').trim());
  return m ? m[1].toLowerCase() : '';
};

/** Why this file can't be chosen for the area, or null. */
export function refusalFor(file, lists) {
  const ext = extOf(file && file.name);
  if (!ext) return `"${file.name}" has no file extension. Accepted: ${lists.extensions.join(', ')}.`;
  if (!lists.extensions.includes(ext)) return `.${ext} files are not accepted. Accepted: ${lists.extensions.join(', ')}.`;
  return null;
}

let pending = null;
let loaded = null;

export function _reset() { pending = null; loaded = null; }

export default function useAcceptedTypes(area) {
  const [areas, setAreas] = useState(loaded);
  useEffect(() => {
    if (loaded) return undefined;
    let alive = true;
    if (!pending) {
      pending = cj('/file-security/accept')
        .then((r) => {
          const out = {};
          for (const [k, v] of Object.entries((r && r.areas) || {})) {
            if (v && Array.isArray(v.extensions)) out[k] = { types: v.types || [], extensions: v.extensions, accept: v.extensions.map((e) => `.${e}`).join(',') };
          }
          loaded = out;
          return out;
        })
        .catch(() => { pending = null; return null; });
    }
    pending.then((v) => { if (alive && v) setAreas(v); });
    return () => { alive = false; };
  }, []);
  return (areas && areas[area]) || DEFAULTS[area] || DEFAULTS.messages;
}
