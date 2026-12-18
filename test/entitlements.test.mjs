// Tests for the entitlements seam.
//
// The load-bearing property is the last one: the seam must be unable to gate
// anything in the shipped build. Everything here exists so that "all features
// stay free" is a checked claim rather than an intention.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const require = createRequire(import.meta.url);
const entitlements = require(path.join(REPO_ROOT, 'extension', 'entitlements.js'));

test('default build resolves to the free plan with every feature unlocked', () => {
    const snapshot = entitlements.resolve();
    assert.equal(snapshot.source, 'local-default');
    assert.equal(snapshot.plan, 'free');
    for (const feature of Object.keys(entitlements.DEFAULT_FEATURES)) {
        assert.equal(snapshot.features[feature], true, `${feature} must be unlocked by default`);
    }
});

test('unknown features fail open', () => {
    assert.equal(entitlements.isUnlocked('a-feature-that-does-not-exist'), true);
});

test('a throwing resolver cannot break the free experience', () => {
    entitlements.setResolver(() => { throw new Error('entitlement service down'); });
    try {
        assert.equal(entitlements.isUnlocked('reticles'), true);
        assert.equal(entitlements.resolve().plan, 'free');
    } finally {
        entitlements.setResolver(null);
    }
});

test('a resolver can lock a feature, and can be removed again', () => {
    entitlements.setResolver(() => ({ source: 'test', plan: 'pro', features: { reticles: false } }));
    try {
        assert.equal(entitlements.isUnlocked('reticles'), false);
        assert.equal(entitlements.isUnlocked('providers'), true, 'unlisted features stay unlocked');
    } finally {
        entitlements.setResolver(null);
    }
    assert.equal(entitlements.isUnlocked('reticles'), true);
});

test('the seam makes no network calls', () => {
    const source = fs.readFileSync(path.join(REPO_ROOT, 'extension', 'entitlements.js'), 'utf8');
    for (const forbidden of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'importScripts']) {
        assert.ok(!source.includes(forbidden), `entitlements.js must not reference ${forbidden}`);
    }
});
