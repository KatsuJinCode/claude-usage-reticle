// Drift tests for the three delivery artifacts.
//
// usage-reticle.user.js is canonical; tools/sync.js copies the two marked
// regions into the extension content script and the bookmarklet. sync.js
// --check proves the copies match, but it cannot catch a regression that lands
// in the canonical source itself -- if someone removes meter support there, all
// three stay in sync and all three break. These tests cover that gap.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');

const ARTIFACTS = [
    'usage-reticle.user.js',
    'extension/content/usage-reticle.content.js',
    'bookmarklet.html'
];

const SELECTOR_NAMES = ['ALL_BAR_SELECTOR', 'BAR_SELECTOR'];

function read(rel) {
    return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
}

/**
 * Read the single-quoted value of `var <name> = '<value>'` without building a
 * regex from a string, so the selector text itself can never need escaping.
 */
function selectorValue(source, name) {
    const marker = 'var ' + name + ' =';
    const start = source.indexOf(marker);
    if (start === -1) return null;
    const rest = source.slice(start + marker.length);
    const open = rest.indexOf("'");
    const close = rest.indexOf("'", open + 1);
    if (open === -1 || close === -1) return null;
    return rest.slice(open + 1, close);
}

function syncRegionNames(source) {
    const names = [];
    const lines = source.split('\n');
    for (const line of lines) {
        const index = line.indexOf('@sync-region');
        if (index === -1) continue;
        const name = line.slice(index + '@sync-region'.length).trim();
        if (name) names.push(name);
    }
    return names;
}

test('tools/sync.js --check reports no drift', () => {
    const result = spawnSync(process.execPath, [path.join(REPO_ROOT, 'tools', 'sync.js'), '--check'], {
        cwd: REPO_ROOT,
        encoding: 'utf8'
    });
    assert.equal(result.status, 0, 'sync.js --check failed:\n' + result.stdout + '\n' + result.stderr);
});

test('every artifact carries the same bar selectors', () => {
    const canonical = read(ARTIFACTS[0]);
    for (const artifact of ARTIFACTS) {
        const source = read(artifact);
        for (const name of SELECTOR_NAMES) {
            const expected = selectorValue(canonical, name);
            assert.ok(expected, 'canonical source declares ' + name);
            assert.equal(
                selectorValue(source, name),
                expected,
                artifact + ' has drifted on ' + name
            );
        }
    }
});

test('Issue #8 regression: every artifact still matches the redesigned meter AND the legacy progressbar', () => {
    for (const artifact of ARTIFACTS) {
        const source = read(artifact);
        assert.ok(source.includes('role="meter"'), artifact + ' no longer matches role="meter"');
        assert.ok(source.includes('role="progressbar"'), artifact + ' no longer matches role="progressbar"');
        assert.ok(source.includes('aria-valuenow'), artifact + ' no longer requires aria-valuenow on the bar');
    }
});

test('every sync region exists in every artifact', () => {
    const names = syncRegionNames(read(ARTIFACTS[0]));
    assert.ok(names.length > 0, 'canonical source declares no sync regions');

    for (const artifact of ARTIFACTS) {
        const source = read(artifact);
        for (const name of names) {
            assert.ok(
                source.includes('@sync-region ' + name),
                artifact + ' is missing sync region ' + name
            );
        }
    }
});
