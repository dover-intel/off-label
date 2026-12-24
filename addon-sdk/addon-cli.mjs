#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Zero-dependency public SDK CLI for auditing, packing, signing, and verifying
// off-label connection add-ons (off-label.addon/v1, off-label.addon-bundle/v1, and dover.rail/1).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MANIFEST_SCHEMA = 'off-label.addon/v1';
export const BUNDLE_SCHEMA = 'off-label.addon-bundle/v1';
export const NEUTRAL_RAIL_SCHEMA = 'dover.rail/1';
export const MANIFEST_FILENAME = 'off-label.addon.json';
const SIG_DOMAIN = `${BUNDLE_SCHEMA}:`;

const ID_RE = /^[a-z0-9][a-z0-9.-]{2,79}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;
const SEMVER_RE = /^\d{1,4}\.\d{1,4}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,32})?(?:\+[0-9A-Za-z.-]{1,32})?$/;
const COMMAND_RE = /^[A-Za-z0-9][A-Za-z0-9._@+-]{0,63}$/;
const ARG_FORBIDDEN_RE = /[;&|`$<>(){}!\0\r\n]/;
const ARG_PLACEHOLDER_RE = /^<[a-z][a-z0-9-]{0,40}>$/;
const KEYGEN_RE =
  /(?:^|_)(?:generate|create|new|derive|export|import|reveal|show|dump|backup|restore)_(?:seed|seeds|mnemonic|mnemonics|private_?key|spend_?key|xprv|wallet|keypair|keys?|secret|secrets)(?:$|_|\*)|keygen|seed_?gen|paper_?wallet/i;
const PATH_LEAK_RE = [
  /(?<![A-Za-z0-9])[A-Za-z]:[\\/](?![\\/])/,
  /(?<![A-Za-z0-9._~-])\/(?:home|Users|root)\/[A-Za-z0-9._-]+/,
];
const SECRET_RE = [
  new RegExp(['-----BEGIN [A-Z0-9 ]*', 'PRIV', 'ATE KEY-----'].join('')),
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
];
const FINANCE_LOCKS = ['broadcast*', 'send*', 'sign*', 'spend*', 'sweep*', 'transfer*', 'withdraw*'];
const VALID_CATEGORIES = new Set(['creative', 'local', 'finance', 'research', 'productivity', 'developer']);
const VALID_KINDS = new Set(['mcp', 'wallet_bridge', 'app_bridge', 'cli_bridge']);
const BANNED_FILE_RE = /(?:^|\/)(?:\.env(?:\..*)?|id_rsa|id_ed25519|wallet\.dat|.*\.(?:pem|key|p12|pfx|keystore|seed))$/i;

export function canonicalJson(value) {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Non-finite number in canonical JSON');
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  throw new Error(`Unsupported value type: ${typeof value}`);
}

export function keyIdFromPublicKey(publicKey) {
  const key = typeof publicKey === 'string' ? crypto.createPublicKey(publicKey) : publicKey;
  const der = key.export({ type: 'spki', format: 'der' });
  return `ed25519-${crypto.createHash('sha256').update(der).digest('hex').slice(0, 32)}`;
}

export function computeBundleDigest(manifest, files = []) {
  const sorted = files.map((f) => ({ path: f.path, content: f.content })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return crypto.createHash('sha256').update(canonicalJson({ schema: BUNDLE_SCHEMA, manifest, files: sorted }), 'utf8').digest('hex');
}

export function computeNeutralRailDigest(rail) {
  const { digestSha256: _ignored, ...body } = rail;
  return crypto.createHash('sha256').update(canonicalJson(body), 'utf8').digest('hex');
}

function patternCovers(patterns, name) {
  const n = String(name || '').toLowerCase();
  return (patterns || []).some((raw) => {
    const p = String(raw || '').toLowerCase();
    return p.endsWith('*') ? n.startsWith(p.slice(0, -1)) : n === p;
  });
}

function scanText(value, field, errors, depth = 0) {
  if (depth > 8) return;
  if (typeof value === 'string') {
    if (SECRET_RE.some((re) => re.test(value))) errors.push({ code: 'SECRET_LEAK', field, message: 'Secret-like material is forbidden.' });
    if (PATH_LEAK_RE.some((re) => re.test(value))) errors.push({ code: 'PATH_LEAK', field, message: 'Local machine path is forbidden.' });
    return;
  }
  if (Array.isArray(value)) value.forEach((v, i) => scanText(v, `${field}[${i}]`, errors, depth + 1));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) scanText(v, field ? `${field}.${k}` : k, errors, depth + 1);
  }
}

export function projectNeutralRail(rail, { preferHttp = false } = {}) {
  const useHttp = Boolean(preferHttp && rail.entrypoints?.mcpHttp?.defaultUrl);
  const stdio = rail.entrypoints?.mcpStdio || { command: 'node', args: ['--offline', '--read-only'] };
  const locks = Array.from(new Set([...(rail.capabilities?.approvalLockFor || []), ...(rail.capabilities?.touchesCrypto ? FINANCE_LOCKS : [])]));
  return {
    schema: MANIFEST_SCHEMA,
    id: rail.id,
    slug: rail.slug,
    name: String(rail.name || '').slice(0, 72),
    version: rail.version,
    kind: 'mcp',
    tier: 'community',
    shippingState: 'active',
    category: rail.tags?.some((t) => t === 'open-source-government' || t === 'regulatory-diffs') ? 'research' : 'developer',
    summary: String(rail.summary || rail.name || '').slice(0, 160),
    description: String(rail.description || rail.summary || rail.name || '').slice(0, 2000),
    author: rail.author,
    license: rail.license,
    repository: rail.repository,
    entrypoint: useHttp
      ? { transport: 'mcp_http', url: rail.entrypoints.mcpHttp.defaultUrl }
      : { transport: 'mcp_stdio', command: stdio.command, args: ['<rail-entry-path>', ...(stdio.args || []).filter((a) => a.startsWith('--'))] },
    capabilities: {
      readOnly: true,
      network: useHttp ? 'loopback' : rail.capabilities?.network || 'none',
      airGapCompatible: useHttp ? true : Boolean(rail.capabilities?.airGapCompatible),
      filesystem: rail.capabilities?.filesystem || 'read_scoped',
      spawnsProcess: !useHttp,
      backgroundWork: rail.capabilities?.backgroundWork || 'none',
      touchesCrypto: Boolean(rail.capabilities?.touchesCrypto),
      noSpendKeys: true,
      zeroLlmSecretExposure: true,
      writeRequiresApprovalLock: true,
      watchOnlyOrExternalSigner: true,
      inAppKeyGeneration: false,
      mutatingVerbs: [...(rail.capabilities?.mutatingVerbs || [])],
      approvalLockFor: locks,
      maxSpendCapUsd: 0,
    },
    tools: (rail.tools || []).map((t) => ({ name: t.name, summary: t.summary, mutating: Boolean(t.mutating) })),
    defaultRoomScope: 'room_scoped',
    defaultSpendCapUsd: 0,
    tags: (rail.tags || []).slice(0, 8),
    privacyNote: String(rail.privacyNote || 'Runs offline and read-only by default. Never holds keys or broadcasts transactions.').slice(0, 400),
  };
}

export function auditAddonManifest(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: [{ code: 'SCHEMA_INVALID', message: 'Manifest must be an object.' }] };
  }
  scanText(raw, '', errors);

  if (raw.schema !== MANIFEST_SCHEMA) errors.push({ code: 'SCHEMA_INVALID', field: 'schema', message: `schema must be ${MANIFEST_SCHEMA}.` });
  if (!ID_RE.test(String(raw.id || ''))) errors.push({ code: 'SCHEMA_INVALID', field: 'id', message: 'Invalid id.' });
  if (!SLUG_RE.test(String(raw.slug || ''))) errors.push({ code: 'SCHEMA_INVALID', field: 'slug', message: 'Invalid slug.' });
  if (!SEMVER_RE.test(String(raw.version || ''))) errors.push({ code: 'MISSING_VERSION', field: 'version', message: 'Invalid semver.' });
  if (!VALID_KINDS.has(raw.kind)) errors.push({ code: 'SCHEMA_INVALID', field: 'kind', message: 'Unsupported community kind.' });
  if (!VALID_CATEGORIES.has(raw.category)) errors.push({ code: 'SCHEMA_INVALID', field: 'category', message: 'Invalid category.' });
  if (!raw.author?.name) errors.push({ code: 'MISSING_AUTHOR', field: 'author.name', message: 'author.name is required.' });
  if (!raw.license) errors.push({ code: 'MISSING_LICENSE', field: 'license', message: 'license is required.' });
  if (!raw.privacyNote) errors.push({ code: 'SCHEMA_INVALID', field: 'privacyNote', message: 'privacyNote is required.' });

  const cap = raw.capabilities || {};
  if (cap.backgroundWork !== 'none' && cap.backgroundWork !== 'on_demand') {
    errors.push({ code: 'IDLE_LAW', field: 'capabilities.backgroundWork', message: 'Background timers and polling are forbidden.' });
  }
  if (cap.inAppKeyGeneration !== false) {
    errors.push({ code: 'KEYGEN_FORBIDDEN', field: 'capabilities.inAppKeyGeneration', message: 'In-app key generation is forbidden.' });
  }
  if (cap.touchesCrypto || raw.kind === 'wallet_bridge') {
    if (cap.noSpendKeys !== true || cap.zeroLlmSecretExposure !== true || cap.writeRequiresApprovalLock !== true || cap.watchOnlyOrExternalSigner !== true) {
      errors.push({ code: 'WALLET_INVARIANT', field: 'capabilities', message: 'Crypto/wallet add-ons must be watch-only or external-signer with Approval Lock.' });
    }
    for (const lock of FINANCE_LOCKS) {
      if (!patternCovers(cap.approvalLockFor, lock.replace(/\*$/, ''))) {
        errors.push({ code: 'WALLET_INVARIANT', field: 'capabilities.approvalLockFor', message: `Missing mandatory finance lock: ${lock}` });
      }
    }
  }
  for (const t of raw.tools || []) {
    if (KEYGEN_RE.test(String(t.name || ''))) errors.push({ code: 'KEYGEN_FORBIDDEN', field: 'tools', message: `Forbidden tool name: ${t.name}` });
    if (t.mutating && !patternCovers(cap.approvalLockFor, t.name)) {
      errors.push({ code: 'SCHEMA_INVALID', field: 'tools', message: `Mutating tool ${t.name} must be covered by approvalLockFor.` });
    }
  }

  const ep = raw.entrypoint || {};
  if (ep.transport === 'mcp_stdio' || ep.transport === 'cli_json') {
    if (ep.command && !COMMAND_RE.test(ep.command)) errors.push({ code: 'SHELL_METACHAR', field: 'entrypoint.command', message: 'Command must be a bare program name.' });
    for (const a of ep.args || []) {
      if (ARG_PLACEHOLDER_RE.test(a)) continue;
      const stripped = a.split('{{addonDir}}').join('');
      if (ARG_FORBIDDEN_RE.test(stripped)) errors.push({ code: 'SHELL_METACHAR', field: 'entrypoint.args', message: `Shell metacharacter in arg: ${a}` });
    }
    if (ep.transport === 'mcp_stdio' && cap.spawnsProcess !== true) {
      errors.push({ code: 'SCHEMA_INVALID', field: 'capabilities.spawnsProcess', message: 'mcp_stdio must declare spawnsProcess: true.' });
    }
  }

  return { ok: errors.length === 0, errors };
}

export function packAddonDir(dirPath, { signKeyPem = null } = {}) {
  const root = path.resolve(dirPath);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, MANIFEST_FILENAME), 'utf8'));
  const audit = auditAddonManifest(manifest);
  if (!audit.ok) throw new Error(`Audit failed: ${JSON.stringify(audit.errors)}`);

  const files = [];
  function walk(cur) {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name);
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (ent.isDirectory()) walk(full);
      else {
        if (rel === MANIFEST_FILENAME) continue;
        if (BANNED_FILE_RE.test(rel)) throw new Error(`Refusing secret/key file in bundle: ${rel}`);
        files.push({ path: rel, content: fs.readFileSync(full, 'utf8') });
      }
    }
  }
  walk(root);
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const digestSha256 = computeBundleDigest(manifest, files);
  const bundle = {
    schema: BUNDLE_SCHEMA,
    manifest,
    files,
    digestSha256,
    packedAt: new Date().toISOString(),
  };

  if (signKeyPem) {
    const priv = crypto.createPrivateKey(signKeyPem);
    if (priv.asymmetricKeyType !== 'ed25519') throw new Error('Signing key must be Ed25519.');
    const pub = crypto.createPublicKey(priv);
    bundle.signature = {
      alg: 'ed25519',
      keyId: keyIdFromPublicKey(pub),
      publicKeyPem: String(pub.export({ type: 'spki', format: 'pem' })),
      value: crypto.sign(null, Buffer.from(`${SIG_DOMAIN}${digestSha256}`, 'utf8'), priv).toString('base64'),
      signedAt: new Date().toISOString(),
    };
  }
  return bundle;
}

export function verifyBundle(bundle, { trustedKeyIds = [] } = {}) {
  const errors = [];
  if (!bundle || bundle.schema !== BUNDLE_SCHEMA) {
    return { ok: false, digestMatches: false, signatureValid: false, signerTrusted: false, errors: [{ code: 'BUNDLE_INVALID', message: 'Invalid bundle schema.' }] };
  }
  const audit = auditAddonManifest(bundle.manifest);
  errors.push(...audit.errors);
  const expected = computeBundleDigest(bundle.manifest, bundle.files || []);
  const digestMatches = bundle.digestSha256 === expected;
  if (!digestMatches) errors.push({ code: 'DIGEST_MISMATCH', message: 'Bundle digest does not match canonical contents.' });

  let signatureValid = false;
  let signerTrusted = false;
  let signerKeyId = null;
  if (bundle.signature) {
    try {
      const pub = crypto.createPublicKey(bundle.signature.publicKeyPem);
      signerKeyId = keyIdFromPublicKey(pub);
      if (signerKeyId !== bundle.signature.keyId) errors.push({ code: 'SIGNATURE_INVALID', message: 'keyId mismatch.' });
      else {
        signatureValid = crypto.verify(null, Buffer.from(`${SIG_DOMAIN}${expected}`, 'utf8'), pub, Buffer.from(bundle.signature.value, 'base64'));
        if (!signatureValid) errors.push({ code: 'SIGNATURE_INVALID', message: 'Invalid Ed25519 signature.' });
        signerTrusted = signatureValid && trustedKeyIds.includes(signerKeyId);
      }
    } catch {
      errors.push({ code: 'SIGNATURE_INVALID', message: 'Malformed Ed25519 public key.' });
    }
  }
  return { ok: errors.length === 0, digestMatches, signatureValid, signerTrusted, signerKeyId, errors };
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (cmd === 'audit' && args[1]) {
    const raw = JSON.parse(fs.readFileSync(args[1], 'utf8'));
    if (raw.schema === NEUTRAL_RAIL_SCHEMA) {
      const digestOk = raw.digestSha256 === computeNeutralRailDigest(raw);
      const projected = projectNeutralRail(raw);
      const res = auditAddonManifest(projected);
      const out = { ok: digestOk && res.ok, inputSchema: NEUTRAL_RAIL_SCHEMA, digestOk, errors: res.errors };
      process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
      process.exit(out.ok ? 0 : 1);
    }
    const res = raw.schema === BUNDLE_SCHEMA ? verifyBundle(raw) : auditAddonManifest(raw);
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    process.exit(res.ok ? 0 : 1);
  }
  if (cmd === 'pack' && args[1]) {
    const outIdx = args.indexOf('--out');
    const keyIdx = args.indexOf('--sign-key');
    const signKeyPem = keyIdx !== -1 ? fs.readFileSync(args[keyIdx + 1], 'utf8') : null;
    const bundle = packAddonDir(args[1], { signKeyPem });
    if (outIdx !== -1) fs.writeFileSync(args[outIdx + 1], `${JSON.stringify(bundle, null, 2)}\n`);
    else process.stdout.write(`${JSON.stringify(bundle, null, 2)}\n`);
    process.exit(0);
  }
  if (cmd === 'project-rail' && args[1]) {
    const raw = JSON.parse(fs.readFileSync(args[1], 'utf8'));
    if (raw.schema !== NEUTRAL_RAIL_SCHEMA) throw new Error(`Expected ${NEUTRAL_RAIL_SCHEMA}`);
    if (raw.digestSha256 !== computeNeutralRailDigest(raw)) throw new Error('Rail digest mismatch');
    const manifest = projectNeutralRail(raw, { preferHttp: args.includes('--http') });
    const bundle = { schema: BUNDLE_SCHEMA, manifest, files: [], digestSha256: computeBundleDigest(manifest, []), packedAt: new Date().toISOString() };
    const outIdx = args.indexOf('--out');
    if (outIdx !== -1) fs.writeFileSync(args[outIdx + 1], `${JSON.stringify(bundle, null, 2)}\n`);
    else process.stdout.write(`${JSON.stringify(bundle, null, 2)}\n`);
    process.exit(0);
  }
  process.stderr.write('Usage:\n  node addon-sdk/addon-cli.mjs audit <manifest-or-bundle.json>\n  node addon-sdk/addon-cli.mjs pack <addon-dir> [--out <bundle.json>] [--sign-key <ed25519.pem>]\n  node addon-sdk/addon-cli.mjs project-rail <rail-manifest.json> [--http] [--out <bundle.json>]\n');
  process.exit(2);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
