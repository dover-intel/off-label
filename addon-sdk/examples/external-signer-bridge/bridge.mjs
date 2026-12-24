#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Minimal unsigned-only transaction handoff template.
process.stdout.write(`${JSON.stringify({ ok: true, unsignedOnly: true, note: 'Hand payload to an external hardware signer.' })}\n`);
