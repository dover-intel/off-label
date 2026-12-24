# off-label

Public trust perimeter, terminal installers, signed release manifests, offline verifier, and open Connection Add-on SDK for [off-label](https://off-label.app/) by [Dover Intel](https://doverintel.com/).

Personal use on your computer or your own server is free forever with no account and no telemetry.

> [!NOTE]
> **Perimeter boundary:** This repository publishes the auditable install, cryptographic verification, and community add-on perimeter under Apache-2.0. The desktop application, mobile client, and managed 24/7 private server runtime remain closed-source outside this repository.

## Install

**macOS & Linux**

```sh
curl -fsSL https://off-label.app/install.sh | sh
```

**Windows (PowerShell)**

```powershell
irm https://off-label.app/install.ps1 | iex
```

Both installers verify SHA-256 checksums before writing files. Direct downloads and the browser verifier live at [off-label.app/#download](https://off-label.app/#download) and [off-label.app/#verify](https://off-label.app/#verify).

## Repository Map

| Path | Role | Dependencies |
| :--- | :--- | :--- |
| [`installers/`](installers/) | Terminal installers (`install.sh`, `install.ps1`) | Shell / PowerShell only |
| [`releases/`](releases/) | Signed channel metadata (`latest.json`, `hot-latest.json`), manifests, `SHA256SUMS.txt` | Static JSON / text |
| [`verifier/`](verifier/) | Offline CLI verifier for installers, manifests, and canonical license receipts | Node.js 20+ built-ins |
| [`addon-sdk/`](addon-sdk/) | Public `off-label.addon/v1` schemas, offline auditor/packer CLI, and starter templates | Node.js 20+ built-ins |
| [`scripts/verify.mjs`](scripts/verify.mjs) | Single-command local verification runner | Node.js 20+ built-ins |
| [`SECURITY.md`](SECURITY.md) | Private vulnerability disclosure policy and scope | Static Markdown |

```mermaid
flowchart LR
  subgraph Public["Public Trust Perimeter (Apache-2.0)"]
    I["installers/"] --> V["verifier/verify.mjs"]
    R["releases/ (SHA256SUMS + manifests)"] --> V
    S["addon-sdk/ (schemas + Ed25519 packer)"] --> A["Signed .offlabel-addon.json"]
  end
  subgraph Local["User Device (Local-First)"]
    V -->|"Verified binary"| App["off-label Desktop / Self-Hosted"]
    A -->|"Audited + Approval Lock"| App
  end
```

<details>
<summary><strong>Offline Verification Commands</strong> (zero external packages, Node.js 20+)</summary>

```bash
# Run the full local verification suite (manifests, checksums, verifier, Add-on SDK)
node scripts/verify.mjs

# Check manifest, latest.json, hot-latest.json, and SHA256SUMS.txt consistency
node verifier/verify.mjs sums

# Verify a downloaded installer or hot bundle against published manifests
node verifier/verify.mjs file ./off-label-0.1.17-windows-x64-setup.exe

# Verify a canonical JSON license receipt offline
node verifier/verify.mjs receipt ./receipt.json
```

</details>

<details>
<summary><strong>Minisign / Ed25519 Signing Keys</strong></summary>

| Channel | Key ID | Public Key |
| :--- | :--- | :--- |
| v0.1.17 (Windows, Linux, Hot Bundle) | `E2A8242FC52B8863` | `RWRjiCvFLySo4ojT2M9a+7JLsyuz2hfCZs7+nv9G8OMwxFXbl1yOTPfM` |
| v0.1.14 (macOS Universal shell) | `C9F55A648F37FF5B` | `RWRb/zePZFr1yfjsLy7hWL0jELhvYrGyX/iZFLYbeaLso9M2YCgWyJuH` |

</details>

<details>
<summary><strong>Connection Add-on SDK</strong> (build, audit, pack, and sign add-ons offline)</summary>

```bash
# Audit an add-on manifest, signed bundle, or neutral open-rail manifest
node addon-sdk/addon-cli.mjs audit addon-sdk/examples/mcp-readonly/off-label.addon.json

# Pack and sign a community add-on folder
node addon-sdk/addon-cli.mjs pack addon-sdk/examples/mcp-readonly \
  --out ./example.offlabel-addon.json \
  --sign-key ./ed25519-private.pem
```

See [`addon-sdk/README.md`](addon-sdk/README.md) for JSON Schemas, hard invariants (`inAppKeyGeneration: false`, zero idle timers, Approval Lock), and starter templates.

</details>

> [!IMPORTANT]
> **Security & IT Review:** Never open a public issue for a vulnerability. Email `security@doverintel.com` per [`SECURITY.md`](SECURITY.md). Employer and IT review documentation is published at [off-label.app/security/#work-laptop-review](https://off-label.app/security/#work-laptop-review).

## Issues & Contributions

- Use the structured issue forms for [bug reports](../../issues/new?template=bug_report.yml), [feature requests](../../issues/new?template=feature_request.yml), or [community add-on submissions](../../issues/new?template=addon_submission.yml).
- See [`CONTRIBUTING.md`](CONTRIBUTING.md) before opening a pull request.

## License

Apache License 2.0. See [`LICENSE`](LICENSE).
