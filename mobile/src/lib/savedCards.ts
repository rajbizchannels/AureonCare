/**
 * Saved cards: what the app shows about a card the patient keeps with their practice.
 * The card itself lives at Stripe on the practice's account; the server only ever
 * returns brand, last four digits and expiry.
 */
export interface SavedCard {
  id: string;
  brand: string;
  last4: string;
  expMonth?: number | null;
  expYear?: number | null;
}

const BRANDS: Record<string, string> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'American Express',
  discover: 'Discover',
  diners: 'Diners Club',
  jcb: 'JCB',
  unionpay: 'UnionPay',
  cartes_bancaires: 'Cartes Bancaires',
  eftpos_au: 'eftpos',
  interac: 'Interac',
};

export function brandName(brand: string | null | undefined): string {
  const b = String(brand ?? '').toLowerCase();
  return BRANDS[b] ?? (b ? b.charAt(0).toUpperCase() + b.slice(1) : 'Card');
}

/** "Visa •••• 4242". */
export function cardLabel(card: SavedCard): string {
  return card.last4 ? `${brandName(card.brand)} •••• ${card.last4}` : brandName(card.brand);
}

/** "Expires 12/30". */
export function expiryLabel(card: SavedCard): string {
  if (!card.expMonth || !card.expYear) return '';
  return `Expires ${String(card.expMonth).padStart(2, '0')}/${String(card.expYear).slice(-2)}`;
}

/** A card is good through the last day of its expiry month. */
export function isExpired(card: SavedCard, now: Date = new Date()): boolean {
  if (!card.expMonth || !card.expYear) return false;
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  return card.expYear < y || (card.expYear === y && card.expMonth < m);
}

/** The cards a payment can use, in the order the server gave them. */
export function usableCards(cards: SavedCard[] | null | undefined, now: Date = new Date()): SavedCard[] {
  return (cards ?? []).filter((c) => !isExpired(c, now));
}

/**
 * The words the patient agrees to when turning autopay on. Kept identical to the server's
 * (services/autopay.js), which stores its own copy with the time of consent.
 */
export function autopayConsent(practiceName: string | null | undefined, card: SavedCard): string {
  const label = card.last4 ? `my card ending ${card.last4}` : 'my saved card';
  return `I authorise ${practiceName || 'my practice'} to charge ${label} for invoices they send me, on or after each invoice's due date, until I turn automatic payment off.`;
}
