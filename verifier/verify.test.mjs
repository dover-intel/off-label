import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  canonicalJson,
  hmacSha256Hex,
  sha256Hex,
  verifyArtifactFile,
  verifyReceiptObject,
  verifyReleaseConsistency,
} from './verify.mjs';

test('published manifests, SHA256SUMS.txt, latest.json, and hot-latest.json are mutually consistent', () => {
  const res = verifyReleaseConsistency();
  assert.equal(res.ok, true, `Consistency errors: ${res.errors.join('; ')}`);
  assert.ok(res.checked.length >= 20);
});

test('canonicalJson sorts nested keys deterministically and omits undefined', () => {
  const a = canonicalJson({ b: 2, a: { z: true, a: 'x', skip: undefined } });
  const b = canonicalJson({ a: { a: 'x', z: true }, b: 2 });
  assert.equal(a, '{"a":{"a":"x","z":true},"b":2}');
  assert.equal(a, b);
});

test('verifyReceiptObject passes valid canonical receipt and optional HMAC', () => {
  const payload = {
    schemaVersion: '1.0.0',
    receiptId: 'rcpt_test_01',
    skuId: 'off-label.desktop.license',
    issuedAtUtc: '2026-12-24T00:00:00Z',
  };
  const canonical = canonicalJson(payload);
  const payloadSha256 = sha256Hex(Buffer.from(canonical, 'utf8'));
  const hmacKey = 'synthetic-test-key';
  const hmacSha256 = hmacSha256Hex(hmacKey, canonical);

  const ok = verifyReceiptObject({ payload, proof: { payloadSha256, hmacSha256 } }, hmacKey);
  assert.equal(ok.ok, true);
  assert.equal(ok.hmacVerified, true);

  const tampered = verifyReceiptObject(
    { payload: { ...payload, skuId: 'tampered' }, proof: { payloadSha256, hmacSha256 } },
    hmacKey,
  );
  assert.equal(tampered.ok, false);

  const badHmac = verifyReceiptObject(
    { payload, proof: { payloadSha256, hmacSha256 } },
    'wrong-key',
  );
  assert.equal(badHmac.ok, false);
});

test('verifyArtifactFile fails closed on unknown binary', () => {
  const tmpFile = path.join(os.tmpdir(), `off-label-verify-test-${Date.now()}.bin`);
  fs.writeFileSync(tmpFile, Buffer.from('not-a-real-release-binary'));
  try {
    const res = verifyArtifactFile(tmpFile);
    assert.equal(res.ok, false);
    assert.equal(res.matched, null);
  } finally {
    fs.unlinkSync(tmpFile);
  }
});
