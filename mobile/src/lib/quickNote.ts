/**
 * Quick clinical notes from the phone: a short free-text note, or a SOAP note (Subjective,
 * Objective, Assessment, Plan). Saved to the patient's record as a medical record of type
 * 'clinical_note', signed by whoever is signed in, so it shows in the web chart and the
 * timeline here. Dictation is the keyboard's own microphone.
 */

export type NoteMode = 'free' | 'soap';
export interface SoapParts { s: string; o: string; a: string; p: string }

export const SOAP_LABELS: Record<keyof SoapParts, string> = {
  s: 'Subjective', o: 'Objective', a: 'Assessment', p: 'Plan',
};

export const NOTE_MAX = 8000;

export type ComposedNote = { ok: true; title: string; description: string } | { ok: false; error: string };

const clean = (v: string | null | undefined) => String(v ?? '').replace(/\r\n/g, '\n').trim();

/** The record the server stores: a title and the body text. */
export const composeNote = (mode: NoteMode, input: { text?: string; soap?: Partial<SoapParts>; title?: string }): ComposedNote => {
  let body = '';
  if (mode === 'soap') {
    const soap = input.soap ?? {};
    body = (Object.keys(SOAP_LABELS) as (keyof SoapParts)[])
      .map((k) => [SOAP_LABELS[k], clean(soap[k])] as const)
      .filter(([, v]) => v)
      .map(([label, v]) => `${label}:\n${v}`)
      .join('\n\n');
  } else {
    body = clean(input.text);
  }
  if (!body) return { ok: false, error: mode === 'soap' ? 'Fill in at least one SOAP section.' : 'Write the note first.' };
  if (body.length > NOTE_MAX) return { ok: false, error: `The note is too long (${body.length} of ${NOTE_MAX} characters).` };
  const firstLine = clean(input.title) || (mode === 'soap' ? 'SOAP note' : (body.split('\n')[0] ?? '').slice(0, 60));
  return { ok: true, title: firstLine.length > 80 ? `${firstLine.slice(0, 77)}…` : firstLine, description: body };
};

/** Whether a note has unsaved text worth asking about before closing. */
export const hasDraft = (mode: NoteMode, input: { text?: string; soap?: Partial<SoapParts> }): boolean =>
  mode === 'soap' ? Object.values(input.soap ?? {}).some((v) => clean(v)) : Boolean(clean(input.text));
