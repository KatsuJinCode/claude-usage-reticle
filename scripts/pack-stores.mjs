#!/usr/bin/env node
// pack-stores.mjs - deterministic Chrome Web Store + Firefox AMO packaging and
// validation for the extension/ package.
//
// What it does
//   1. Validates the source manifest and every file it references.
//   2. Derives one manifest per store, because the two stores disagree about
//      the MV3 background key (see STORE_RULES below).
//   3. Writes a deterministic .zip per store into dist/ (gitignored).
//   4. Reads each zip back and verifies it before reporting success.
//
// What it deliberately does NOT do
//   It never uploads or publishes anything. Producing a zip is where this stops;
//   submitting to a store stays a human decision.
//
// Determinism
//   Entries are sorted, stored uncompressed, and stamped with a fixed DOS
//   timestamp, so the same input tree always produces byte-identical zips.
//   The test suite asserts this by packing twice and comparing SHA-256 digests.
//
// Usage
//   node scripts/pack-stores.mjs                 # validate + write zips to dist/
//   node scripts/pack-stores.mjs --validate-only # validate only, write nothing
//   node scripts/pack-stores.mjs --help

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ARGV = process.argv.slice(2);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// --ext-dir lets the test suite point the validator at a deliberately broken
// copy of the package, which is how we prove these checks can actually fail.
const EXT_DIR_ARG = ARGV.indexOf('--ext-dir');
const EXT_DIR = EXT_DIR_ARG !== -1 && ARGV[EXT_DIR_ARG + 1]
    ? path.resolve(ARGV[EXT_DIR_ARG + 1])
    : path.join(ROOT, 'extension');

const DIST_DIR = path.join(ROOT, 'dist');

// The only permission this extension needs. Anything else is a deliberate
// store-review decision, not something packaging should wave through.
const ALLOWED_PERMISSIONS = new Set(['storage']);

// Chrome Web Store caps the manifest description at 132 characters.
const MAX_DESCRIPTION_LENGTH = 132;

