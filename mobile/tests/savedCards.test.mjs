import test from 'node:test';
import assert from 'node:assert/strict';
import { brandName, cardLabel, expiryLabel, isExpired, usableCards } from '../src/lib/savedCards.ts';

const now = new Date(2026, 11, 9); // 9 Dec 2026

test('brands read as people know them', () => {
  assert.equal(brandName('visa'), 'Visa');
  assert.equal(brandName('amex'), 'American Express');
  assert.equal(brandName('somenewbrand'), 'Somenewbrand');
  assert.equal(brandName(''), 'Card');
});

test('a card shows brand and last four, never more', () => {
  assert.equal(cardLabel({ id: 'pm_1', brand: 'mastercard', last4: '4444' }), 'Mastercard •••• 4444');
  assert.equal(expiryLabel({ id: 'pm_1', brand: 'visa', last4: '1', expMonth: 3, expYear: 2031 }), 'Expires 03/31');
  assert.equal(expiryLabel({ id: 'pm_1', brand: 'visa', last4: '1' }), '');
});

test('a card works through the end of its expiry month', () => {
  assert.equal(isExpired({ id: 'a', brand: 'visa', last4: '1', expMonth: 12, expYear: 2026 }, now), false);
  assert.equal(isExpired({ id: 'b', brand: 'visa', last4: '1', expMonth: 11, expYear: 2026 }, now), true);
  assert.equal(isExpired({ id: 'c', brand: 'visa', last4: '1', expMonth: 1, expYear: 2025 }, now), true);
  assert.equal(isExpired({ id: 'd', brand: 'visa', last4: '1' }, now), false);
});

test('only unexpired cards are offered for a payment, in order', () => {
  const cards = [
    { id: 'old', brand: 'visa', last4: '1', expMonth: 1, expYear: 2024 },
    { id: 'a', brand: 'visa', last4: '2', expMonth: 1, expYear: 2030 },
    { id: 'b', brand: 'amex', last4: '3', expMonth: 12, expYear: 2026 },
  ];
  assert.deepEqual(usableCards(cards, now).map((c) => c.id), ['a', 'b']);
  assert.deepEqual(usableCards(null, now), []);
});

import { autopayConsent } from '../src/lib/savedCards.ts';

test('the autopay consent names the practice and the card, as the server stores it', () => {
  assert.equal(
    autopayConsent('Riverside Practice', { id: 'pm_1', brand: 'visa', last4: '4242' }),
    "I authorise Riverside Practice to charge my card ending 4242 for invoices they send me, on or after each invoice's due date, until I turn automatic payment off."
  );
  assert.match(autopayConsent(null, { id: 'pm_1', brand: 'visa', last4: '' }), /^I authorise my practice to charge my saved card/);
});
