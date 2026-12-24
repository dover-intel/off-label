#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Minimal zero-dependency stdio MCP server example.
import readline from 'node:readline';

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  const req = JSON.parse(trimmed);
  if (req.method === 'initialize') {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'example-readonly-mcp', version: '1.0.0' } } })}\n`);
  } else if (req.method === 'tools/list') {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { tools: [{ name: 'get_status', description: 'Return static status JSON.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true, openWorldHint: false } }] } })}\n`);
  } else if (req.method === 'tools/call' && req.params?.name === 'get_status') {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, mode: 'offline' }) }] } })}\n`);
  }
});
