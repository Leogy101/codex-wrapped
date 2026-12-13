# Codex Wrapped

Turn local Codex Desktop and CLI history into an interactive story. The offline HTML includes a synthesized soundtrack, animated calendars, a quiz, model and reasoning breakdowns, tool rankings and four 1080 × 1920 share-card palettes. The companion JSON contains exact counts, field coverage and methodology.

## Install

Use Node.js 24 or later. The skill has no npm dependencies. For a new install on macOS or Linux, run the following in a folder where you keep source code.

```sh
git clone https://github.com/Leogy101/codex-wrapped.git
cd codex-wrapped
node --test tests/*.test.mjs
```

Once the tests pass, install a fresh copy with `node install.mjs`. The installer runs the tests again, copies only the runtime, metadata and licenses into `~/.agents/skills/codex-wrapped/` and verifies every file. It refuses to overwrite an existing installation. No administrator access is needed.

Ask Codex to “Use $codex-wrapped for last week” or run the generator directly from a private, writable working directory.

```sh
node ~/.agents/skills/codex-wrapped/scripts/wrapped.mjs --period weekly
```

The command prints two paths under `./codex-wrapped-reports/`. Each run gets a new directory. Open the HTML in a local browser. Click **Let's go** for music, tap either side or press the arrow keys to move, P to pause, M to mute, End to skip to cards, and Home to replay. The share button invokes the device’s share sheet with the PNG or falls back to a download.

## Report dates

| Selector | Coverage |
| --- | --- |
| `--period daily` | Today |
| `--period weekly` | Monday through Sunday |
| `--period monthly` | Current calendar month |
| `--period yearly` | Current calendar year, the default |
| `--year 2026` | Specified year |
| `--period all-time` | All readable logs |
| `--from 2026-01-15 --to 2026-02-14` | Inclusive dates, either bound optional |

Use `--date YYYY-MM-DD` to choose a day inside a calendar period. Add `--timezone America/Chicago` to override the computer's time zone and `--out DIR` to choose a local output root. `--home DIR` overrides `CODEX_HOME` or the default `~/.codex`. The generator never opens a browser automatically.

## How to read the numbers

- **Coverage.** Recursively scans regular JSONL and Zstandard-compressed JSONL files under `sessions/` and `archived_sessions/`. Active means stored outside the archive. Each file is read to its initial byte length. Symlinks, invalid records and lines over 16 MiB are skipped and counted. A long run can include snapshots taken at slightly different times. Deleted, remote-only and unrecorded activity cannot be recovered.
- **Identity.** The most complete readable copy of each session wins, with active winning ties. Fork boundaries, inherited turns, and response IDs guard against replays. Separate subagent sessions count separately. Generic editor or integration metadata can appear as Other. No authentication files, databases or project files are required.
- **Token accounting.** Prefer recorded response usage. Pair older token-count notifications with modern records, suppress repeated snapshots and derive deltas for cumulative-only logs before filtering by event time. Cached reads and writes belong to input. Reasoning belongs to output. Never sum these subsets again. A legacy first cumulative-only observation is assigned to its timestamp unless identified as a fork baseline. Missing identifiers, resets, truncated histories or counter disagreements can limit attribution. Scan warnings cover the entire source history. Per-field statuses distinguish observed subtotals from missing values.
- **Activity.** Recorded turns and response usage records are different units. Model and effort settings can change inside a session. Projects group working directories. Client markers, matching call IDs and skill-load markers avoid counting common mirror events twice. Distinct nested tool invocations count separately. MCP calls are a subset of tools. A skill load indicates an observed skill marker or a recognized direct read of a skill file, once per skill per turn. It cannot prove successful execution. Zero markers can reflect unavailable telemetry. Compaction counts are recorded events only.
- **Time.** Observed session spans include idle time between the first and last distinct timestamps inside the selection. Estimated active time merges overlapping intervals and discards gaps over five minutes. An isolated timestamp provides no duration. Busiest day and clock use prompt counts. Calendars show at most the latest 12 months, with totals covering the entire selection.
- **API equivalent.** The offline rate snapshot in [pricing.mjs](scripts/pricing.mjs) estimates standard text-token costs using [published prices](https://developers.openai.com/api/docs/pricing/) and model sheets. It omits unknown prices, tool fees, discounts and special service tiers. The JSON records the snapshot date, assumptions and coverage. This comparison says nothing about actual charges, subscription limits or savings.

## Privacy

The story, PNG and JSON use aggregate data. No prompt text, commands, arguments, credentials, paths, custom model IDs, session IDs, raw skill names, server names or project names are emitted. Numbered aliases are scoped to one report. The story and JSON contain dated activity, pricing estimates and model usage. Review even the smaller card before sharing. Keep reports out of public folders and version control.

Processing uses no network calls, external fonts or telemetry. The report embeds its own fonts, audio code and licenses. The same history, date selection, time zone and software yield identical HTML and JSON content. Rendering and synthesized audio can vary by device.

## Credits

Adapted from [Nate Herk’s original project](https://github.com/nateherkai/claude-wrapped/tree/83ac1a55bb032adff4013f70aed72f4f346928f4). The original MIT copyright and permission notice are preserved in [LICENSE](LICENSE) and the generated page. This independent adaptation omits the original branding, logos and promotional images.

The bundled [Bricolage Grotesque](assets/display-OFL.txt) and [JetBrains Mono](assets/mono-OFL.txt) variable fonts retain their SIL Open Font License notices. They are embedded unmodified from the [Google Fonts repository](https://github.com/google/fonts).
