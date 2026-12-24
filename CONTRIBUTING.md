# Contributing

This repository is the public trust perimeter and Connection Add-on SDK for `off-label`. Keep every contribution minimal, auditable, and dependency-free.

## Rules

1. **Zero external dependencies:** All scripts under `verifier/`, `addon-sdk/`, and `scripts/` must use Node.js 20+ built-ins only.
2. **Perimeter discipline:** Never submit closed-source runtime code, private keys, personal handles, or machine paths.
3. **Local verification before PR:** Run the full local verifier and confirm zero failures:

```bash
node scripts/verify.mjs
```

4. **Security issues:** Report privately to `security@doverintel.com` per [`SECURITY.md`](SECURITY.md).
