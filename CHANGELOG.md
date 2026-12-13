# Changelog

## v1.0.0 · Unreleased

First Codex edition, adapted from [Nate Herk’s original project](https://github.com/nateherkai/claude-wrapped/tree/83ac1a55bb032adff4013f70aed72f4f346928f4) under the original MIT license.

### Security

- Keep reports outside Git worktrees and the installation. Restrict report permissions and print relative output paths.
- Reject linked inputs, bound decoded logs and malformed counters, and restrict playback to the static player script.
- Validate a fixed installer inventory and the synthetic demo. Test using isolated copies and an empty profile.

### Added

- A native Codex skill and a standalone Node.js command for local Desktop and CLI session history, including archives and Zstandard-compressed logs.
- Daily, Monday-based weekly, monthly, yearly, all-time and custom date selections with time-zone support.
- Model and reasoning breakdowns, token categories, tools, skill markers, MCP integrations, working-directory activity, context compactions and observed session spans.
- Separate estimates for active time and API-equivalent text-token costs, with coverage and missing-field diagnostics in JSON.
- An offline animated story with a synthesized soundtrack, keyboard and touch controls, a quiz and four PNG card palettes.
- A reproducible [interactive demo](https://leogy101.github.io/codex-wrapped/) built entirely from synthetic events.
- A fresh-install script that tests the checkout, copies only the runtime and licenses and verifies each installed file.

### Accuracy and privacy

- Reconcile response IDs, session copies, forked history, mirror events and cumulative counters before filtering by date. Ambiguous legacy records can still affect counts.
- Keep cached input within input and reasoning within output. Unpriced usage is excluded from cost estimates.
- Keep prompts, paths, commands and private identifiers out of reports. The HTML and JSON still reveal dated activity. Review cards before sharing.
- Test installation, accounting, privacy, static demo generation and browser interactions in CI with synthetic data.

### Known limits

Only readable local logs are represented. A missing marker cannot prove a skill or tool was never used. Working directories can differ from repositories. The activity estimate drops gaps over five minutes. API-equivalent estimates cannot establish actual charges, subscription use or savings.
