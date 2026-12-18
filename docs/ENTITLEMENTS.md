# Entitlements design seam

## What this is

`extension/entitlements.js` is a small, isolated module that answers one
question: *is this feature unlocked?* Today the answer is always yes.

It exists so that a future optional Pro tier has one obvious place to plug in,
instead of being scattered through the renderer. It is **not** wired into the
render path, it gates nothing, and it is not packaged into either store zip
(`manifest.json` does not reference it; `test/pack-stores.test.mjs` asserts its
absence from the archives).

## What it guarantees

- Every feature that exists today is free and stays free.
- `isUnlocked()` fails open. With no resolver installed, with a resolver that
  throws, and with a resolver that returns something unrecognised, it returns
  `true`. A paid tier can never break the free experience by failing.
- The module performs no network access. A test asserts it references no
  `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon` or `importScripts`.

## Why there is no network call in it

Checking entitlements against a remote service (for example JUC's
`/v1/entitlements`) requires a host permission for that origin before the
extension may call it. Adding a host permission is a store-review decision with
a real cost, so this seam does not make that decision quietly.

## What enabling a real entitlement service would require

1. A decision that a Pro tier exists at all, and what it contains. That is a
   product policy call, not an engineering one.
2. A background-context resolver that performs the network call, plus the
   matching host permission in `manifest.json`.
3. A fresh store review of the new permission for both stores.

## Shape of the integration, if and when it is approved

```js
ReticleEntitlements.setResolver(function () {
    return { source: 'juc', plan: 'pro', features: { themes: true } };
});

ReticleEntitlements.isUnlocked('themes'); // true when the resolver says so
ReticleEntitlements.setResolver(null);    // back to the free default
```

The resolver must be installed in the background context and its result cached
in `storage.local`; the content script should read the cached snapshot rather
than calling the network itself.
