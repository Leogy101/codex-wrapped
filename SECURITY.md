# Security policy

Codex Wrapped handles local session history. A small disclosure can reveal a project, a client relationship or a work schedule. Use a private channel for suspected security or privacy problems.

## Report a problem privately

1. Use [Report a vulnerability](https://github.com/Leogy101/codex-wrapped/security/advisories/new) to contact the maintainers privately.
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

## Trust boundaries

Only install from a source you trust. Verify release checksums through an independent trusted channel. A checksum in the same checkout detects accidental changes but cannot authenticate the checkout. The installer runs a fixed list of tests against checked copies in a temporary directory with a minimal environment. It does not install package dependencies. Running changed source, tests, Git hooks or build tools can execute arbitrary code. Review them first.

Keep original logs local and treat them as untrusted input. The reader processes regular single-link JSONL files and bounded Zstandard streams. It does not extract third-party archives. It cannot defend against an attacker controlling your operating system or racing it with the same account privileges. Large collections can still consume substantial memory. Choose an unsynced local output directory you control, outside any source tree or website. Access permissions cannot protect data from other applications running as you.

The installation and report directories must be under your control. On macOS, the installer and writer inspect local directory permissions with a fixed `/bin/ls -ldne .` call. They stop if the check is unavailable or the checked directories have additional access rules. The command receives no session data. Choose an unshared local directory instead of relaxing access controls.

The share action opens a device share sheet or downloads a PNG on request. A PNG can reveal usage patterns and estimates. Never post it without reviewing it. The synthetic player is rebuilt and compared byte for byte in CI. The private generator rejects output under detected Git repositories and the skill directory. These checks cannot prevent manually copying files elsewhere or deliberately bypassing review.
