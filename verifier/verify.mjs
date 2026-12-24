#!/usr/bin/env node
/**
 * Zero-dependency offline verifier for off-label release artifacts, manifests,
 * SHA256SUMS files, and canonical JSON license receipts.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const RELEASES_DIR = path.join(REPO_ROOT, 'releases');
const HEX_64_RE = /^[0-9a-f]{64}$/i;

export function canonicalJson(value) {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Canonical JSON rejects non-finite numbers.');
    }
    return JSON.stringify(value);
  }
  if (typeof value === 'bigint') {
    return JSON.stringify(value.toString());
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const parts = [];
    for (const key of keys) {
      const prop = value[key];
      if (prop === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${canonicalJson(prop)}`);
    }
    return `{${parts.join(',')}}`;
  }
  throw new Error('Unsupported value type in canonical JSON.');
}

export function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function hmacSha256Hex(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest('hex');
}

export function timingSafeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (!HEX_64_RE.test(a) || !HEX_64_RE.test(b)) return false;
  const bufA = Buffer.from(a.toLowerCase(), 'hex');
  const bufB = Buffer.from(b.toLowerCase(), 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function parseSha256Sums(text) {
  const map = new Map();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line);
    if (!match) {
      throw new Error(`Invalid SHA256SUMS line: ${line}`);
    }
    map.set(match[2].trim(), match[1].toLowerCase());
  }
  return map;
}

export function loadAllManifests(releasesDir = RELEASES_DIR) {
  const entries = fs.readdirSync(releasesDir, { withFileTypes: true });
  const manifests = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('v')) continue;
    const manifestPath = path.join(releasesDir, entry.name, 'manifest.json');
    const sumsPath = path.join(releasesDir, entry.name, 'SHA256SUMS.txt');
    if (!fs.existsSync(manifestPath)) continue;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const sums = fs.existsSync(sumsPath)
      ? parseSha256Sums(fs.readFileSync(sumsPath, 'utf8'))
      : null;
    manifests.push({ dirName: entry.name, manifestPath, sumsPath, manifest, sums });
  }
  return manifests;
}

export function verifyReleaseConsistency(releasesDir = RELEASES_DIR) {
  const errors = [];
  const checked = [];
  const manifests = loadAllManifests(releasesDir);
  if (manifests.length === 0) {
    return { ok: false, errors: ['No release manifests found.'], checked };
  }

  const byFilename = new Map();
  for (const item of manifests) {
    const { dirName, manifest, sums } = item;
    if (!sums) {
      errors.push(`${dirName}: missing SHA256SUMS.txt`);
      continue;
    }
    for (const art of manifest.artifacts || []) {
      const artVersion = art.version || manifest.version;
      const expectedDir = `v${artVersion}`;
      if (expectedDir === dirName) {
        const sumHash = sums.get(art.filename);
        if (!sumHash) {
          errors.push(`${dirName}: ${art.filename} missing from SHA256SUMS.txt`);
        } else if (!timingSafeHexEqual(sumHash, art.sha256)) {
          errors.push(`${dirName}: ${art.filename} sha256 mismatch between manifest and SHA256SUMS.txt`);
        } else {
          checked.push(`${dirName}/${art.filename}`);
        }
        if (art.signatureFile && art.signatureSha256) {
          const sigSum = sums.get(art.signatureFile);
          if (!sigSum) {
            errors.push(`${dirName}: ${art.signatureFile} missing from SHA256SUMS.txt`);
          } else if (!timingSafeHexEqual(sigSum, art.signatureSha256)) {
            errors.push(`${dirName}: ${art.signatureFile} sha256 mismatch between manifest and SHA256SUMS.txt`);
          } else {
            checked.push(`${dirName}/${art.signatureFile}`);
          }
        }
      }
      byFilename.set(art.filename, { ...art, version: artVersion });
    }
  }

  const latestPath = path.join(releasesDir, 'latest.json');
  if (fs.existsSync(latestPath)) {
    const latest = JSON.parse(fs.readFileSync(latestPath, 'utf8'));
    for (const [platform, entry] of Object.entries(latest.platforms || {})) {
      const filename = path.posix.basename(new URL(entry.url).pathname);
      const art = byFilename.get(filename);
      if (!art) {
        errors.push(`latest.json (${platform}): ${filename} not found in manifests`);
      } else if (!timingSafeHexEqual(entry.sha256, art.sha256)) {
        errors.push(`latest.json (${platform}): sha256 mismatch for ${filename}`);
      } else {
        checked.push(`latest.json:${platform}`);
      }
    }
  }

  const hotPath = path.join(releasesDir, 'hot-latest.json');
  if (fs.existsSync(hotPath)) {
    const hot = JSON.parse(fs.readFileSync(hotPath, 'utf8'));
    const filename = path.posix.basename(new URL(hot.url).pathname);
    const art = byFilename.get(filename);
    if (!art) {
      errors.push(`hot-latest.json: ${filename} not found in manifests`);
    } else if (!timingSafeHexEqual(hot.sha256, art.sha256)) {
      errors.push(`hot-latest.json: sha256 mismatch for ${filename}`);
    } else if (typeof hot.size === 'number' && hot.size !== art.bytes) {
      errors.push(`hot-latest.json: byte size mismatch for ${filename}`);
    } else {
      checked.push(`hot-latest.json:${filename}`);
    }
  }

  return { ok: errors.length === 0, errors, checked };
}

export function verifyArtifactFile(filePath, releasesDir = RELEASES_DIR) {
  const abs = path.resolve(filePath);
  const bytes = fs.readFileSync(abs);
  const actualSha = sha256Hex(bytes);
  const actualBytes = bytes.byteLength;
  const manifests = loadAllManifests(releasesDir);

  for (const { manifest } of manifests) {
    for (const art of manifest.artifacts || []) {
      if (timingSafeHexEqual(actualSha, art.sha256)) {
        const sizeOk = typeof art.bytes === 'number' ? art.bytes === actualBytes : true;
        return {
          ok: sizeOk,
          sha256: actualSha,
          bytes: actualBytes,
          matched: {
            filename: art.filename,
            version: art.version || manifest.version,
            platform: art.platform,
            keyId: art.keyId || manifest.minisign?.keyId || null,
          },
          error: sizeOk ? null : `Byte length mismatch: expected ${art.bytes}, got ${actualBytes}`,
        };
      }
    }
  }

  return {
    ok: false,
    sha256: actualSha,
    bytes: actualBytes,
    matched: null,
    error: 'File SHA-256 does not match any artifact in published manifests.',
  };
}

export function verifyReceiptObject(raw, hmacKey = '') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Receipt must be a JSON object.' };
  }
  const payload = raw.payload;
  const proof = raw.proof;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'Missing receipt payload object.' };
  }
  if (!proof || typeof proof !== 'object' || Array.isArray(proof)) {
    return { ok: false, error: 'Missing receipt proof object.' };
  }
  const canonical = canonicalJson(payload);
  const computedSha256 = sha256Hex(Buffer.from(canonical, 'utf8'));

  if (!timingSafeHexEqual(proof.payloadSha256, computedSha256)) {
    return {
      ok: false,
      computedSha256,
      error: 'payloadSha256 mismatch (receipt payload was modified or non-canonical).',
    };
  }

  if (hmacKey) {
    const expectedHmac = hmacSha256Hex(hmacKey, canonical);
    if (!timingSafeHexEqual(proof.hmacSha256, expectedHmac)) {
      return {
        ok: false,
        computedSha256,
        error: 'HMAC-SHA256 signature mismatch.',
      };
    }
  }

  return {
    ok: true,
    computedSha256,
    canonicalBytes: Buffer.byteLength(canonical, 'utf8'),
    skuId: typeof payload.skuId === 'string' ? payload.skuId : null,
    receiptId: typeof payload.receiptId === 'string' ? payload.receiptId : null,
    hmacVerified: Boolean(hmacKey),
  };
}

function usage() {
  console.log(`off-label offline verifier

Usage:
  node verifier/verify.mjs sums
  node verifier/verify.mjs file <path-to-downloaded-artifact>
  node verifier/verify.mjs receipt <path-to-receipt.json> [--hmac-key <secret>]
`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, target, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === '-h' || cmd === '--help') {
    usage();
    process.exit(0);
  }

  if (cmd === 'sums') {
    const res = verifyReleaseConsistency();
    if (res.ok) {
      console.log(`PASS: ${res.checked.length} manifest and checksum entries verified.`);
      process.exit(0);
    }
    console.error('FAIL: release consistency errors:');
    for (const err of res.errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  if (cmd === 'file') {
    if (!target) {
      console.error('Missing artifact file path.');
      process.exit(2);
    }
    const res = verifyArtifactFile(target);
    if (res.ok && res.matched) {
      console.log(`PASS: ${res.matched.filename} (v${res.matched.version}, ${res.matched.platform})`);
      console.log(`SHA-256: ${res.sha256}`);
      console.log(`Bytes:   ${res.bytes}`);
      if (res.matched.keyId) console.log(`Key ID:  ${res.matched.keyId}`);
      process.exit(0);
    }
    console.error(`FAIL: ${res.error}`);
    console.error(`SHA-256: ${res.sha256}`);
    console.error(`Bytes:   ${res.bytes}`);
    process.exit(1);
  }

  if (cmd === 'receipt') {
    if (!target) {
      console.error('Missing receipt JSON path.');
      process.exit(2);
    }
    let hmacKey = process.env.OFF_LABEL_HMAC_KEY || '';
    const keyIdx = rest.indexOf('--hmac-key');
    if (keyIdx >= 0 && rest[keyIdx + 1]) {
      hmacKey = rest[keyIdx + 1];
    }
    const parsed = JSON.parse(fs.readFileSync(path.resolve(target), 'utf8'));
    const res = verifyReceiptObject(parsed, hmacKey);
    if (res.ok) {
      console.log(`PASS: receipt verified (${res.canonicalBytes} canonical bytes)`);
      console.log(`SHA-256: ${res.computedSha256}`);
      if (res.skuId) console.log(`SKU:     ${res.skuId}`);
      if (res.hmacVerified) console.log('HMAC:    verified');
      process.exit(0);
    }
    console.error(`FAIL: ${res.error}`);
    process.exit(1);
  }

  console.error(`Unknown command: ${cmd}`);
  usage();
  process.exit(2);
}
