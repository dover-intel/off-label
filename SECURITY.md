# Security Policy

Report security issues by email to `security@doverintel.com`. Do not open public GitHub issues for security vulnerabilities.

Canonical `security.txt`: `https://off-label.app/.well-known/security.txt`
Security architecture and IT review: `https://off-label.app/security/`

Include three items in a report:
1. Affected version, platform, and component (installer, verifier, desktop app, or release channel).
2. Minimal synthetic reproduction steps with zero real personal data or live credentials.
3. Expected behavior and observed output.

In scope: installer script injection or path traversal, release signature or SHA-256 verification bypasses, CLI containment escape, Egress Ledger omission, Approval Lock bypass, and room isolation leaks.
