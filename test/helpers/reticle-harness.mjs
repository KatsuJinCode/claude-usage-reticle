// Test harness: runs the REAL shipped extension content script against a saved
// provider DOM fixture inside jsdom.
//
// Nothing here re-implements detection logic. The content script is evaluated
// verbatim, so a fixture that no longer matches what the provider renders (or
// a handler that stops matching a fixture) fails the contract test.
//
// Only the browser-extension surface is stubbed: chrome.storage.local,
// chrome.storage.onChanged and chrome.runtime.sendMessage. Those are the only
// extension APIs the content script touches (see extensionApi()).

import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');

const CONTENT_SCRIPT_PATH = path.join(REPO_ROOT, 'extension', 'content', 'usage-reticle.content.js');
const CONTENT_SCRIPT_SOURCE = fs.readFileSync(CONTENT_SCRIPT_PATH, 'utf8');

export function fixturePath(name) {
    return path.join(HERE, '..', 'fixtures', name);
}

/**
 * Load a fixture and run the shipped content script against it.
 *
 * @param {object} options
 * @param {string} options.fixture   file name under test/fixtures
 * @param {string} options.url       page URL (drives provider match + isUsagePage)
 * @param {object} [options.storage] initial chrome.storage.local contents
 */
export function loadFixture({ fixture, url, storage = {} }) {
    const html = fs.readFileSync(fixturePath(fixture), 'utf8');
    const dom = new JSDOM(html, {
        url,
        runScripts: 'outside-only',
        pretendToBeVisual: true
    });
    const { window } = dom;

    const sentMessages = [];
    const changeListeners = [];

    window.chrome = {
        runtime: {
            sendMessage(message) { sentMessages.push(message); }
        },
        storage: {
            local: {
                get(_keys, callback) { callback(storage); },
                set(payload) { Object.assign(storage, payload); }
            },
            onChanged: {
                addListener(fn) { changeListeners.push(fn); },
                removeListener(fn) {
                    const i = changeListeners.indexOf(fn);
                    if (i !== -1) changeListeners.splice(i, 1);
                }
            }
        }
    };

    window.eval(CONTENT_SCRIPT_SOURCE);

    const document = window.document;

    return {
        dom,
        window,
        document,
        storage,
        sentMessages,

        /** Total injected reticle items (markers, overlays, glows). */
        itemCount() {
            return document.querySelectorAll('[data-usage-reticle-item]').length;
        },

        /** Blue "usage" markers: exactly one per rendered bar. */
        usageMarkerCount() {
            return document.querySelectorAll('.usage-reticle').length;
        },

        /** Bars that were rendered and carry a render signature. */
        renderedBarCount() {
            return document.querySelectorAll('[data-usage-reticle-signature]').length;
        },

        /** True when the element matched by `selector` contains an injected reticle. */
        hasReticle(selector) {
            const el = document.querySelector(selector);
            return !!el && el.querySelector('[data-usage-reticle-item]') !== null;
        },

        /**
         * Fire a chrome.storage.onChanged event at the content script, the way the
         * popup does when the user toggles something.
         */
        emitStorageChange(newValue) {
            const key = 'claudeUsageReticleExtensionSettings';
            changeListeners.slice().forEach((fn) => {
                fn({ [key]: { newValue } }, 'local');
            });
        },

        /** Text of the delta labels currently on the page. */
        deltaLabels() {
            return Array.from(document.querySelectorAll('.delta-reticle-label'))
                .map((el) => el.textContent);
        },

        close() {
            try {
                const state = window.__claudeUsageReticle;
                if (state && typeof state.destroy === 'function') state.destroy();
            } catch (err) { /* teardown must never mask a test failure */ }
            window.close();
        }
    };
}
