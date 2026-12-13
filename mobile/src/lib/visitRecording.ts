/**
 * Visit recording on the phone: the pieces that are pure logic, kept apart from the recorder so
 * they can be tested. The recorder (src/components/VisitRecorder.tsx) records a few minutes at a
 * time; each part is uploaded to the practice's speech-to-text account and then deleted from the
 * phone. Nothing is recorded until the clinician confirms the patient agreed.
 */

/** Each part is a separate file this long, so an upload stays under the server's 4 MB limit. */
export const SEGMENT_SECONDS = 180;
export const MAX_SEGMENT_BYTES = 4 * 1024 * 1024;

export type ConsentMethod = 'verbal' | 'written' | 'portal';
export type ConsentGivenBy = 'patient' | 'guardian' | 'representative';

export interface Utterance { speaker: number | null; text: string }
export interface SegmentResult { utterances?: Utterance[]; text?: string }

/** The content type the server expects for a recorded file, from its name. */
export function audioType(uri: string): string {
  const ext = ((uri.split('?')[0] || '').split('.').pop() || '').toLowerCase();
  if (ext === 'm4a' || ext === 'mp4' || ext === 'aac') return 'audio/mp4';
  if (ext === 'webm') return 'audio/webm';
  if (ext === '3gp') return 'audio/3gpp';
  if (ext === 'wav') return 'audio/wav';
  if (ext === 'ogg') return 'audio/ogg';
  return 'audio/mp4';
}

/**
 * Parts (in order, gaps allowed while they upload) → "Clinician: …" lines. Speaker 0 is taken
 * to be the clinician, 1 the patient; `swap` turns that round. Without speaker labels the text
 * is joined as is.
 */
export function formatTranscript(segments: (SegmentResult | null | undefined)[], swap = false): string {
  const names = swap ? ['Patient', 'Clinician'] : ['Clinician', 'Patient'];
  const lines: { who: string | null; text: string }[] = [];
  for (const seg of segments) {
    if (!seg) continue;
    const us = seg.utterances && seg.utterances.length ? seg.utterances : seg.text ? [{ speaker: null, text: seg.text }] : [];
    for (const u of us) {
      const text = String(u.text || '').trim();
      if (!text) continue;
      const who = u.speaker === null || u.speaker === undefined ? null : (names[u.speaker] ?? `Speaker ${u.speaker + 1}`);
      const last = lines[lines.length - 1];
      if (last && last.who === who) last.text += ` ${text}`;
      else lines.push({ who, text });
    }
  }
  return lines.map((l) => (l.who ? `${l.who}: ${l.text}` : l.text)).join('\n');
}

/** What the AI scribe drafts from: the transcript, plus anything the clinician typed. */
export function scribeInput(transcript: string, notes: string): string {
  return [
    transcript.trim() && `Visit transcript (clinician and patient):\n${transcript.trim()}`,
    notes.trim() && `Clinician's notes:\n${notes.trim()}`,
  ].filter(Boolean).join('\n\n');
}

/** mm:ss for the running clock. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The SOAP text out of an AI draft (markdown with headings), as plain text for the note box. */
export function draftToPlain(md: string): string {
  return String(md || '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/^[ \t]*[-*][ \t]+/gm, '- ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
