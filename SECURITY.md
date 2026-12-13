# Security policy

Codex Wrapped handles local session history. A small disclosure can reveal a project, a client relationship or a work schedule. Use a private channel for suspected security or privacy problems.

## Report a problem privately

1. Open [Security advisories](https://github.com/Leogy101/codex-wrapped/security/advisories) and choose **Report a vulnerability** when available.
2. If private reporting is unavailable, use the repository’s **Request a private contact** issue form to ask the maintainer to enable a private channel. Submit only the request. Wait for a private channel before providing details.

Please keep security details out of public issues, pull requests, discussions and social posts. Even in a private report, use synthetic examples only. Never send real session files, credentials, private reports or identifying screenshots.

In the private channel, include the affected version or commit, OS and Node.js versions, the observed impact, and the smallest invented example that illustrates the behavior. State whether you saw the problem during installation, generation, playback or export.

## What to report

- Unexpected access to files outside the chosen history or writes to original session data.
- Disclosure of prompts, credentials, paths, private names or tool arguments through reports, share cards, diagnostics or CI output.
- Network activity during local reporting or playback, or execution of instructions from session content.
- An installer that changes unrelated files or replaces an existing skill unexpectedly.

A discrepancy in a total with no suspected security impact can go through the ordinary bug form with invented values.

## Scope and handling

Security fixes target the latest published stable version and the current `main` branch. Before the first stable release, report against `main`. Older revisions have no separate maintenance commitment.

Maintainers should confirm the issue with synthetic data, assess affected versions, prepare a fix and regression test, and coordinate disclosure privately with the reporter. Avoid publishing exploit details or private data while a fix is being prepared.

The HTML and JSON contain dated activity and cost estimates. Keep them in a private folder. Review any PNG before sharing it. If a real secret was disclosed, revoke or rotate that secret through its provider and remove any public copies you control.
