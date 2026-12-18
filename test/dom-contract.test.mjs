// Per-provider DOM contract tests.
//
// Each test loads a saved fixture that mirrors what a provider's usage page
// renders, runs the shipped content script against it, and asserts which bars
// receive a reticle. These are the tests that would have caught Issue #8 (the
// Claude usage-page redesign) at commit time instead of in a user report.

import test from 'node:test';
import assert from 'node:assert/strict';
import { loadFixture } from './helpers/reticle-harness.mjs';

test('claude: redesigned usage page (role="meter") renders 3 reticles', () => {
    const page = loadFixture({
        fixture: 'claude-redesigned-meter.html',
        url: 'https://claude.ai/settings/usage'
    });
    try {
        assert.equal(page.usageMarkerCount(), 3, 'current session + all models + per-model sub-bar');
        assert.ok(page.hasReticle('[data-row="current-session"]'));
        assert.ok(page.hasReticle('[data-row="weekly-all-models"]'));
        assert.ok(page.hasReticle('[data-row="weekly-fable"]'), 'per-model sub-bar inherits the weekly row window');
        assert.ok(!page.hasReticle('[data-row="monthly-spend"]'), 'monthly spend bar must stay skipped');
    } finally {
        page.close();
    }
});

test('claude: legacy usage page (role="progressbar") still renders', () => {
    const page = loadFixture({
        fixture: 'claude-legacy-progressbar.html',
        url: 'https://claude.ai/settings/usage'
    });
    try {
        assert.equal(page.usageMarkerCount(), 2, 'current session + all models');
        assert.ok(page.hasReticle('[data-row="current-session"]'));
        assert.ok(page.hasReticle('[data-row="weekly-all-models"]'));
        assert.ok(!page.hasReticle('[data-row="product-breakdown"]'), 'unrecognized section heading must be rejected');
    } finally {
        page.close();
    }
});

test('claude: off the usage page nothing is injected', () => {
    const page = loadFixture({
        fixture: 'claude-redesigned-meter.html',
        url: 'https://claude.ai/settings/general'
    });
    try {
        assert.equal(page.itemCount(), 0);
    } finally {
        page.close();
    }
});

test('codex: analytics page renders 5h and weekly reticles', () => {
    const page = loadFixture({
        fixture: 'codex-analytics.html',
        url: 'https://chatgpt.com/codex/cloud/settings/analytics'
    });
    try {
        assert.equal(page.usageMarkerCount(), 2);
        assert.ok(page.hasReticle('[data-row="codex-5h"]'));
        assert.ok(page.hasReticle('[data-row="codex-weekly"]'));
        assert.ok(!page.hasReticle('[data-row="codex-unrelated"]'), 'cards without a usage-limit title are not rows');
    } finally {
        page.close();
    }
});

test('zai: weekly + MCP quota render, including the warning-colour fill', () => {
    const page = loadFixture({
        fixture: 'zai-usage.html',
        url: 'https://z.ai/manage-apikey/coding-plan/personal/usage'
    });
    try {
        assert.equal(page.usageMarkerCount(), 2, 'weekly + MCP quota');
        assert.ok(page.hasReticle('[data-row="zai-weekly"]'));
        assert.ok(page.hasReticle('[data-row="zai-mcp"]'), 'fill without bg-gradient must still be detected');
        assert.ok(!page.hasReticle('[data-row="zai-5h"]'), 'no reset timestamp exposed, so no reticle');
    } finally {
        page.close();
    }
});

test('minimax: console usage rows render, unlimited weekly row is skipped', () => {
    const page = loadFixture({
        fixture: 'minimax-console-usage.html',
        url: 'https://platform.minimax.io/console/usage'
    });
    try {
        assert.equal(page.usageMarkerCount(), 2, '5h limit + video bonus');
        assert.ok(page.hasReticle('[data-row="minimax-5h"]'));
        assert.ok(page.hasReticle('[data-row="minimax-video-bonus"]'));
        assert.ok(!page.hasReticle('[data-row="minimax-weekly-unlimited"]'), 'unlimited row has nothing to plot');
    } finally {
        page.close();
    }
});

test('gemini: hourly card and cloned weekly card both render', () => {
    const page = loadFixture({
        fixture: 'gemini-usage.html',
        url: 'https://gemini.google.com/usage'
    });
    try {
        assert.equal(page.usageMarkerCount(), 2, 'currently + weekly');
        assert.ok(page.hasReticle('[data-test-id="gxu-currently"]'));
        assert.ok(page.hasReticle('[data-test-id="gxu-weekly"]'));
    } finally {
        page.close();
    }
});

test('extension: enabled=false suppresses every reticle', () => {
    const page = loadFixture({
        fixture: 'claude-redesigned-meter.html',
        url: 'https://claude.ai/settings/usage',
        storage: { claudeUsageReticleExtensionSettings: { enabled: false, settings: {} } }
    });
    try {
        assert.equal(page.itemCount(), 0);
    } finally {
        page.close();
    }
});

test('extension: partial saved settings are tolerated (regression)', () => {
    // chrome.storage.local survives extension updates, so a settings object
    // written by an older build can be missing fields. copySettings() used to
    // call settings.activeDays.slice() unguarded, which threw inside
    // loadExtensionState()'s catch and silently left state.enabled true --
    // the popup's Off switch did nothing on the page.
    const page = loadFixture({
        fixture: 'claude-redesigned-meter.html',
        url: 'https://claude.ai/settings/usage',
        storage: { claudeUsageReticleExtensionSettings: { enabled: false, settings: {} } }
    });
    try {
        assert.equal(page.window.__claudeUsageReticle.enabled, false, 'saved disabled state must be honoured');
        assert.equal(page.itemCount(), 0, 'no reticles while disabled');
    } finally {
        page.close();
    }
});

test('extension: turning the popup off at runtime removes reticles', async () => {
    const page = loadFixture({
        fixture: 'claude-redesigned-meter.html',
        url: 'https://claude.ai/settings/usage'
    });
    try {
        assert.equal(page.usageMarkerCount(), 3);
        page.emitStorageChange({ enabled: false, settings: {} });
        await new Promise((resolve) => setTimeout(resolve, 30));
        assert.equal(page.itemCount(), 0, 'reticles must be cleared when disabled');
    } finally {
        page.close();
    }
});

test('extension: status is reported to the background worker', () => {
    const page = loadFixture({
        fixture: 'claude-redesigned-meter.html',
        url: 'https://claude.ai/settings/usage'
    });
    try {
        assert.ok(
            page.sentMessages.some((m) => m && m.type === 'claude-usage-reticle:status' && m.active === true),
            'content script must tell background.js it is active on a usage page'
        );
    } finally {
        page.close();
    }
});
