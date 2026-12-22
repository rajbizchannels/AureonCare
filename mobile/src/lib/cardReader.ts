/**
 * Card-present payments on the practice's Stripe Terminal readers. The server
 * talks to the reader; the app only picks one, sends an amount and watches.
 */
export interface CardReader {
  id: string;
  label: string;
  deviceType?: string | null;
  online: boolean;
}

export type ReaderPaymentStatus = 'waiting' | 'paid' | 'failed' | 'cancelled';

/** How often the app asks the server whether the patient has paid. */
export const POLL_MS = 2000;
/** After this long the app stops asking and lets staff check again by hand. */
export const POLL_LIMIT_MS = 3 * 60 * 1000;

/** The reader to preselect: the one used last if still online, else the first online one. */
export function defaultReader(readers: CardReader[] | null | undefined, lastUsed?: string | null): string | null {
  const list = readers ?? [];
  const last = lastUsed ? list.find((r) => r.id === lastUsed && r.online) : undefined;
  if (last) return last.id;
  return list.find((r) => r.online)?.id ?? null;
}

/** The amount typed by staff, checked against what is owed. Empty means the whole balance. */
export function readerAmount(text: string, balanceDue: number): { ok: true; amount: number } | { ok: false; message: string } {
  const t = String(text ?? '').trim().replace(',', '.');
  if (!t) return balanceDue > 0 ? { ok: true, amount: round2(balanceDue) } : { ok: false, message: 'Nothing is owed on this invoice.' };
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return { ok: false, message: 'Enter an amount like 40 or 40.50' };
  const n = Number(t);
  if (!(n > 0)) return { ok: false, message: 'Enter an amount above zero' };
  if (n > balanceDue + 0.004) return { ok: false, message: `That is more than the ${round2(balanceDue).toFixed(2)} still owed` };
  return { ok: true, amount: round2(n) };
}

export function keepPolling(status: ReaderPaymentStatus | null, startedAt: number, now: number): boolean {
  return status === 'waiting' && now - startedAt < POLL_LIMIT_MS;
}

export function readerMessage(status: ReaderPaymentStatus, readerLabel: string, detail?: string | null): string {
  switch (status) {
    case 'waiting':
      return `Waiting for the patient to tap, insert or swipe on ${readerLabel}.`;
    case 'paid':
      return 'Payment taken and recorded on the invoice.';
    case 'failed':
      return detail ? `The payment did not go through: ${detail}` : 'The payment did not go through.';
    case 'cancelled':
      return 'Payment cancelled. Nothing was charged.';
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;
