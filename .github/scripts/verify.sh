#!/usr/bin/env bash
# Run from the repository root on Linux or macOS.
set -euo pipefail
umask 077
sandbox=$(mktemp -d "${TMPDIR:-/tmp}/codex-wrapped-ci.XXXXXXXX")
trap 'rm -rf -- "$sandbox"' EXIT
export HOME="$sandbox/test home"
export CODEX_HOME="$HOME/.codex"
mkdir -p "$CODEX_HOME/sessions" "$CODEX_HOME/archived_sessions"

node --test tests/*.test.mjs
node tools/demo.mjs --check
# Match the one-line install from a clean shallow clone when Git is available.
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git clone --quiet --depth 1 "file://$PWD" "$sandbox/codex-wrapped"
  (cd "$sandbox" && node codex-wrapped/install.mjs)
else
  node install.mjs
fi
skill="$HOME/.agents/skills/codex-wrapped"
cmp SKILL.md "$skill/SKILL.md"
cmp LICENSE "$skill/LICENSE"
cmp agents/openai.yaml "$skill/agents/openai.yaml"

cp -R "$skill" "$sandbox/first install"
if node install.mjs >"$sandbox/reinstall.log" 2>&1; then
  echo 'A second install unexpectedly succeeded.' >&2
  exit 1
fi
grep -q 'Existing installation left untouched.' "$sandbox/reinstall.log"
diff -r "$sandbox/first install" "$skill"

# Exercise the installed package from outside the checkout. A duplicated
# session, the mirror event and cached/reasoning subsets must all count once.
cd "$sandbox"
cat >"$CODEX_HOME/sessions/fixture.jsonl" <<'JSONL'
{"timestamp":"2026-02-01T00:00:00Z","type":"session_meta","payload":{"id":"fixture","source":"cli","cwd":"/example/PRIVATE_FIXTURE_VALUE"}}
{"timestamp":"2026-02-01T00:00:01Z","type":"turn_context","payload":{"turn_id":"one","model":"gpt-5","effort":"high"}}
{"timestamp":"2026-02-01T00:00:02Z","type":"event_msg","payload":{"type":"user_message","message":"PRIVATE_FIXTURE_VALUE"}}
{"timestamp":"2026-02-01T00:00:03Z","type":"token_usage_record","payload":{"turn_id":"one","response_id":"sample","usage":{"input_tokens":40,"cached_input_tokens":12,"output_tokens":11,"reasoning_output_tokens":5,"total_tokens":51}}}
{"timestamp":"2026-02-01T00:00:04Z","type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":40,"cached_input_tokens":12,"output_tokens":11,"reasoning_output_tokens":5,"total_tokens":51}}}}
JSONL
cp "$CODEX_HOME/sessions/fixture.jsonl" "$CODEX_HOME/archived_sessions/copy.jsonl"
cp -R "$CODEX_HOME" original
node "$skill/scripts/wrapped.mjs" --period daily --date 2026-02-01 --timezone UTC --out reports
diff -r original "$CODEX_HOME"
node --input-type=module - reports/*/*.json reports/*/*.html <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const [json, html] = process.argv.slice(2).map(file => readFileSync(file, 'utf8'));
const data = JSON.parse(json);
assert.equal(data.totals.sessions, 1);
assert.equal(data.usage.records, 1);
assert.equal(data.usage.tokens.total, 51);
assert.equal(data.usage.tokens.cached, 12);
assert.equal(data.usage.tokens.reasoning, 5);
assert.doesNotMatch(json + html, /PRIVATE_FIXTURE_VALUE/);
assert.match(html, /connect-src 'none'/);
assert.match(html, /Codex Wrapped/);
console.log('Installed skill, read-only history, deduplication and report privacy checks passed.');
JS
