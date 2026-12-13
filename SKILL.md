---
name: codex-wrapped
description: "Create a local Codex Wrapped recap from Codex Desktop and CLI sessions, including archives. Use for daily, weekly, monthly, yearly, all-time or custom-date summaries of models, reasoning levels, token usage, tool calls, skill loads, MCP integrations, projects, compactions, duration and estimated API-equivalent costs, with an interactive story and PNG share cards."
---

# Codex Wrapped

Generate an offline, aggregate-only story. Keep the original history read-only. Never send session data or reports to a service. Run the bundled parser directly without reading raw transcripts into the conversation.

## Generate

1. Use Node.js 24 or newer. Check `node --version`. No packages, account credentials or paid services are required.
2. Resolve the script relative to this SKILL.md. In a writable local folder outside source history, run the command below. Use the actual skill path if this copy is installed elsewhere. Choose a local output directory outside any published project and exclude reports from version control.

   ```sh
   node "$HOME/.agents/skills/codex-wrapped/scripts/wrapped.mjs" --period yearly
   ```

3. Replace the period selector to match the request. Use the current calendar year by default. Use the system time zone unless the user specifies another, for example `--timezone America/Chicago`. For a previous period, set `--date` to a day within it. Weeks start Monday. Date ranges include both endpoints.

   | Requested report | Selector |
   | --- | --- |
   | Today | `--period daily` |
   | A week | `--period weekly --date 2026-12-09` |
   | A month | `--period monthly --date 2026-11-01` |
   | A year | `--year 2026` |
   | All available activity | `--period all-time` |
   | Specific dates | `--from 2026-10-01 --to 2026-10-21` |

   One range bound may be omitted. Use range flags on their own. Respect `CODEX_HOME` or use `~/.codex`. Only pass `--home` for a different user-specified Codex home. Both `sessions` and `archived_sessions` are included automatically, including compressed rollouts.

4. Wait for completion. A large archive may take several minutes because earlier counters are needed even for a single day. Resolve the two printed relative paths under `~/.local/share/codex-wrapped/reports/` or the explicitly selected private output root. Never choose a Git repository, synced folder, website, temporary public directory or linked destination. Return only local links to the user and explain which path holds the private recap. Explain missing data or partial coverage. For no matching history, report that fact without generating sample figures.

## Present

Open the HTML locally. Select **Let's go** to start the soundtrack. Use left and right arrows or tap, hold to pause, P to pause or resume, M to mute, End for the share card and Home to replay. Pick a color and **Save image** for a 1080 × 1920 PNG. Let the user decide whether to share it. Never post or upload anything automatically.

Distinguish recorded counts and observed spans from estimated active time, playful personality labels and hypothetical API pricing. Treat unknown prices and missing fields as unavailable. A partial estimate excludes unpriced usage. Never describe the estimate as a bill, subscription usage, money saved or a percentile. Cached tokens are part of input and reasoning tokens are part of output.

Keep project, skill and MCP identities hidden. Never add prompt excerpts, file paths, private labels, tool arguments or credentials to the presentation. The story and JSON contain aggregate activity including dates and costs. Recommend the PNG when the user wants a smaller disclosure.
