import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';

const SCRIPT = new URL('../scripts/package.py', import.meta.url).pathname;
let out;
const manifests = {};

before(async () => {
  out = await mkdtemp(join(tmpdir(), 'ostsync-'));
  execFileSync('python3', [SCRIPT, '--unpacked', '--out', out]);
  for (const browser of ['firefox', 'opera', 'edge']) manifests[browser] = JSON.parse(await readFile(join(out, browser, 'manifest.json'), 'utf8'));
});
after(() => rm(out, { recursive: true, force: true }));

test('makes one zip for each store, with the manifest at the top and only what the extension uses', async () => {
  const zips = (await readdir(out)).filter((name) => name.endsWith('.zip')).sort();
  const { version } = manifests.edge;
  assert.deepEqual(zips, ['edge', 'firefox', 'opera'].map((browser) => `ostsync-${browser}-${version}.zip`));
  for (const zip of zips) {
    const names = execFileSync('python3', ['-m', 'zipfile', '-l', join(out, zip)], { encoding: 'utf8' }).split('\n').slice(1).filter(Boolean).map((line) => line.split(/\s/)[0]);
    assert.ok(names.includes('manifest.json') && names.includes('panel.html'));
    assert.deepEqual(names.filter((name) => /(^|\/)\.|node_modules|test|\.map$/.test(name)), []);
  }
});

test('Firefox gets a sidebar, an event page, a fixed ID and what it must tell about data', () => {
  const { firefox } = manifests;
  assert.deepEqual(firefox.background, { scripts: ['background.js'], type: 'module' });
  assert.equal(firefox.sidebar_action.default_panel, 'panel.html');
  assert.equal(firefox.browser_specific_settings.gecko.id, 'ostsync@iiretr0.github.io');
  assert.ok(firefox.browser_specific_settings.gecko.data_collection_permissions.required.includes('websiteContent'));
  assert.ok(!firefox.permissions.includes('sidePanel') && !firefox.side_panel && !firefox.minimum_chrome_version);
});

test('Opera gets no side panel, and Edge is the same as Chrome', async () => {
  const chrome = JSON.parse(await readFile(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
  assert.ok(!manifests.opera.permissions.includes('sidePanel') && !manifests.opera.side_panel);
  assert.deepEqual(manifests.edge, chrome);
  assert.ok(!('update_url' in chrome));
});
