# Contributing to Codex Wrapped

An especially useful first contribution is a tiny synthetic test showing a count that comes out wrong. Documentation, keyboard navigation, reduced motion, report clarity and accessibility improvements are welcome too.

**Keep personal history out of the project.** Create examples from scratch. Please leave real transcripts, reports, screenshots of personal activity, credentials, project paths, server names and private model IDs out of issues, commits and test output. Follow [the security policy](SECURITY.md) for possible disclosures or unsafe behavior.

## Start a change

1. Check [open issues](https://github.com/Leogy101/codex-wrapped/issues) and [pull requests](https://github.com/Leogy101/codex-wrapped/pulls) for related work. For a new report field or a change in counting rules, explain the intended result with an invented example.
2. Fork the project, clone your fork and create a focused branch from `main`. Use Node.js 24 or 26. The tests require no package installation or account credentials.
3. Add a regression test for any change in behavior. Keep the patch small enough to review independently.
4. Run the checks below and describe the results in your pull request. Mention any platform or browser you could not test.

## Run the checks

Git records your author and committer addresses in each commit. Anyone can collect those fields from public history, patches or workflow metadata. To keep your address private, copy your assigned [GitHub noreply address](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address) from email settings. Set it with `git config --local user.email "YOUR_GITHUB_NOREPLY_ADDRESS"` in this checkout before committing. Verify both fields locally with `git log --format='%ae %ce' origin/main..HEAD` before pushing. Changing the setting does not update old commits. Avoid pasting that output into issues or CI logs.

From the repository root, verify the source inventory and the synthetic demo. Run the full suite with the verification script below.

```sh
node tools/public.mjs --check
node tools/demo.mjs --check
```

If a change affects the public demo, rebuild it with `node tools/demo.mjs` and review the resulting diff. Use only synthetic data in the demo and any media you contribute.

On macOS or Linux, reproduce the CI check in a temporary home. It runs the tests, installs the skill, reads an invented session and its archived copy, verifies the resulting counts and checks that the input files are unchanged. It removes the temporary home on exit.

```sh
bash .github/scripts/verify.sh
```

Run this only on code you trust. An isolated home keeps routine tests away from your installed skill, but it does not sandbox code. Inspect a change before running it locally.

## Find the right place

| Change | Files to start with | What to verify |
| --- | --- | --- |
| New session shape | `scripts/collector.mjs`, `tests/collector.test.mjs` | One small fixture per shape. Avoid reading prompt text for analytics. |
| Token accounting | `scripts/accounting.mjs`, `tests/accounting.test.mjs` | Cover a repeated record and a distinct response with identical usage. Cached and reasoning counts are subsets. |
| Dates and costs | `scripts/periods.mjs`, `scripts/pricing.mjs` | Check time-zone boundaries. Cite the primary pricing source and effective date. Leave unknown rates unpriced. |
| Aggregation and privacy | `scripts/report.mjs`, `tests/report.test.mjs` | Test missing values and use a distinctive fake string to check for leaks in HTML, JSON and card text. |
| Story or cards | `assets/template.html`, `tests/player.test.mjs` | Exercise keyboard, touch, reduced motion, sound, replay and all four card colors. Check a phone-sized display and desktop. |
| Installation | `install.mjs`, `SKILL.md`, `agents/openai.yaml` | Verify a clean install and preserve an existing one. Include every new runtime asset in the installer. |

## Review expectations

- Keep report generation offline and deterministic. Avoid external scripts, remote fonts, telemetry, APIs and writes to the original history.
- For accounting changes, include hand-calculated expected totals and describe how the parser handles partial data. For visual changes, attach evidence created entirely from synthetic inputs. State which interactions you checked in a real browser.
- Run `git diff --check` and review staged filenames and content before pushing. If you used automation, review its output yourself and explain anything you could not verify.
- Contributions are licensed under the project's [MIT license](LICENSE). Preserve Nate Herk's upstream credit and bundled font licenses. Only submit assets you have permission to distribute.

## Before pushing

Keep the author and committer email private using your [GitHub no-reply address](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address). Inspect author metadata locally before pushing. Never dump Git objects, bundles, environment variables or raw scanner output in Actions logs.

`PUBLIC-SHA256SUMS` lists the reviewed files. For an intentional new file, review its path and content, then append its SHA-256 line explicitly. Run `node tools/public.mjs --refresh` after reviewing text changes. Binary replacements require manual inspection and an explicit checksum change. Stage only intended files, including the updated manifest, then run `node tools/public.mjs --staged`. This checks the Git index, including forced additions that bypass ignore rules. CI repeats the check. Avoid deploying or packaging a working directory. Package only the checked commit after reviewing checks and confirming that the Pages directory contains only the generated index.

The security workflow scans fetched history with pinned Gitleaks and TruffleHog tools. External credential verification is disabled. Treat failures as private until reviewed. Never upload a diagnostic dump, Git bundle, report or raw scanner output to a public job. Require passing checks on the exact release commit before tagging. The tag and release triggers repeat verification and cannot prevent a maintainer from publishing manually.
