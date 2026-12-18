// Tests for scripts/pack-stores.mjs.
//
// A validator that has never rejected anything proves nothing, so the second
// half of this file feeds it deliberately broken packages and asserts the exact
// check that fires.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const SCRIPT = path.join(REPO_ROOT, 'scripts', 'pack-stores.mjs');
const EXT_DIR = path.join(REPO_ROOT, 'extension');
const DIST_DIR = path.join(REPO_ROOT, 'dist');

function run(args) {
    return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO_ROOT, encoding: 'utf8' });
}

function sha256(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** Copy extension/ into a scratch dir, mutate it, and validate that copy. */
function validateMutated(mutate) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reticle-pack-'));
    try {
        fs.cpSync(EXT_DIR, path.join(dir, 'extension'), { recursive: true });
        mutate(path.join(dir, 'extension'));
        const result = run(['--validate-only', '--ext-dir', path.join(dir, 'extension')]);
        return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

function patchManifest(extDir, fn) {
    const file = path.join(extDir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    fn(manifest);
    fs.writeFileSync(file, JSON.stringify(manifest, null, 2));
}

test('the real package validates for both stores', () => {
    const result = run(['--validate-only']);
    assert.equal(result.status, 0, `validation failed:\n${result.stdout}\n${result.stderr}`);
});

test('packing is deterministic: two runs produce byte-identical zips', () => {
    fs.rmSync(DIST_DIR, { recursive: true, force: true });
    assert.equal(run([]).status, 0);
    const first = fs.readdirSync(DIST_DIR).filter((f) => f.endsWith('.zip')).sort();
    assert.equal(first.length, 2, 'expected one zip per store');
    const digests = first.map((f) => sha256(path.join(DIST_DIR, f)));

    assert.equal(run([]).status, 0);
    const second = fs.readdirSync(DIST_DIR).filter((f) => f.endsWith('.zip')).sort();
    assert.deepEqual(second, first);
    assert.deepEqual(second.map((f) => sha256(path.join(DIST_DIR, f))), digests, 'zips must be reproducible');
});

test('shipped zips contain only packaged files, with the right manifest per store', () => {
    assert.equal(run([]).status, 0);
    const chromeZip = path.join(DIST_DIR, 'claude-usage-reticle-chrome-3.15.0.zip');
    const firefoxZip = path.join(DIST_DIR, 'claude-usage-reticle-firefox-3.15.0.zip');

    const listing = spawnSync('unzip', ['-Z1', chromeZip], { encoding: 'utf8' });
    assert.equal(listing.status, 0, 'unzip could not read the Chrome archive');
    const entries = listing.stdout.trim().split('\n');

    assert.ok(entries.includes('manifest.json'), 'manifest.json must be at the archive root');
    for (const unwanted of ['entitlements.js', 'README.md', 'usage-reticle.content.js.bak']) {
        assert.ok(!entries.includes(unwanted), `${unwanted} must not ship`);
    }
    assert.ok(!entries.some((e) => e.endsWith('.svg')), 'Chrome package ships raster icons only');
    assert.ok(!entries.some((e) => /\.(bak|map|log)$/.test(e)), 'no development files may ship');

    const chromeManifest = JSON.parse(spawnSync('unzip', ['-p', chromeZip, 'manifest.json'], { encoding: 'utf8' }).stdout);
    assert.equal(chromeManifest.background.service_worker, 'background.js');
    assert.ok(!chromeManifest.background.scripts, 'Chrome MV3 package must not declare background.scripts');
    assert.ok(!chromeManifest.browser_specific_settings, 'Firefox-only key must not ship to Chrome');

    const firefoxManifest = JSON.parse(spawnSync('unzip', ['-p', firefoxZip, 'manifest.json'], { encoding: 'utf8' }).stdout);
    assert.deepEqual(firefoxManifest.background.scripts, ['background.js']);
    assert.ok(!firefoxManifest.background.service_worker, 'Firefox does not support background.service_worker');
    assert.equal(
        firefoxManifest.browser_specific_settings.gecko.id,
        'claude-usage-reticle@katsujincode.github.io'
    );
});

test('archives pass an external integrity check', () => {
    assert.equal(run([]).status, 0);
    for (const file of fs.readdirSync(DIST_DIR).filter((f) => f.endsWith('.zip'))) {
        const result = spawnSync('unzip', ['-t', path.join(DIST_DIR, file)], { encoding: 'utf8' });
        assert.equal(result.status, 0, `${file} failed unzip -t:\n${result.stdout}${result.stderr}`);
    }
});

test('validator rejects an icon whose pixels do not match its declared size', () => {
    const { status, output } = validateMutated((ext) => {
        patchManifest(ext, (m) => { m.icons['128'] = 'icons/icon-16.png'; });
    });
    assert.notEqual(status, 0);
    assert.match(output, /icon-dimensions/);
});

test('validator rejects a broad <all_urls> content-script match', () => {
    const { status, output } = validateMutated((ext) => {
        patchManifest(ext, (m) => { m.content_scripts[0].matches.push('<all_urls>'); });
    });
    assert.notEqual(status, 0);
    assert.match(output, /match-all-urls/);
});

test('validator rejects a localhost content-script match', () => {
    const { status, output } = validateMutated((ext) => {
        patchManifest(ext, (m) => { m.content_scripts[0].matches.push('http://localhost:3000/*'); });
    });
    assert.notEqual(status, 0);
    assert.match(output, /match-not-https|match-local/);
});

test('validator rejects a permission outside the approved set', () => {
    const { status, output } = validateMutated((ext) => {
        patchManifest(ext, (m) => { m.permissions.push('tabs'); });
    });
    assert.notEqual(status, 0);
    assert.match(output, /permission-not-allowed/);
});

test('validator rejects host permissions', () => {
    const { status, output } = validateMutated((ext) => {
        patchManifest(ext, (m) => { m.host_permissions = ['https://example.com/*']; });
    });
    assert.notEqual(status, 0);
    assert.match(output, /host-permissions/);
});

test('validator rejects a source manifest that would break Firefox', () => {
    const { status, output } = validateMutated((ext) => {
        patchManifest(ext, (m) => { delete m.background.scripts; });
    });
    assert.notEqual(status, 0);
    assert.match(output, /background-cross-browser/);
});

test('validator rejects a missing AMO gecko id', () => {
    const { status, output } = validateMutated((ext) => {
        patchManifest(ext, (m) => { delete m.browser_specific_settings; });
    });
    assert.notEqual(status, 0);
    assert.match(output, /gecko-missing/);
});

test('validator rejects network calls in shipped code', () => {
    const { status, output } = validateMutated((ext) => {
        const file = path.join(ext, 'background.js');
        fs.appendFileSync(file, '\nfunction leak() { return fetch("https://example.com"); }\n');
    });
    assert.notEqual(status, 0);
    assert.match(output, /remote-code/);
});

test('validator rejects a version that disagrees with the content script', () => {
    const { status, output } = validateMutated((ext) => {
        patchManifest(ext, (m) => { m.version = '9.9.9'; });
    });
    assert.notEqual(status, 0);
    assert.match(output, /version-drift/);
});

test('validator rejects a development file referenced by the manifest', () => {
    const { status, output } = validateMutated((ext) => {
        patchManifest(ext, (m) => { m.background.scripts = ['content/usage-reticle.content.js.bak']; });
    });
    assert.notEqual(status, 0);
    assert.match(output, /dev-file/);
});
