<p align="center">
  <a href="https://leogy101.github.io/codex-wrapped/"><img src="media/social.jpg" width="860" alt="Codex Wrapped — play the synthetic demo"></a>
</p>

# Codex Wrapped

**Turn your Codex Desktop and CLI history into a story you can play offline.** See which models you used, where the tokens went and when you did your busiest work. Guess your session count, turn up the soundtrack and pick a color for your share card.

[**Play the interactive demo →**](https://leogy101.github.io/codex-wrapped/) · [Install](#install) · [How counts work](#how-to-read-the-numbers) · [Contribute](CONTRIBUTING.md)

[![CI](https://github.com/Leogy101/codex-wrapped/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Leogy101/codex-wrapped/actions/workflows/ci.yml) · [MIT](LICENSE) · Node.js 24+ · No runtime dependencies

The demo uses a fictional year of activity. It runs without a login or a session upload. Every image and animation below comes from the synthetic demo.

## Install

For a fresh install on macOS or Linux, use Git and Node.js 24 or newer. Run this in a folder that doesn't already contain a `codex-wrapped` checkout.

```sh
git clone --depth 1 https://github.com/Leogy101/codex-wrapped.git && node codex-wrapped/install.mjs
```

The [installer](install.mjs) runs the test suite before copying the skill into `~/.agents/skills/codex-wrapped/`. It verifies each installed file and refuses to overwrite an existing installation. No package install, API key or administrator access is required.

In a new Codex conversation, try this prompt.

> Use $codex-wrapped to show me last week. Save the report in a private local folder.

You can also run the generator directly from a private working directory.

```sh
node ~/.agents/skills/codex-wrapped/scripts/wrapped.mjs --period weekly
```

Open the HTML in a local browser. The two printed paths are relative to the output folder. The JSON next to it contains the underlying counts and coverage. Each run creates a separate directory under `~/.local/share/codex-wrapped/reports/` unless you set `--out`. Use a private, unsynced folder. The generator refuses Git working trees, linked destinations and session directories.

<details>
<summary>Try it without installing, update or remove the skill</summary>

After cloning, use `node codex-wrapped/scripts/wrapped.mjs --period yearly` from the parent folder. For an update, move the previous skill directory outside the skills folder as a backup, review the new checkout and run its installer. To uninstall, move the installed directory out of `~/.agents/skills/`. Reports and history live separately.

If no sessions appear, check `CODEX_HOME` and the selected dates. The skill can read only history available on the computer where it runs. An installation in a remote environment cannot see a separate Mac's local history.

</details>

## Inside the story

<p align="center">
  <img width="32%" src="media/story.gif" alt="Synthetic demo moving from an activity calendar through a token breakdown to a personality card">
  <img width="32%" src="media/model.jpg" alt="Model breakdown in the demo">
  <img width="32%" src="media/cards.gif" alt="Summary card cycling through four color palettes">
</p>

| Explore | What you can check |
| --- | --- |
| Activity | Active and archived sessions, prompts, turns, busiest days and hours, anonymized working directories and context compactions |
| Models | Model usage, reasoning settings and recorded input, cached input, cache writes, output and reasoning tokens |
| Tools | Tool calls, skill-load markers and Model Context Protocol (MCP) calls by anonymized integration |
| Time and cost | Observed session spans, estimated active time and estimated API-equivalent token cost with price coverage |
| Share cards | Four palettes, an optional device share sheet and 1080 × 1920 PNG exports |

<p align="center">
  <img width="32%" src="media/days.jpg" alt="Synthetic calendar with darker squares for busier days">
  <img width="32%" src="media/receipts.jpg" alt="Synthetic input, output, cache and reasoning counts">
  <img width="32%" src="media/tools.jpg" alt="Tool rankings from fictional sessions">
</p>

Select **Let's go** to start a personal recap. Tap either side or use **← →**. Press **P** to pause, hold on touch, **M** to mute, **End** for cards and **Home** to replay. **Save image** downloads the selected PNG. **Share** uses the device share sheet when supported and falls back to a download.

## Privacy

The local generator reads session logs without modifying them. No uploads, remote fonts, analytics or model calls are built into the generator or the offline recap. The same inputs, time zone, date range and software produce identical HTML and JSON. Audio and rendering can vary by device.

Raw prompt text, commands, arguments, credentials, paths, custom model IDs, session IDs and private project, skill and server names stay out of the report. Numbered aliases are scoped to one report. **Keep the HTML and JSON private.** Both contain dated activity and estimates. Review the card before sharing it. For a suspected disclosure, follow the [security policy](SECURITY.md).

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

Use `--date YYYY-MM-DD` to choose a day inside a calendar period. Add `--timezone America/Chicago` to override the computer's time zone and `--out DIR` to choose a local output root. `--home DIR` overrides `CODEX_HOME` or the default `~/.codex`. The generator never opens a browser automatically. Use the real path of your Codex home. Linked files and directories are skipped. Linux needs an ordinary mounted procfs to check file descriptors.

The reader caps each file at 1 GiB stored or decoded, 250,000 rows and 16 MiB per line. Zstandard expansion is also limited to 32 MiB plus 512 times the compressed size. Nesting and structural limits reject unusually complex records. Look at coverage diagnostics if a report seems incomplete. Avoid pointing it at unbounded collections of untrusted files.

## How to read the numbers

For example, a response with 1,000 input tokens (600 cached) and 200 output tokens (50 reasoning) contributes **1,200 total tokens**. Seeing that same response in a second usage notification should add zero.

- **Coverage.** Recursively scans regular JSONL and Zstandard-compressed JSONL files under `sessions/` and `archived_sessions/`. Active means stored outside the archive. Each file is read to its initial byte length. Symlinks, invalid records and lines over 16 MiB are skipped and counted. A long run can include snapshots taken at slightly different times. Deleted, remote-only and unrecorded activity cannot be recovered.
- **Identity.** The most complete readable copy of each session wins, with active winning ties. Fork boundaries, inherited turns, and response IDs guard against replays. Separate subagent sessions count separately. Generic editor or integration metadata can appear as Other. No authentication files, databases or project files are required.
- **Token accounting.** Prefer recorded response usage. Pair older token-count notifications with modern records, suppress repeated snapshots and derive deltas for cumulative-only logs before filtering by event time. Cached reads and writes belong to input. Reasoning belongs to output. Never sum these subsets again. A legacy first cumulative-only observation is assigned to its timestamp unless identified as a fork baseline. When legacy records have no counter or response ID, indistinguishable consecutive repeats can be collapsed with a warning. Resets, missing identifiers and truncated histories can limit attribution. Scan warnings cover the entire source history. Per-field statuses distinguish observed subtotals from missing values.
- **Activity.** Recorded turns and response usage records are different units. Model and effort settings can change inside a session. Projects group working directories. Client markers, matching call IDs and skill-load markers avoid counting common mirror events twice. Distinct nested tool invocations count separately. MCP calls are a subset of tools. A skill load indicates an observed skill marker or a recognized direct read of a skill file, once per skill per turn. It cannot prove successful execution. Zero markers can reflect unavailable telemetry. Compaction counts are recorded events only.
- **Time.** Observed session spans include idle time between the first and last distinct timestamps inside the selection. Estimated active time merges overlapping intervals and discards gaps over five minutes. An isolated timestamp provides no duration. Busiest day and clock use prompt counts. Calendars show at most the latest 12 months, with totals covering the entire selection.
- **API equivalent.** The offline rate snapshot in [pricing.mjs](scripts/pricing.mjs) estimates standard text-token costs using [published prices](https://developers.openai.com/api/docs/pricing/) and model sheets. It omits unknown prices, tool fees, discounts and special service tiers. The JSON records the snapshot date, assumptions and coverage. This comparison says nothing about actual charges, subscription limits or savings.

## Contribute

Found a count that looks off? A small, invented sequence of events and the expected total make a useful [bug report](https://github.com/Leogy101/codex-wrapped/issues/new/choose). Please leave real logs and reports out of issues and pull requests.

```sh
node tools/public.mjs --check
node tools/demo.mjs --check
bash .github/scripts/verify.sh
```

The last command exercises installation and report generation in a temporary home using synthetic history. See the [contribution guide](CONTRIBUTING.md), [CI workflow](.github/workflows/ci.yml) and [changelog](CHANGELOG.md).

## Credits

Adapted from [Nate Herk’s Claude Wrapped](https://github.com/nateherkai/claude-wrapped/tree/83ac1a55bb032adff4013f70aed72f4f346928f4). The original MIT copyright and permission notice are preserved in [LICENSE](LICENSE) and the generated page. This independent adaptation omits the original branding, logos and promotional images.

The bundled [Bricolage Grotesque](assets/display-OFL.txt) and [JetBrains Mono](assets/mono-OFL.txt) variable fonts retain their SIL Open Font License notices. They are embedded unmodified from the [Google Fonts repository](https://github.com/google/fonts).