// Patterns that must never appear in shipped JavaScript. Chrome Web Store
// policy forbids remotely hosted code, and this extension is documented as
// making no network requests at all.
const FORBIDDEN_JS_PATTERNS = [
    { pattern: /\bfetch\s*\(/, label: 'fetch(' },
    { pattern: /\bXMLHttpRequest\b/, label: 'XMLHttpRequest' },
    { pattern: /\bimportScripts\s*\(/, label: 'importScripts(' },
    { pattern: /\beval\s*\(/, label: 'eval(' },
    { pattern: /\bnew\s+Function\s*\(/, label: 'new Function(' },
    { pattern: /\bnew\s+WebSocket\s*\(/, label: 'new WebSocket(' },
    { pattern: /\bsendBeacon\s*\(/, label: 'sendBeacon(' }
];

const DEV_PATH_PATTERN = /(^|\/)(node_modules|\.git|test|tests|__tests__|coverage)(\/|$)/i;
const DEV_FILE_PATTERN = /(\.bak|\.orig|\.rej|\.map|\.log)$|(\.|\/)(test|spec)\.[a-z]+$/i;

const STORE_RULES = {
    chrome: {
        id: 'chrome',
        label: 'Chrome Web Store',
        // Chrome MV3 runs the background as a service worker. background.scripts
        // is MV2-only: Chrome ignores it from 121, and refuses to load the
        // extension entirely before that, so it is stripped from the Chrome zip.
        background: 'service_worker',
        forbidsBackground: 'scripts',
        requiresGecko: false
    },
    firefox: {
        id: 'firefox',
        label: 'Firefox AMO',
        // Firefox does not support background.service_worker (bug 1573659); its
        // MV3 background is a non-persistent event page declared with scripts.
        // AMO lint flags a service_worker-only manifest.
        background: 'scripts',
        forbidsBackground: 'service_worker',
        requiresGecko: true
    }
};

function fail(problems, code, message) {
    problems.push({ code, message });
}

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function toPosix(rel) {
    return rel.split(path.sep).join('/');
}

/** Every file the manifest references, plus anything the referenced HTML pulls in. */
function collectReferencedFiles(manifest) {
    const files = new Set(['manifest.json']);

    const add = (value) => {
        if (typeof value === 'string' && value && !/^[a-z]+:/i.test(value)) files.add(value);
    };

    Object.values(manifest.icons || {}).forEach(add);
    if (manifest.action) {
        add(manifest.action.default_popup);
        Object.values(manifest.action.default_icon || {}).forEach(add);
    }
    if (manifest.background) {
        add(manifest.background.service_worker);
        (manifest.background.scripts || []).forEach(add);
    }
    (manifest.content_scripts || []).forEach((cs) => {
        (cs.js || []).forEach(add);
        (cs.css || []).forEach(add);
    });

    // Transitive pass: local src/href references inside included HTML.
    for (const file of Array.from(files)) {
        if (!file.endsWith('.html')) continue;
        const abs = path.join(EXT_DIR, file);
        if (!fs.existsSync(abs)) continue;
        const html = fs.readFileSync(abs, 'utf8');
        const re = /(?:src|href)\s*=\s*"([^"]+)"/g;
        let match;
        while ((match = re.exec(html)) !== null) {
            const ref = match[1];
            if (/^(?:[a-z]+:|\/\/|#|data:)/i.test(ref)) continue;
            const resolved = toPosix(path.normalize(path.join(path.dirname(file), ref)));
            if (!resolved.startsWith('..')) files.add(resolved);
        }
    }

    return Array.from(files).sort();
}

function validatePngIcon(problems, relFile, expectedSize) {
    const abs = path.join(EXT_DIR, relFile);
    if (!fs.existsSync(abs)) {
        fail(problems, 'icon-missing', `icons: ${relFile} is declared but not on disk`);
        return;
    }
    const buf = fs.readFileSync(abs);
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (buf.length < 24 || !buf.subarray(0, 8).equals(signature)) {
        fail(problems, 'icon-not-png', `icons: ${relFile} is not a PNG file (Chrome requires raster icons)`);
        return;
    }
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width !== expectedSize || height !== expectedSize) {
        fail(problems, 'icon-dimensions',
            `icons: ${relFile} is ${width}x${height} but the manifest declares ${expectedSize}`);
    }
}

function validateMatchPattern(problems, pattern) {
    if (pattern === '<all_urls>') {
        fail(problems, 'match-all-urls', 'content_scripts: "<all_urls>" is a broad host permission');
        return;
    }
    if (!pattern.startsWith('https://')) {
        fail(problems, 'match-not-https', `content_scripts: "${pattern}" is not https-only`);
    }
    if (/^\*:\/\//.test(pattern)) {
        fail(problems, 'match-wildcard-scheme', `content_scripts: "${pattern}" uses a wildcard scheme`);
    }
    const host = pattern.replace(/^[a-z]+:\/\//i, '').split('/')[0];
    if (host.includes('*')) {
        fail(problems, 'match-wildcard-host', `content_scripts: "${pattern}" uses a wildcard host`);
    }
    if (/(localhost|127\.0\.0\.1|\[::1\]|\.local|file:)/i.test(pattern)) {
        fail(problems, 'match-local', `content_scripts: "${pattern}" points at a local address`);
    }
}

/** Checks shared by the source manifest and both derived store manifests. */
function validateManifestCommon(problems, manifest, label) {
    const prefix = `${label}:`;

    if (manifest.manifest_version !== 3) {
        fail(problems, 'manifest-version', `${prefix} manifest_version must be 3, got ${manifest.manifest_version}`);
    }
    for (const field of ['name', 'version', 'description']) {
        if (typeof manifest[field] !== 'string' || !manifest[field].trim()) {
            fail(problems, 'missing-field', `${prefix} manifest.${field} is required`);
        }
    }
    if (typeof manifest.version === 'string' && !/^\d+\.\d+\.\d+/.test(manifest.version)) {
        fail(problems, 'bad-version', `${prefix} version "${manifest.version}" is not dot-separated numeric`);
    }
    if (typeof manifest.description === 'string' && manifest.description.length > MAX_DESCRIPTION_LENGTH) {
        fail(problems, 'description-too-long',
            `${prefix} description is ${manifest.description.length} chars, limit is ${MAX_DESCRIPTION_LENGTH}`);
    }

    // Icons: Chrome requires 16/32/48/128, each matching its declared size.
    for (const size of ['16', '32', '48', '128']) {
        const icon = manifest.icons && manifest.icons[size];
        if (!icon) {
            fail(problems, 'icon-declared', `${prefix} icons.${size} is required for store submission`);
            continue;
        }
        validatePngIcon(problems, icon, Number(size));
    }

    if (!manifest.action || !manifest.action.default_popup) {
        fail(problems, 'action-popup', `${prefix} action.default_popup is required`);
    }

    for (const permission of manifest.permissions || []) {
        if (!ALLOWED_PERMISSIONS.has(permission)) {
            fail(problems, 'permission-not-allowed',
                `${prefix} permission "${permission}" is outside the approved set (${Array.from(ALLOWED_PERMISSIONS).join(', ')})`);
        }
    }
    for (const key of ['host_permissions', 'optional_host_permissions']) {
        if (manifest[key] && manifest[key].length) {
            fail(problems, 'host-permissions',
                `${prefix} ${key} must stay empty (broad host permissions trigger store review)`);
        }
    }

    const scripts = manifest.content_scripts || [];
    if (!scripts.length) fail(problems, 'no-content-scripts', `${prefix} no content_scripts declared`);
    scripts.forEach((cs) => {
        (cs.matches || []).forEach((pattern) => validateMatchPattern(problems, pattern));
        if (!(cs.js || []).length) fail(problems, 'content-script-js', `${prefix} a content_scripts entry declares no js`);
    });

    const csp = manifest.content_security_policy;
    if (csp && /unsafe-eval|unsafe-inline|https?:\/\//.test(JSON.stringify(csp))) {
        fail(problems, 'csp', `${prefix} content_security_policy loosens the default policy`);
    }
}

function validateSourceManifest(problems, manifest, referenced) {
    const bg = manifest.background || {};
    if (!bg.service_worker || !(bg.scripts || []).length) {
        fail(problems, 'background-cross-browser',
            'source: background must declare BOTH service_worker (Chrome) and scripts (Firefox) so an unpacked install works in both');
    } else if (bg.service_worker !== bg.scripts[0]) {
        fail(problems, 'background-mismatch',
            `source: background.service_worker (${bg.service_worker}) and background.scripts[0] (${bg.scripts[0]}) must be the same file`);
    }

    for (const rel of referenced) {
        if (!fs.existsSync(path.join(EXT_DIR, rel))) {
            fail(problems, 'referenced-missing', `source: manifest references ${rel}, which is not on disk`);
        }
    }

    // Version drift between the manifest and the script it ships.
    const contentScript = path.join(EXT_DIR, 'content', 'usage-reticle.content.js');
    if (fs.existsSync(contentScript)) {
        const source = fs.readFileSync(contentScript, 'utf8');
        const match = source.match(/var\s+SCRIPT_VERSION\s*=\s*'([^']+)'/);
        if (match && match[1] !== manifest.version) {
            fail(problems, 'version-drift',
                `source: manifest.version is ${manifest.version} but the content script reports SCRIPT_VERSION ${match[1]}`);
        }
    }
}

function validateStoreManifest(problems, manifest, store, referenced) {
    const label = store.label;
    const bg = manifest.background || {};

    if (store.background === 'service_worker' && !bg.service_worker) {
        fail(problems, 'store-background', `${label}: manifest must declare background.service_worker`);
    }
    if (store.background === 'scripts' && !(bg.scripts || []).length) {
        fail(problems, 'store-background', `${label}: manifest must declare background.scripts`);
    }
    if (bg[store.forbidsBackground]) {
        fail(problems, 'store-background-extra',
            `${label}: manifest must not declare background.${store.forbidsBackground}`);
    }

    if (store.requiresGecko) {
        const gecko = (manifest.browser_specific_settings || {}).gecko;
        if (!gecko) {
            fail(problems, 'gecko-missing', `${label}: browser_specific_settings.gecko is required for AMO signing`);
        } else {
            if (!gecko.id || !/^[a-z0-9._-]+@[a-z0-9._-]+$/i.test(gecko.id)) {
                fail(problems, 'gecko-id', `${label}: gecko.id "${gecko.id}" is missing or malformed`);
            }
            if (!gecko.strict_min_version) {
                fail(problems, 'gecko-min-version', `${label}: gecko.strict_min_version is required`);
            }
            if (!gecko.data_collection_permissions || !Array.isArray(gecko.data_collection_permissions.required)) {
                fail(problems, 'gecko-data-collection',
                    `${label}: gecko.data_collection_permissions.required is required for new AMO submissions`);
            }
        }
    } else if (manifest.browser_specific_settings) {
        fail(problems, 'chrome-gecko-key',
            `${label}: browser_specific_settings is Firefox-only and is stripped from the Chrome package`);
    }

    for (const rel of referenced) {
        if (!fs.existsSync(path.join(EXT_DIR, rel))) {
            fail(problems, 'store-file-missing', `${label}: packaged file ${rel} does not exist`);
        }
    }
}

function validateShippedFile(problems, rel) {
    if (DEV_PATH_PATTERN.test(rel) || DEV_FILE_PATTERN.test(rel)) {
        fail(problems, 'dev-file', `package: ${rel} is a development file and must not ship`);
        return;
    }
    if (!rel.endsWith('.js')) return;

    const source = fs.readFileSync(path.join(EXT_DIR, rel), 'utf8');
    for (const { pattern, label } of FORBIDDEN_JS_PATTERNS) {
        const match = source.match(pattern);
        if (match) {
            const line = source.slice(0, match.index).split('\n').length;
            fail(problems, 'remote-code',
                `package: ${rel}:${line} uses ${label}; shipped code must make no network requests and load no remote code`);
        }
    }
}

function manifestForStore(source, store) {
    const manifest = structuredClone(source);
    const bg = manifest.background || {};
    const worker = bg.service_worker || (bg.scripts || [])[0];

    if (store.background === 'service_worker') {
        manifest.background = { service_worker: worker };
        delete manifest.browser_specific_settings;
    } else {
        manifest.background = { scripts: [worker] };
    }
    return manifest;
}

// ---------------------------------------------------------------------------
// Deterministic, dependency-free ZIP writer (stored entries only).
// ---------------------------------------------------------------------------

const DOS_TIME = 0;               // 00:00:00
const DOS_DATE = ((1980 - 1980) << 9) | (1 << 5) | 1; // 1980-01-01
const UTF8_FLAG = 0x0800;
const EXTERNAL_ATTR = (0o100644 << 16) >>> 0;

function buildZip(entries) {
    const locals = [];
    const centrals = [];
    let offset = 0;

    for (const entry of entries) {
        const nameBuf = Buffer.from(entry.name, 'utf8');
        const data = entry.data;
        const crc = zlib.crc32(data) >>> 0;

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(UTF8_FLAG, 6);
        local.writeUInt16LE(0, 8);            // stored
        local.writeUInt16LE(DOS_TIME, 10);
        local.writeUInt16LE(DOS_DATE, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);

        locals.push(local, nameBuf, data);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(UTF8_FLAG, 8);
        central.writeUInt16LE(0, 10);
        central.writeUInt16LE(DOS_TIME, 12);
        central.writeUInt16LE(DOS_DATE, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt16LE(0, 30);
        central.writeUInt16LE(0, 32);
        central.writeUInt16LE(0, 34);
        central.writeUInt16LE(0, 36);
        central.writeUInt32LE(EXTERNAL_ATTR, 38);
        central.writeUInt32LE(offset, 42);

        centrals.push(central, nameBuf);
        offset += local.length + nameBuf.length + data.length;
    }

    const centralBuf = Buffer.concat(centrals);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...locals, centralBuf, eocd]);
}

/** Independent read-back: parse the central directory and verify every CRC. */
function verifyZip(buf, expectedNames) {
    const problems = [];
    const eocdIndex = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocdIndex === -1) return [{ code: 'zip-eocd', message: 'zip: end-of-central-directory record not found' }];

    const count = buf.readUInt16LE(eocdIndex + 10);
    const centralOffset = buf.readUInt32LE(eocdIndex + 16);

    const names = [];
    let pointer = centralOffset;
    for (let i = 0; i < count; i++) {
        if (buf.readUInt32LE(pointer) !== 0x02014b50) {
            problems.push({ code: 'zip-central', message: `zip: central directory entry ${i} has a bad signature` });
            break;
        }
        const nameLen = buf.readUInt16LE(pointer + 28);
        const extraLen = buf.readUInt16LE(pointer + 30);
        const commentLen = buf.readUInt16LE(pointer + 32);
        const crc = buf.readUInt32LE(pointer + 16);
        const size = buf.readUInt32LE(pointer + 24);
        const localOffset = buf.readUInt32LE(pointer + 42);
        const name = buf.subarray(pointer + 46, pointer + 46 + nameLen).toString('utf8');
        names.push(name);

        if (name.endsWith('/')) {
            problems.push({ code: 'zip-dir-entry', message: `zip: unexpected directory entry ${name}` });
        }

        const localNameLen = buf.readUInt16LE(localOffset + 26);
        const localExtraLen = buf.readUInt16LE(localOffset + 28);
        const dataStart = localOffset + 30 + localNameLen + localExtraLen;
        const data = buf.subarray(dataStart, dataStart + size);
        if ((zlib.crc32(data) >>> 0) !== crc) {
            problems.push({ code: 'zip-crc', message: `zip: CRC mismatch for ${name}` });
        }

        pointer += 46 + nameLen + extraLen + commentLen;
    }

    const sorted = [...names].sort();
    if (JSON.stringify(sorted) !== JSON.stringify([...expectedNames].sort())) {
        problems.push({
            code: 'zip-contents',
            message: `zip: entries ${JSON.stringify(sorted)} do not match the expected file list ${JSON.stringify([...expectedNames].sort())}`
        });
    }
    if (!names.includes('manifest.json')) {
        problems.push({ code: 'zip-manifest-root', message: 'zip: manifest.json must sit at the archive root' });
    }
    return problems;
}

function sha256(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

function main() {
    const argv = ARGV;
    if (argv.includes('--help')) {
        process.stdout.write('Usage: node scripts/pack-stores.mjs [--validate-only] [--ext-dir <dir>]\n');
        return 0;
    }
    const validateOnly = argv.includes('--validate-only');

    const problems = [];
    const sourceManifest = readJson(path.join(EXT_DIR, 'manifest.json'));
    const referenced = collectReferencedFiles(sourceManifest);

    validateManifestCommon(problems, sourceManifest, 'source');
    validateSourceManifest(problems, sourceManifest, referenced);
    referenced.forEach((rel) => validateShippedFile(problems, rel));

    const builds = [];
    for (const store of Object.values(STORE_RULES)) {
        const manifest = manifestForStore(sourceManifest, store);
        validateManifestCommon(problems, manifest, store.label);
        validateStoreManifest(problems, manifest, store, referenced);

        const entries = referenced.map((rel) => {
            const data = rel === 'manifest.json'
                ? Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8')
                : fs.readFileSync(path.join(EXT_DIR, rel));
            return { name: rel, data };
        });

        const zip = buildZip(entries);
        problems.push(...verifyZip(zip, referenced));
        builds.push({
            store,
            fileName: `claude-usage-reticle-${store.id}-${sourceManifest.version}.zip`,
            zip,
            entries: referenced
        });
    }

    if (problems.length) {
        process.stderr.write(`\nStore packaging FAILED with ${problems.length} problem(s):\n\n`);
        for (const p of problems) process.stderr.write(`  [${p.code}] ${p.message}\n`);
        process.stderr.write('\n');
        return 1;
    }

    if (validateOnly) {
        process.stdout.write(`Validated ${referenced.length} packaged files for both stores. No archives written.\n`);
        return 0;
    }

    fs.mkdirSync(DIST_DIR, { recursive: true });
    const sums = [];
    for (const build of builds) {
        const out = path.join(DIST_DIR, build.fileName);
        fs.writeFileSync(out, build.zip);
        sums.push(`${sha256(build.zip)}  ${build.fileName}`);
        process.stdout.write(`${build.store.label}: ${build.fileName}\n`);
        process.stdout.write(`  files:   ${build.entries.length}\n`);
        process.stdout.write(`  bytes:   ${build.zip.length}\n`);
        process.stdout.write(`  sha256:  ${sha256(build.zip)}\n`);
    }
    fs.writeFileSync(path.join(DIST_DIR, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
    process.stdout.write(`\nAll store checks passed. Artifacts written to dist/ (gitignored).\n`);
    process.stdout.write('Nothing was uploaded: store submission stays a human decision.\n');
    return 0;
}

process.exitCode = main();
