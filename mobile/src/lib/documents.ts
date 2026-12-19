/**
 * Which file to download for a document, and what to call it on the phone.
 *
 * The server sends PDFs (invoice, superbill, statement, meal plan, sick note) and
 * filed attachments from a different route for a portal session than for a
 * staff JWT, so the path depends on who is asking. Pure and unit tested
 * (tests/documents.test.mjs); the download and the viewer are in viewer.ts.
 */

export type DocRef =
  /** One invoice as a plain PDF: what is owed, line by line, to keep or pay. */
  | { kind: 'invoice'; invoiceId: string; invoiceNumber?: string | null }
  /** One invoice's superbill: the per-invoice PDF a patient gives their insurer. */
  | { kind: 'superbill'; invoiceId: string; invoiceNumber?: string | null }
  /** The patient's statement over a period (the server defaults to this year). */
  | { kind: 'statement'; patientId: string; from?: string; to?: string }
  | { kind: 'mealPlan'; planId: string; title?: string | null }
  | { kind: 'sickNote'; noteId: string; reference?: string | null }
  /** A document filed into the chart from a secure message (any file type). */
  | { kind: 'record'; recordId: string; attachmentId: string; name?: string | null }
  /** A file sent in a secure-messaging conversation; staff and patients use the same path. */
  | { kind: 'messageAttachment'; attachmentId: string; name?: string | null };

/** Who is downloading: a portal session must use the patient-portal routes. */
export interface DocActor {
  portal: boolean;
  /** The signed-in patient, required for portal paths. */
  patientId?: string | null;
}

const enc = encodeURIComponent;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The API path (after `/api`) for a document, or throws when the actor cannot reach it. */
export function documentPath(doc: DocRef, actor: DocActor): string {
  if (doc.kind === 'messageAttachment') return `/messages/attachments/${enc(doc.attachmentId)}`;
  const pid = actor.patientId ? enc(actor.patientId) : '';
  if (actor.portal && !pid) throw new Error('A patient is required to download this document.');
  switch (doc.kind) {
    case 'invoice':
      return actor.portal
        ? `/patient-portal/${pid}/invoices/${enc(doc.invoiceId)}/pdf`
        : `/billing/invoices/${enc(doc.invoiceId)}/pdf`;
    case 'superbill':
      return actor.portal
        ? `/patient-portal/${pid}/invoices/${enc(doc.invoiceId)}/superbill`
        : `/billing/invoices/${enc(doc.invoiceId)}/superbill`;
    case 'statement': {
      const q = new URLSearchParams();
      if (doc.from && DAY.test(doc.from)) q.set('from', doc.from);
      if (doc.to && DAY.test(doc.to)) q.set('to', doc.to);
      const suffix = q.toString() ? `?${q}` : '';
      // A patient only ever gets their own statement, whatever id is passed.
      return actor.portal
        ? `/patient-portal/${pid}/statement${suffix}`
        : `/billing/patients/${enc(doc.patientId)}/statement${suffix}`;
    }
    case 'mealPlan':
      return actor.portal
        ? `/patient-portal/${pid}/meal-plans/${enc(doc.planId)}/pdf`
        : `/meal-plans/${enc(doc.planId)}/pdf`;
    case 'sickNote':
      return actor.portal
        ? `/patient-portal/${pid}/sick-notes/${enc(doc.noteId)}/pdf`
        : `/sick-notes/${enc(doc.noteId)}/pdf`;
    case 'record':
      return actor.portal
        ? `/patient-portal/${pid}/medical-records/${enc(doc.recordId)}/attachments/${enc(doc.attachmentId)}`
        : `/medical-records/${enc(doc.recordId)}/attachments/${enc(doc.attachmentId)}`;
  }
}

/**
 * A name that is safe as a file in the cache and readable in a share sheet:
 * letters, digits, dot, dash and underscore only, no leading dots, at most
 * 80 characters, always with an extension.
 */
export function safeFilename(name: string | null | undefined, fallback = 'document', ext = 'pdf'): string {
  const raw = String(name ?? '').trim();
  const dot = raw.lastIndexOf('.');
  const hasExt = dot > 0 && /^[A-Za-z0-9]{1,8}$/.test(raw.slice(dot + 1));
  const stemRaw = hasExt ? raw.slice(0, dot) : raw;
  const extension = (hasExt ? raw.slice(dot + 1) : ext).toLowerCase();
  const stem = stemRaw
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[.\-_]+|[.\-_]+$/g, '')
    .slice(0, 80 - extension.length - 1);
  return `${stem || fallback}.${extension}`;
}

/** The file name a document is saved and shared under. */
export function documentFilename(doc: DocRef): string {
  switch (doc.kind) {
    case 'invoice':
      return safeFilename(`invoice-${doc.invoiceNumber || doc.invoiceId}`);
    case 'superbill':
      return safeFilename(`superbill-${doc.invoiceNumber || doc.invoiceId}`);
    case 'statement':
      return safeFilename(`statement-${doc.to || doc.from || 'this-year'}`);
    case 'mealPlan':
      return safeFilename(doc.title ? `meal-plan-${doc.title}` : 'meal-plan');
    case 'sickNote':
      return safeFilename(`sick-note-${doc.reference || doc.noteId}`);
    case 'record':
      return safeFilename(doc.name, 'document', 'pdf');
    case 'messageAttachment':
      return safeFilename(doc.name, 'attachment', 'pdf');
  }
}

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  gif: 'image/gif',
  webp: 'image/webp',
  txt: 'text/plain',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/**
 * The type to hand the viewer: the server's Content-Type when it sent one,
 * otherwise a guess from the file name, otherwise a generic binary.
 */
export function mimeFor(filename: string, contentType?: string | null): string {
  const header = String(contentType ?? '').split(';')[0]?.trim().toLowerCase();
  if (header && header !== 'application/octet-stream') return header;
  const ext = filename.slice(filename.lastIndexOf('.') + 1).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

/** One key per document and actor, so a View then a Share reuse the same download. */
export function documentKey(doc: DocRef, actor: DocActor): string {
  return `${actor.portal ? 'p' : 's'}:${documentPath(doc, actor)}`;
}

/**
 * A readable reason from a failed download: the API's JSON `error` when the
 * body was one, else a sentence for the status.
 */
export function downloadError(status: number, body?: string | null): string {
  try {
    const parsed = body ? (JSON.parse(body) as { error?: unknown; message?: unknown }) : null;
    const text = parsed && (typeof parsed.error === 'string' ? parsed.error : typeof parsed.message === 'string' ? parsed.message : null);
    if (text) return text;
  } catch {
    // Not JSON; fall through to the status.
  }
  if (status === 401) return 'Your session has ended. Sign in again to download this.';
  if (status === 403) return 'You do not have access to this document.';
  if (status === 404) return 'This document is no longer available.';
  return `The download failed (${status}). Try again.`;
}
