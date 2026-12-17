import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACCOUNT_TABLES, assertOwnRows, assertTarget, tokenOwner } from './data-snapshot.mjs';

const token = sub => ['x', Buffer.from(JSON.stringify({ sub, role: 'authenticated' })).toString('base64url'), 'sig'].join('.');
const me = '11111111-2222-3333-4444-555555555555';

test('account mode knows its owner from the access token', () => {
  assert.equal(tokenOwner(token(me)), me);
  assert.throws(() => tokenOwner('not-a-token'), /not an access token/);
  assert.throws(() => tokenOwner(token('nobody')), /no account id/);
});

test('one row from another account stops the snapshot', () => {
  assertOwnRows('invoices', [{ user_id: me }], me);
  assert.throws(() => assertOwnRows('invoices', [{ user_id: me }, { user_id: 'someone-else' }], me), /another account\. Nothing was written/);
});

test('account mode reads billing tables only, and hosted reads need the exact project', () => {
  assert.deepEqual(ACCOUNT_TABLES.filter(t => /google|subscription|feedback|profiles|audit|recovery|live_activity/.test(t)), []);
  assert.equal(assertTarget('http://127.0.0.1:54321'), 'local');
  assert.throws(() => assertTarget('https://zzoeywmurqiqticikyaf.supabase.co'), /Refusing/);
  assert.equal(assertTarget('https://zzoeywmurqiqticikyaf.supabase.co', 'zzoeywmurqiqticikyaf'), 'project zzoeywmurqiqticikyaf');
});
