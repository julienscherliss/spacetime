import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonical, compareSnapshots, compareTable } from './data-compare.mjs';
import { assertTarget } from './data-snapshot.mjs';

/* Synthetic snapshots only. A matching row count must never hide a replaced or overwritten row. */

const snap = (label, tables, storage = {}) => ({ label, capturedAt: '2026-12-16T00:00:00Z', tables, storage });
const task = (id, over = {}) => ({ id, user_id: 'b', title: `Task ${id}`, note: 'long note', duration: 0, updated_at: '2026-12-01', ...over });

test('identical snapshots have no differences, whatever the key order', () => {
  const a = snap('a', { tasks: [task('1'), task('2')] });
  const b = snap('b', { tasks: [{ ...task('2') }, Object.fromEntries(Object.entries(task('1')).reverse())] });
  assert.deepEqual(compareSnapshots(a, b).unexplained, []);
});

test('a replaced row with the same count is caught', () => {
  const r = compareTable('tasks', [task('1'), task('2')], [task('1'), task('3')]);
  assert.deepEqual([r.added, r.removed], [['3'], ['2']]);
});

test('an overwritten note is caught by field, without its value', () => {
  const report = compareSnapshots(snap('a', { tasks: [task('1')] }), snap('b', { tasks: [task('1', { note: 'gone' })] }));
  assert.equal(report.unexplained.length, 1);
  assert.match(report.unexplained[0], /tasks: 1 changed unexpectedly \(fields: note\)/);
  assert.doesNotMatch(report.unexplained.join(' '), /gone|long note/);
});

test('updated_at alone is volatile; a zero duration becoming null is not', () => {
  assert.deepEqual(compareSnapshots(snap('a', { tasks: [task('1')] }), snap('b', { tasks: [task('1', { updated_at: '2026-12-16' })] })).unexplained, []);
  assert.equal(compareSnapshots(snap('a', { tasks: [task('1')] }), snap('b', { tasks: [task('1', { duration: null })] })).unexplained.length, 1);
});

test('an owner change and an invoice total change are both reported', () => {
  const inv = (total, user = 'b') => ({ id: 'i1', user_id: user, client_id: 'c', currency: 'USD', status: 'invoiced', total });
  const owner = compareSnapshots(snap('a', { invoices: [inv(2750)] }), snap('b', { invoices: [inv(2750, 'a')] }));
  assert.ok(owner.unexplained.some(u => /changed owner/.test(u)));
  const money = compareSnapshots(snap('a', { invoices: [inv(2750)] }), snap('b', { invoices: [inv('2750.01')] }));
  assert.ok(money.unexplained.some(u => /totals changed/.test(u)));
  // 2750 and "2750.00" are the same amount.
  assert.deepEqual(compareSnapshots(snap('a', { invoices: [inv(2750)] }), snap('b', { invoices: [inv('2750.00')] })).unexplained, []);
});

test('expected changes are accepted; anything beyond them is not', () => {
  const before = snap('a', { tasks: [task('1'), task('2')] });
  const after = snap('b', { tasks: [task('1', { title: 'Renamed' }), task('2', { note: 'x' }), task('9')] });
  const report = compareSnapshots(before, after, { tasks: { added: 1, changed: ['1'] } });
  assert.deepEqual(report.unexplained, ['tasks: 1 changed unexpectedly (fields: note)']);
});

test('storage objects are compared by path, size and etag', () => {
  const before = snap('a', {}, { 'task-attachments': [{ path: 'b/1.png', size: 10, etag: 'x' }] });
  const after = snap('b', {}, { 'task-attachments': [{ path: 'b/1.png', size: 10, etag: 'y' }] });
  assert.ok(compareSnapshots(before, after).unexplained.some(u => /storage:task-attachments: 1 changed/.test(u)));
});

test('snapshots refuse hosted projects unless named explicitly', () => {
  assert.equal(assertTarget('http://127.0.0.1:54321'), 'local');
  assert.throws(() => assertTarget('https://zzoeywmurqiqticikyaf.supabase.co'), /Refusing/);
  assert.equal(assertTarget('https://zzoeywmurqiqticikyaf.supabase.co', 'zzoeywmurqiqticikyaf'), 'project zzoeywmurqiqticikyaf');
  assert.throws(() => assertTarget('https://other.supabase.co', 'zzoeywmurqiqticikyaf'), /Refusing/);
});

test('canonical form sorts keys at every depth', () => {
  assert.equal(canonical({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } }), canonical({ a: { c: [3, { e: 5, f: 4 }], d: 2 }, b: 1 }));
});
