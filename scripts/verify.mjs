#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Zero-dependency local verification runner for the off-label public perimeter.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FORBIDDEN = [
  new RegExp(['BEGIN [A-Z ]*', 'PRIV', 'ATE KEY'].join('')),
  /\/Users\/[A-Za-z0-9._-]+\//,
  /\/home\/[A-Za-z0-9._-]+\//,
  /[A-Z]:\\Users\\[A-Za-z0-9._-]+\\/,
];
const TEXT_EXT = new Set(['.md', '.mjs', '.js', '.json', '.yml', '.yaml', '.sh', '.ps1', '.txt']);

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else if (TEXT_EXT.has(path.extname(ent.name))) out.push(full);
  }
  return out;
}

const hits = [];
for (const file of walk(ROOT)) {
  if (path.basename(file) === 'verify.mjs' || path.basename(file) === 'addon-cli.mjs' || path.basename(file) === 'addon-cli.test.mjs') continue;
  const text = fs.readFileSync(file, 'utf8');
  for (const re of FORBIDDEN) {
    if (re.test(text)) hits.push({ file: path.relative(ROOT, file), pattern: re.source });
  }
}
if (hits.length > 0) {
  process.stderr.write(`HYGIENE SCAN FAILED: ${JSON.stringify(hits)}\n`);
  process.exit(1);
}

execFileSync(process.execPath, ['--test', path.join(ROOT, 'verifier/verify.test.mjs'), path.join(ROOT, 'addon-sdk/addon-cli.test.mjs')], {
  stdio: 'inherit',
});
execFileSync(process.execPath, [path.join(ROOT, 'verifier/verify.mjs'), 'sums'], { stdio: 'inherit' });
process.stdout.write('OFF-LABEL PUBLIC PERIMETER VERIFY: PASS (0 hygiene hits)\n');
