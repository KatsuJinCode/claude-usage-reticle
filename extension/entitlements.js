// Reticle entitlements seam.
//
// STATUS: design hook only. Nothing here is wired into the render path and
// nothing here gates a feature. Every feature this project has ever shipped is
// free and stays free; this file exists so that a future optional Pro tier has
// a single, obvious, tested place to plug in without touching the renderer.
//
// NOT PACKAGED. manifest.json does not reference this file, so scripts/
// pack-stores.mjs leaves it out of both store zips (test/pack-stores.test.mjs
// asserts that). That is deliberate: the shipped extension must keep zero host
// permissions and zero network calls, which is what keeps Chrome Web Store and
// AMO review uncomplicated.
//
// WHY NO NETWORK HERE. An entitlement check against a remote service (for
// example JUC's /v1/entitlements) needs a host permission for that origin
// before the extension can call it. Adding one is a store-review decision with
// a real cost, so it is not something this seam does quietly. Enabling a real
// entitlement service therefore requires, in order:
//   1. Julian deciding that a Pro tier exists at all, and what it contains.
//   2. A background-context resolver that performs the network call, plus the
//      matching host permission in manifest.json.
//   3. A fresh store review of the new permission.
//
// HOW TO USE IT (once the above is decided):
//   ReticleEntitlements.setResolver(function () {
//       return { plan: 'pro', features: { themes: true } };
//   });
//   ReticleEntitlements.isUnlocked('themes'); // -> true
//
// FAIL-OPEN BY DESIGN. isUnlocked() returns true when no resolver is installed,
// when a resolver throws, and when it returns something unrecognised. A paid
// tier must never be able to break the free experience by failing.

(function (root) {
    'use strict';

    var DEFAULT_FEATURES = {
        reticles: true,
        providers: true,
        settings: true
    };

    var resolver = null;

    function defaultEntitlement() {
        var features = {};
        Object.keys(DEFAULT_FEATURES).forEach(function (name) {
            features[name] = DEFAULT_FEATURES[name];
        });
        return {
            source: 'local-default',
            plan: 'free',
            features: features
        };
    }

    /** Current entitlement snapshot. Never throws. */
    function resolve() {
        if (typeof resolver !== 'function') return defaultEntitlement();
        try {
            var result = resolver();
            if (!result || typeof result !== 'object') return defaultEntitlement();
            return {
                source: typeof result.source === 'string' ? result.source : 'resolver',
                plan: typeof result.plan === 'string' ? result.plan : 'free',
                features: result.features && typeof result.features === 'object' ? result.features : {}
            };
        } catch (err) {
            return defaultEntitlement();
        }
    }

    /** True unless a resolver explicitly reports the feature as locked. */
    function isUnlocked(feature) {
        var snapshot = resolve();
        if (!snapshot.features || snapshot.features[feature] !== false) return true;
        return false;
    }

    /** Install a resolver. Pass null to return to the free default. */
    function setResolver(fn) {
        resolver = (typeof fn === 'function') ? fn : null;
        return resolver !== null;
    }

    var api = {
        resolve: resolve,
        isUnlocked: isUnlocked,
        setResolver: setResolver,
        DEFAULT_FEATURES: DEFAULT_FEATURES
    };

    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    } else {
        root.ReticleEntitlements = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : this);
