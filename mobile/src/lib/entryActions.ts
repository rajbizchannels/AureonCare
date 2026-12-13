/**
 * What staff can do to one chart entry from the phone or tablet: mark it as
 * 42 CFR Part 2 (substance use disorder) and, for a prescription in Europe,
 * send it to the national e-prescription service.
 *
 * Pure helpers, so they can be tested without React Native.
 */

/** The Part 2 tables the server accepts at PUT /api/part2/entries/:table/:id. */
export type Part2Table = 'medical_records' | 'diagnosis' | 'prescriptions' | 'lab_orders' | 'claims';

export type EntryKind = 'visit' | 'diagnosis' | 'medication' | 'lab' | 'document';

/** Chart kind → Part 2 table. Visits are not marked individually (their notes are records). */
export const tableFor = (kind: EntryKind): Part2Table | null =>
  kind === 'diagnosis' ? 'diagnosis'
    : kind === 'medication' ? 'prescriptions'
      : kind === 'lab' ? 'lab_orders'
        : kind === 'document' ? 'medical_records'
          : null;

/** Timeline ids carry a prefix (`rx-12`); the server wants the bare id. */
export const rawId = (entryId: string): string => entryId.replace(/^(visit|dx|rx|lab|doc)-/, '');

/** Same roles as the server's CLINICIANS list in routes/part2.js. */
const PART2_MARKERS = new Set(['doctor', 'nurse', 'admin', 'therapist', 'psychologist', 'counsellor']);
export const canMarkPart2 = (role: string | undefined | null): boolean => !!role && PART2_MARKERS.has(role);

/** The server's answer to GET /api/part2/patients/:id/entries, flattened to "table:id" → protected. */
export type Part2EntryRows = Partial<Record<Part2Table, { id: string; part2_protected: boolean }[]>>;
export const protectedSet = (rows: Part2EntryRows | null | undefined): Set<string> => {
  const out = new Set<string>();
  if (!rows) return out;
  for (const [table, list] of Object.entries(rows)) {
    for (const r of list ?? []) if (r.part2_protected) out.add(`${table}:${String(r.id)}`);
  }
  return out;
};
export const entryKey = (table: Part2Table, id: string | number): string => `${table}:${String(id)}`;

/** GET /api/eu-erx/status */
export interface EuErxStatus {
  available: boolean;
  country?: string;
  connector?: string;
  network?: string;
  enabled?: boolean;
  environment?: 'sandbox' | 'production' | null;
  simulated?: boolean;
}

/** Body for POST /api/eu-erx/prescriptions/:id/send — the details the service may ask for. */
export interface EuErxSendBody {
  patientNationalId?: string;
  prescriberId?: string;
  productCode?: string;
}

export interface EuErxSent {
  network: string;
  country: string;
  reference: string;
  accessCode?: string | null;
  optionCode?: string | null;
  patientCode?: string | null;
  simulated: boolean;
}

export const canSendEuErx = (s: EuErxStatus | null | undefined): boolean => !!s && s.available && !!s.enabled;

/**
 * A 422 from /send names the one detail that is missing or wrong. Turn it into
 * the field to ask for, so the sheet can prompt and resend — the same flow as the web.
 */
export interface ErxPrompt { field: keyof EuErxSendBody; label: string; example?: string; message: string; invalid: boolean }
const FIELD: Record<string, keyof EuErxSendBody> = {
  patient_id: 'patientNationalId',
  prescriber_id: 'prescriberId',
  product_code: 'productCode',
};
export const erxPrompt = (body: Record<string, unknown> | null | undefined): ErxPrompt | null => {
  const code = typeof body?.code === 'string' ? body.code : '';
  const m = /^(patient_id|prescriber_id|product_code)_(missing|invalid)$/.exec(code);
  if (!m) return null;
  return {
    field: FIELD[m[1] as string] as keyof EuErxSendBody,
    label: typeof body?.label === 'string' ? body.label : 'Required detail',
    example: typeof body?.example === 'string' && body.example ? body.example : undefined,
    message: typeof body?.error === 'string' ? body.error : 'One more detail is needed.',
    invalid: m[2] === 'invalid',
  };
};

/**
 * The product code belongs to one prescription; the patient and prescriber
 * numbers are saved by the server on first use. So after a send, keep nothing.
 */
export const cleanBody = (body: EuErxSendBody): EuErxSendBody => {
  const out: EuErxSendBody = {};
  for (const k of ['patientNationalId', 'prescriberId', 'productCode'] as const) {
    const v = (body[k] ?? '').trim();
    if (v) out[k] = v;
  }
  return out;
};
