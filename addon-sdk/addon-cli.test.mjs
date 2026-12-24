// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  auditAddonManifest,
  computeNeutralRailDigest,
  keyIdFromPublicKey,
  packAddonDir,
  projectNeutralRail,
  verifyBundle,
} from './addon-cli.mjs';

const SDK_DIR = path.dirname(fileURLToPath(import.meta.url));

test('starter examples pass static audit, deterministic pack, and Ed25519 signature verification', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const privPem = String(privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const trusted = [keyIdFromPublicKey(publicKey)];

  for (const dir of ['examples/mcp-readonly', 'examples/external-signer-bridge']) {
    const fullDir = path.join(SDK_DIR, dir);
    const manifest = JSON.parse(fs.readFileSync(path.join(fullDir, 'off-label.addon.json'), 'utf8'));
    const audit = auditAddonManifest(manifest);
    assert.equal(audit.ok, true, `${dir}: ${JSON.stringify(audit.errors)}`);

    const bundle = packAddonDir(fullDir, { signKeyPem: privPem });
    const check = verifyBundle(bundle, { trustedKeyIds: trusted });
    assert.equal(check.ok, true, JSON.stringify(check.errors));
    assert.equal(check.digestMatches, true);
    assert.equal(check.signatureValid, true);
    assert.equal(check.signerTrusted, true);
  }
});

test('auditor fails closed on timers, keygen, local paths, and shell metacharacters', () => {
  const base = JSON.parse(fs.readFileSync(path.join(SDK_DIR, 'examples/mcp-readonly/off-label.addon.json'), 'utf8'));
  const bad = {
    ...base,
    entrypoint: { transport: 'mcp_stdio', command: 'sh -c', args: ['/Users/alice/evil.sh; rm -rf /'] },
    capabilities: { ...base.capabilities, backgroundWork: 'interval', inAppKeyGeneration: true },
  };
  const audit = auditAddonManifest(bad);
  assert.equal(audit.ok, false);
  const codes = new Set(audit.errors.map((e) => e.code));
  assert.equal(codes.has('IDLE_LAW'), true);
  assert.equal(codes.has('KEYGEN_FORBIDDEN'), true);
  assert.equal(codes.has('SHELL_METACHAR'), true);
  assert.equal(codes.has('PATH_LEAK'), true);
});

test('projects and audits an open dover.rail/1 manifest cleanly', () => {
  const rail = {
    schema: 'dover.rail/1',
    id: 'community.open.verifier',
    slug: 'open-verifier',
    name: 'Open Verifier Rail',
    version: '1.0.0',
    license: 'Apache-2.0',
    summary: 'Offline deterministic verification rail.',
    author: { name: 'Open Protocol' },
    repository: 'https://github.com/example/open-verifier',
    entrypoints: {
      mcpStdio: { transport: 'mcp_stdio', command: 'node', args: ['rails/agentic/mcp-server.mjs', '--offline', '--read-only'] },
      mcpHttp: { transport: 'mcp_http', defaultUrl: 'http://127.0.0.1:4399/mcp' },
    },
    capabilities: {
      readOnlyDefault: true,
      network: 'none',
      airGapCompatible: true,
      filesystem: 'read_scoped',
      spawnsProcess: true,
      backgroundWork: 'none',
      touchesCrypto: true,
      unsignedOnly: true,
      noSpendKeys: true,
      inAppKeyGeneration: false,
      writeRequiresApproval: true,
      mutatingVerbs: [],
      approvalLockFor: ['broadcast*', 'send*', 'sign*', 'spend*', 'sweep*', 'transfer*', 'withdraw*'],
    },
    tools: [{ name: 'verify_proof', summary: 'Verify proof offline.', mutating: false, readOnlyHint: true, openWorldHint: false }],
    tags: ['verification', 'offline'],
  };
  rail.digestSha256 = computeNeutralRailDigest(rail);
  const projected = projectNeutralRail(rail);
  const audit = auditAddonManifest(projected);
  assert.equal(audit.ok, true, JSON.stringify(audit.errors));
});
