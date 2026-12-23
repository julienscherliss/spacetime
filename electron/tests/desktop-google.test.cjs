const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const callback = 'com.spacetimelabs.spacetime://auth/callback';
const config = require('../electron-builder.config.json');
function setup() {
  const actions = {};
  const opened = [];
  const ready = [];
  const mainFrame = { url: 'capacitor-electron://-/auth' };
  const webContents = { mainFrame, send: name => ready.push(name) };
  const event = { sender: webContents, senderFrame: mainFrame };
  const electron = {
    app: { on(name, fn) { actions[name] = fn; } },
    ipcMain: { handle(name, fn) { actions[name] = fn; } },
    shell: { openExternal: async url => opened.push(url) },
  };
  const exports = {};
  const buildRoot = process.env.SPACETIME_NATIVE_TEST_BUILD || path.join(__dirname, '../build');
  vm.runInNewContext(fs.readFileSync(path.join(buildRoot, 'src/desktopGoogle.js'), 'utf8'), {
    exports, URL, encodeURIComponent, require(name) { assert.equal(name, 'electron'); return electron; },
  });
  let win = null;
  exports.installDesktopGoogle(() => win, 'capacitor-electron', async () => {
    win = { isDestroyed: () => false, webContents };
  });
  return { actions, event, opened, ready, activate: () => { win = { isDestroyed: () => false, webContents }; } };
}

test('Mac registers the callback and retains a cold-start return for the main frame exactly once', async () => {
  assert.ok(config.protocols.some(p => p.schemes.includes(new URL(callback).protocol.slice(0, -1))));
  const { actions, event, ready } = setup();
  const take = actions['spacetime:google:take'];
  actions['open-url']({ preventDefault() {} }, callback + '?code=fixture');
  await new Promise(setImmediate);
  assert.deepEqual(ready, ['spacetime:google:ready']);
  assert.equal(take({ ...event, senderFrame: { url: 'https://example.invalid' } }), undefined);
  assert.equal(take(event), callback + '?code=fixture');
  assert.equal(take(event), undefined);
  actions['open-url']({ preventDefault() {} }, callback + '?error=access_denied');
  assert.equal(take(event), callback + '?error=cancelled');
});

test('Mac opens the Google authorization page in the system browser from the app frame only', async () => {
  const { actions, event, opened, activate } = setup();
  activate();
  const url = new URL('https://zzoeywmurqiqticikyaf.supabase.co/auth/v1/authorize');
  url.search = new URLSearchParams({ provider:'google', redirect_to:callback, code_challenge:'fixture', code_challenge_method:'s256' });
  const open = actions['spacetime:google:open'];
  await open(event, url.href);
  await assert.rejects(open(event, 'https://example.invalid'));
  await assert.rejects(open({ ...event, sender: {} }, url.href));
  assert.deepEqual(opened, [url.href]);
});
