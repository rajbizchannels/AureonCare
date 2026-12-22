import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blockerText, deletionBody, deletionProblem, normaliseSummary, phraseMatches,
} from '../src/lib/accountDeletion.ts';

const ok = normaliseSummary({ canDelete: true, blockers: [], confirmPhrase: 'DELETE MY ACCOUNT', deletes: ['Sign-in'], keeps: ['Chart'] });

test('normaliseSummary fills gaps and never allows deletion with a blocker', () => {
  const s = normaliseSummary({ canDelete: true, blockers: [{ code: 'last_admin', practiceName: 'Demo Practice' }] });
  assert.equal(s.canDelete, false);
  assert.equal(s.confirmPhrase, 'DELETE MY ACCOUNT');
  assert.deepEqual(s.deletes, []);
  assert.equal(normaliseSummary(null).canDelete, false);
});

test('blockerText prefers the server sentence, else explains by code', () => {
  assert.equal(blockerText({ code: 'last_admin', message: 'From the server.' }), 'From the server.');
  assert.match(blockerText({ code: 'last_admin', practiceName: 'Demo Practice' }), /only administrator of Demo Practice/);
  assert.match(blockerText({ code: 'owner_subscription', practiceName: 'Demo Practice' }), /subscription/);
  assert.match(blockerText({ code: 'other' }), /privacy@/);
});

test('the phrase is matched ignoring case and spaces', () => {
  assert.equal(phraseMatches(' delete my account ', 'DELETE MY ACCOUNT'), true);
  assert.equal(phraseMatches('DELETE ACCOUNT', 'DELETE MY ACCOUNT'), false);
});

test('deletionProblem checks phrase, then password, then lets it through', () => {
  assert.equal(deletionProblem({ phrase: 'nope', password: 'x' }, ok).field, 'confirm');
  assert.equal(deletionProblem({ phrase: 'DELETE MY ACCOUNT', password: '' }, ok).field, 'password');
  assert.equal(deletionProblem({ phrase: 'delete my account', password: 'pw' }, ok), null);
  assert.equal(deletionProblem({ phrase: 'DELETE MY ACCOUNT', password: 'pw' }, { ...ok, canDelete: false }).field, null);
});

test('deletionBody sends the server phrase exactly, whatever case was typed', () => {
  assert.deepEqual(deletionBody({ password: 'pw' }, ok), { confirm: 'DELETE MY ACCOUNT', password: 'pw' });
});

test('a Google/Microsoft confirmation needs the phrase but no password, and sends the handoff, not a token', async () => {
  const { providerDeletionBody } = await import('../src/lib/accountDeletion.ts');
  const s = normaliseSummary({ canDelete: true, blockers: [], confirmPhrase: 'DELETE MY ACCOUNT' });
  assert.equal(deletionProblem({ phrase: 'delete my account', password: '' }, s, { viaProvider: true }), null);
  assert.equal(deletionProblem({ phrase: 'nope', password: '' }, s, { viaProvider: true }).field, 'confirm');
  assert.equal(deletionProblem({ phrase: 'DELETE MY ACCOUNT', password: '' }, s).field, 'password');
  const body = providerDeletionBody({ mobileCode: 'c'.repeat(43), codeVerifier: 'v'.repeat(64) }, s);
  assert.deepEqual(Object.keys(body).sort(), ['codeVerifier', 'confirm', 'mobileCode']);
  assert.equal(body.confirm, 'DELETE MY ACCOUNT');
});
