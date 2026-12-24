# Connection Add-on SDK

Public contract, JSON Schemas, and zero-dependency offline CLI for building, auditing, packing, and signing `off-label` connection add-ons (`off-label.addon/v1`, `off-label.addon-bundle/v1`) and projecting open neutral rail manifests (`dover.rail/1`).

## Hard Invariants

Every add-on audited by `addon-cli.mjs` and `off-label` enforces:

1. **Zero idle compute:** `backgroundWork` is `none` or `on_demand` (never timers or background polling).
2. **Zero secrets or local paths:** Manifests and bundles never contain keys, tokens, or machine-specific paths.
3. **No shell execution:** `entrypoint.command` is a bare program name; arguments carry no shell metacharacters.
4. **External-signer only:** `inAppKeyGeneration` is always `false`; crypto add-ons enforce `noSpendKeys`, `zeroLlmSecretExposure`, `writeRequiresApprovalLock`, `watchOnlyOrExternalSigner`, and Approval Lock on all transfer/sign verbs.
5. **Ed25519 signed bundles:** Bundles carry a canonical SHA-256 `digestSha256` and Ed25519 signature over `off-label.addon-bundle/v1:<digestSha256>`.

## CLI Commands

```bash
# Audit an add-on manifest, signed bundle, or neutral rail manifest (dover.rail/1)
node addon-sdk/addon-cli.mjs audit addon-sdk/examples/mcp-readonly/off-label.addon.json

# Pack an add-on folder into a canonical bundle (add --sign-key <ed25519.pem> to sign)
node addon-sdk/addon-cli.mjs pack addon-sdk/examples/mcp-readonly --out /tmp/example.offlabel-addon.json

# Project a verified neutral rail manifest into an off-label add-on bundle
node addon-sdk/addon-cli.mjs project-rail path/to/rails/manifest.json --out /tmp/rail.offlabel-addon.json
```

## Contents

| Path | Purpose |
| :--- | :--- |
| `schemas/off-label-addon.v1.schema.json` | JSON Schema 2020-12 for `off-label.addon/v1` |
| `schemas/off-label-addon-bundle.v1.schema.json` | JSON Schema 2020-12 for `off-label.addon-bundle/v1` |
| `addon-cli.mjs` | Standalone zero-dependency auditor, packer, Ed25519 signer, and rail projector |
| `examples/mcp-readonly/` | Air-gap-compatible read-only MCP starter |
| `examples/external-signer-bridge/` | Watch-only unsigned transaction handoff starter |
