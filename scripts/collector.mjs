// Local rollout reader. No database, config, history.jsonl, prompt search or writes.
// Keep only structured telemetry. The resulting labels are INTERNAL identifiers,
// never suitable for rendering without the report's separate allowlist.
import { constants, promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import zlib from 'node:zlib';

const CHUNK = 128 * 1024;
const LINE_LIMIT = 16 * 1024 * 1024;
const flags = constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0);
const label = x => typeof x === 'string' && x.length > 0 && x.length <= 4096 ? x : null;
const object = x => x && typeof x === 'object' && !Array.isArray(x);
const key = x => (label(x) || '').replace(/[_ .-]/g, '').toLowerCase();
const cmp = (a,b) => a < b ? -1 : a > b ? 1 : 0;

function time(value) {
  if (typeof value === 'number') {
    const ms = Math.abs(value) < 1e11 ? value * 1000 : value;
    return Number.isFinite(ms) && Math.abs(ms) < 8.64e15 ? ms : NaN;
  }
  // Never interpret a timestamp implicitly in the machine's current timezone.
  if (!label(value) || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):\d\d/i.test(value)) return NaN;
  // Date.parse silently rolls February 30 into March. Validate only the
  // month-end dates for which that normalization is possible.
  if (value.slice(8,10) > '28') {
    const date = value.slice(0,10);
    const stamp = Date.parse(date);
    if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0,10) !== date) return NaN;
  }
  return Date.parse(/(Z|[+-]\d\d:?\d\d)$/i.test(value) ? value : value + 'Z');
}

function client(meta) {
  const source = key(meta.source), app = key(meta.originator);
  if (meta.source?.subagent || meta.source?.sub_agent || key(meta.thread_source) === 'subagent'
      || source === 'subagent' || meta.parent_thread_id) return 'Subagent';
  if (/^(desktop|codexdesktop(app)?|codexapp|chatgptdesktop)$/.test(source)
      || /^(desktop|codexdesktop(app)?|codexapp|chatgptdesktop)$/.test(app)) return 'Desktop';
  if (/^(cli|exec|codexcli(rs)?|codexexec)$/.test(source)
      || /^(cli|codexcli(rs)?|codexexec)$/.test(app)) return 'CLI';
  return (source && source !== 'unknown') || (app && app !== 'unknown') ? 'Other' : 'Unknown';
}

async function discover(dir, archived, files, quality, root = true) {
  try {
    const st = await fs.lstat(dir);
    if (st.isSymbolicLink()) { quality.symlinks++; return; }
    if (!st.isDirectory()) { quality.unreadable++; return; }
    const entries = await fs.readdir(dir, {withFileTypes:true});
    for (const ent of entries) {
      const file = path.join(dir, ent.name);
      if (ent.isSymbolicLink()) quality.symlinks++;
      else if (ent.isDirectory()) await discover(file, archived, files, quality, false);
      else if (ent.isFile() && /\.jsonl(?:\.zst)?$/i.test(ent.name)) {
        const compressed = /\.zst$/i.test(ent.name);
        quality.files++;
        if (compressed) {
          quality.compressed++;
          if (!zlib.createZstdDecompress) { quality.unsupportedCompression++; continue; }
        }
        files.push({file, archived, compressed});
      }
    }
  } catch (err) {
    if (!root || err.code !== 'ENOENT') quality.unreadable++;
  }
}

// Read through the same descriptor used to check type, inode and snapshot length.
// On live files a partial final JSON record is skipped. Later appends wait for the
// next report. Split on bytes to avoid corrupting a UTF-8 split between chunks.
async function lines(file, onLine) {
  const handle = await fs.open(file.file, flags);
  let input, stream;
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw Error('Invalid rollout');
    file.snapshot ??= stat;
    if (stat.dev !== file.snapshot.dev || stat.ino !== file.snapshot.ino
      || stat.size < file.snapshot.size) throw Error('Rollout changed');
    if (!file.snapshot.size) return;
    input = handle.createReadStream({end:file.snapshot.size - 1, highWaterMark:CHUNK});
    stream = input;
    if (file.compressed) {
      stream = zlib.createZstdDecompress({chunkSize:CHUNK,
        params:{[zlib.constants.ZSTD_d_windowLogMax]:27}});
      input.on('error', err => stream.destroy(err)).pipe(stream);
    }
    let parts = [], size = 0;
    for await (const chunk of stream) {
      for (let start = 0; start < chunk.length;) {
        const nl = chunk.indexOf(10, start);
        const data = chunk.subarray(start, nl < 0 ? chunk.length : nl);
        size += data.length;
        if (nl < 0) {
          if (size <= LINE_LIMIT) parts.push(data);
          break;
        }
        const line = size > LINE_LIMIT ? null : parts.length ? Buffer.concat([...parts, data], size) : data;
        if (onLine(line) === false) return;
        start = nl + 1;
        size = 0;
        parts = [];
      }
    }
    if (size) onLine(size > LINE_LIMIT ? null : Buffer.concat(parts, size));
  } finally {
    stream?.destroy();
    input?.destroy();
    await handle.close();
  }
}

// Session IDs, not filenames, identify live/archive snapshots. Inspect only
// the header of normal rollouts. For headerless exports use a filename UUID
// or a content fingerprint so unrelated same-named files cannot be conflated.
async function header(file) {
  const hash = createHash('sha256');
  let meta;
  await lines(file, line => {
    if (!line?.length) return;
    let row;
    try { row = JSON.parse(line.toString('utf8')); } catch { return; }
    if (row?.type === 'session_meta' && object(row.payload)) {
      const p = row.payload;
      const id = label(p.id) || label(p.thread_id) || label(p.session_id);
      if (id) {
        const start = time(p.timestamp);
        meta = {
          id, source:client(p), project:label(p.cwd), model:label(p.model),
          effort:label(p.effort) || label(p.reasoning_effort),
          fork:label(p.forked_from_id) || label(p.parent_thread_id)
            || label(p.source?.subagent?.thread_spawn?.parent_thread_id)
            || label(p.source?.sub_agent?.thread_spawn?.parent_thread_id),
          start:Number.isFinite(start) ? start : time(row.timestamp),
          ordinal:Number.isSafeInteger(p.subagent_history_start_ordinal) ? p.subagent_history_start_ordinal : 0,
        };
        return false;
      }
    }
    hash.update(line).update('\n');
  });
  if (meta) return meta;
  const uuid = path.basename(file.file).match(/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/i)?.[0];
  return {id:uuid || 'anonymous-' + hash.digest('hex'), source:'Unknown', fork:null, ordinal:0};
}

function usage(x) {
  if (!object(x)) return null;
  const result = {};
  for (const k of ['input_tokens','cached_input_tokens','output_tokens','reasoning_output_tokens',
    'total_tokens','cache_write_input_tokens','reasoning_tokens','cache_read_input_tokens']) {
    if (typeof x[k] === 'number') result[k] = x[k];
  }
  if (typeof x.input_tokens_details?.cached_tokens === 'number')
    result.cached_input_tokens ??= x.input_tokens_details.cached_tokens;
  if (typeof x.output_tokens_details?.reasoning_tokens === 'number')
    result.reasoning_output_tokens ??= x.output_tokens_details.reasoning_tokens;
  result.reasoning_output_tokens ??= result.reasoning_tokens;
  result.cached_input_tokens ??= result.cache_read_input_tokens;
  return result;
}

function tokenInfo(p) {
  return {
    model:label(p.model), response_id:label(p.response_id), turn_id:label(p.turn_id),
    thread_id:label(p.thread_id), session_id:label(p.session_id),
    model_context_window:typeof p.model_context_window === 'number' ? p.model_context_window : null,
    usage:usage(p.usage), thread_token_usage:usage(p.thread_token_usage), turn_token_usage:usage(p.turn_token_usage),
    total_token_usage:usage(p.total_token_usage), last_token_usage:usage(p.last_token_usage),
  };
}

// Deliberately ignore free text, shell commands and requested skill names in
// ordinary prompts. Only the skill envelope installed by the client qualifies.
function injectedSkill(text) {
  if (typeof text !== 'string' || !/^\s*<skill>/.test(text)) return null;
  const match = text.match(/^\s*<skill>\s*<name>([^<]{1,256})<\/name>\s*<path>[^<]*SKILL\.md<\/path>/i);
  return match && /<\/skill>\s*$/i.test(text) ? label(match[1]) : null;
}

function skillTool(name, ns, args) {
  const id = key((ns || '') + name);
  if (!['skill','useskill','invokeskill','skillsread','readskill','loadskill'].includes(id)
      && !['skillsread','readskill'].includes(key(name))) return null;
  if (typeof args === 'string' && args.length < 65536) {
    try { args = JSON.parse(args); } catch { return null; }
  }
  if (!object(args) || args.cursor || args.resource) return null;
  return label(args.skill) || label(args.name) || label(args.package);
}

// A completed, single-file read is observable even where no separate skill
// event exists. Never scan script bodies, descriptions, outputs or prompts.
function directSkillRead(item) {
  if (item.exit_code !== 0 || !Array.isArray(item.command)) return null;
  const argv = item.command;
  let file;
  if (argv.length === 2 && /^(?:\/bin\/)?cat$/.test(label(argv[0]) || '')) {
    file = label(argv[1]);
  } else if (argv.length === 3 && /^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh$/.test(label(argv[0]) || '')
      && ['-c','-lc'].includes(argv[1])) {
    const match = (label(argv[2]) || '').match(/^\s*(?:\/bin\/)?cat\s+(?:--\s+)?(?:"([^"]+)"|'([^']+)'|([^\s'"]+))\s*$/);
    file = match && (match[1] || match[2] || match[3]);
  }
  if (!file || /[;&|<>$`*?\r\n]/.test(file)) return null;
  return file.match(/(?:^|\/)skills\/(?:[^/]+\/)*([^/]{1,256})\/SKILL\.md$/)?.[1] || null;
}

const calls = new Map(Object.entries({
  functioncall:'tool', customtoolcall:'tool', toolcall:'tool', localshellcall:'shell',
  websearchcall:'web_search', websearch:'web_search', imagegenerationcall:'image_generation',
  imagegeneration:'image_generation', computercall:'computer', mcptoolcall:'mcp',
  dynamictoolcall:'tool', toolsearchcall:'tool_search_call', commandexecution:'exec_command', execcommand:'exec_command',
  patchapply:'apply_patch', filechange:'apply_patch', imageview:'view_image', collabagenttoolcall:'agent',
}));

function normalizeTool(p, fallback) {
  const ns = label(p.namespace);
  const name = label(p.name) || label(p.tool) || label(p.invocation?.tool) || fallback;
  const mcp = /^mcp__([^_].*?)__/.exec(name);
  const server = label(p.server) || label(p.server_name) || label(p.invocation?.server)
    || (ns?.startsWith('mcp__') ? label(ns.slice(5)) : null) || mcp?.[1]
    || (fallback === 'mcp' || name.startsWith('mcp__') ? 'unknown' : null);
  return {name, server, skill:skillTool(name, ns, p.arguments || p.input)};
}

async function readSession(file, meta, parentTurns) {
  const quality = {malformed:0, oversized:0, inherited:0};
  const {id, source, fork} = meta;
  const events = [], tokens = [], turns = new Map(), callIds = new Map(), skills = new Set();
  const prompts = new Map(), compactions = new Map();
  let project = meta.project, model = meta.model, effort = meta.effort;
  let ordinal = 0, turn = null, generation = 0, firstMeta = true, awaitingContext = false;
  const row = (ts, type) => ({ts, type, model, effort, turn, project});
  function markSkill(ts, name) {
    if (!name) return;
    const identity = JSON.stringify([turn ?? generation, name]);
    if (skills.has(identity)) return;
    skills.add(identity);
    events.push({...row(ts,'skill'), name});
  }
  function marker(map, ts, type, channel, eventId) {
    const bucket = turn ?? generation;
    if (!map.has(bucket)) map.set(bucket,new Map());
    const channels = map.get(bucket);
    if (!channels.has(channel)) channels.set(channel,new Map());
    const group = channels.get(channel);
    if (eventId == null || !group.has(eventId)) group.set(eventId ?? Symbol(), row(ts,type));
  }
  await lines(file, line => {
    const index = ordinal++;
    if (line === null) { quality.oversized++; return; }
    if (!line.length) return;
    let entry;
    try { entry = JSON.parse(line.toString('utf8')); }
    catch { quality.malformed++; return; }
    if (!object(entry) || !object(entry.payload) || !label(entry.type)) {
      quality.malformed++; return;
    }
    const p = entry.payload;
    if (entry.type === 'session_meta') {
      if (firstMeta && Number.isFinite(meta.start)) events.push(row(meta.start, 'activity'));
      firstMeta = false;
      return;
    }
    // Subagents can contain a serialized copy of the parent's history, with
    // fresh timestamps. Codex records the first non-inherited rollout ordinal.
    const ts = time(entry.timestamp ?? p.timestamp);
    if (!Number.isFinite(ts)) { quality.malformed++; return; }
    const k = key(p.type || entry.type), outer = key(entry.type);
    const turnId = label(p.turn_id) || label(p.turnId);
    const started = k === 'taskstarted' || k === 'turnstarted';
    const context = outer === 'turncontext';
    const previousTurn = turn;
    if (started || context) turn = turnId || (context && awaitingContext ? previousTurn : null);
    if (index < meta.ordinal || (fork && (ts < meta.start || parentTurns?.has(turnId || turn)))) {
      quality.inherited++;
      return;
    }
    if (started || context) {
      const continuing = context && (awaitingContext || (turn && turn === previousTurn));
      if (!continuing) generation++;
      else if (turn && !previousTurn && turns.has(generation)) {
        // A few clients supply the turn ID only on the context following task_started.
        const pending = turns.get(generation);
        turns.delete(generation);
        turns.set(turn,pending);
        pending.turn = turn;
      }
      awaitingContext = started;
      project = label(p.cwd) || project;
      const settings = p.collaboration_mode?.settings;
      const nextModel = label(p.model) || label(settings?.model);
      const nextEffort = label(p.effort) || label(p.reasoning_effort)
        || label(p.reasoning?.effort) || label(settings?.reasoning_effort);
      model = nextModel || (continuing ? model : meta.model) || null;
      effort = nextEffort || (continuing ? effort : meta.effort) || null;
      const bucket = turn ?? generation;
      if (!turns.has(bucket)) {
        const rec = row(ts,'turn');
        turns.set(bucket,rec);
        events.push(rec);
      } else if (outer === 'turncontext') {
        Object.assign(turns.get(bucket),{model,effort,project});
        events.push(row(ts,'activity'));
      }
      return;
    }
    if (k === 'tokencount' || k === 'tokenusage' || k === 'tokenusagerecord') {
      const raw = object(p.info) ? p.info : p;
      if (k === 'tokencount' && !raw.last_token_usage && !raw.total_token_usage) return;
      const info = tokenInfo(raw);
      info.response_id ??= label(p.response_id);
      if (info.thread_id && info.thread_id === fork) { quality.inherited++; return; }
      const token = row(ts,k === 'tokencount' ? 'token_count' : 'token_usage');
      token.turn = info.turn_id || turnId || turn;
      token.model = info.model || label(p.model) || model;
      token.effort = label(p.effort) || label(p.reasoning_effort) || effort;
      tokens.push({...token, session:id, fork, info, generation});
      return;
    }
    const completed = k === 'itemcompleted' && object(p.item);
    const item = completed ? p.item : p;
    const kind = key(item.type || entry.type);
    const eventId = label(item.call_id) || label(item.id) || label(item.item_id);
    if (outer === 'compacted' || kind === 'contextcompacted' || kind === 'contextcompaction'
        || kind === 'compaction' || kind === 'compacted') {
      marker(compactions,ts,'compaction',outer === 'compacted' ? 0 : completed ? 2 : 1,
        label(item.compaction_response_id) || label(item.window_id) || eventId);
      return;
    }
    if (kind === 'usermessage') {
      marker(prompts,ts,'prompt',completed ? 1 : 0,eventId);
      return;
    }
    if (outer === 'responseitem' && kind === 'message' && ['user','developer'].includes(p.role)) {
      const content = Array.isArray(p.content) ? p.content : [p.content];
      let isPrompt = false;
      for (const part of content) {
        const text = typeof part === 'string' ? part : part?.text;
        const name = injectedSkill(text);
        if (name) markSkill(ts,name);
        else if (p.role === 'user' && typeof text === 'string' && text.trim() &&
            !/^\s*(?:<(?:environment_context|turn_aborted|subagent_notification|user_instructions|permissions|skill|skills|collaboration_mode|app-context|in-app-browser-context|send_user_message_question_reply)\b|# AGENTS\.md instructions for )/i.test(text))
          isPrompt = true;
      }
      if (isPrompt) marker(prompts,ts,'prompt',2,eventId);
      return;
    }
    if (['skillinvoked','skillactivated','skillinvocation','skillused','skillloaded','skill'].includes(kind)) {
      markSkill(ts,label(item.skill_name) || label(item.name) || label(item.skill) || label(item.skill?.name));
      return;
    }
    const call = calls.get(kind.replace(/(?:begin|end|started|completed)$/, ''));
    if (call && (outer === 'responseitem' || completed || outer === 'eventmsg' || outer === 'toolcall')) {
      const {name,server,skill} = normalizeTool(item,call);
      const prior = eventId && callIds.get(eventId);
      if (prior) {
        if (server && !prior.server) prior.server = server;
        if (name && prior.name === 'tool') prior.name = name;
        events.push(row(ts,'activity'));
      } else if (eventId || !/(?:end|completed)$/.test(kind)) {
        const tool = {...row(ts,'tool'), name, server};
        events.push(tool);
        if (eventId) callIds.set(eventId,tool);
      }
      if (skill) markSkill(ts,skill);
      if (completed && kind === 'commandexecution') markSkill(ts,directSkillRead(item));
      return;
    }
    // Deduplicate dense adjacent activity without losing interval endpoints.
    if (outer === 'responseitem' || outer === 'eventmsg') {
      if (events.at(-1)?.ts !== ts) events.push(row(ts,'activity'));
    }
  });
  for (const groups of [prompts,compactions]) {
    for (const channels of groups.values()) {
      const selected = channels.get(0) || channels.get(1) || channels.get(2);
      for (const event of selected.values()) events.push(event);
    }
  }
  events.sort((a,b) => a.ts - b.ts);
  return {session:{id,source,fork,archived:file.archived,events,tokens}, quality, ordinal,
    turnIds:new Set([...turns.keys()].filter(x => typeof x === 'string'))};
}

// Supply a visitor to bound memory by one session (including any duplicate
// candidate). Otherwise collect an array for small consumers and tests.
export async function collect(home, visit) {
  const files = [], sessions = [], groups = new Map(), parents = new Set();
  const quality = {files:0, compressed:0, unreadable:0, unsupportedCompression:0,
    malformed:0, oversized:0, duplicates:0, inherited:0, symlinks:0};
  await discover(path.join(home,'sessions'),false,files,quality);
  await discover(path.join(home,'archived_sessions'),true,files,quality);
  files.sort((a,b) => cmp(path.basename(a.file),path.basename(b.file))
    || Number(a.archived) - Number(b.archived) || cmp(a.file,b.file));
  for (const file of files) {
    try {
      const meta = await header(file);
      if (meta.fork) parents.add(meta.fork);
      if (!groups.has(meta.id)) groups.set(meta.id, []);
      groups.get(meta.id).push({file,meta});
    } catch { quality.unreadable++; }
  }
  const turnsById = new Map();
  async function consume(id) {
    const group = groups.get(id);
    if (!group) return;
    groups.delete(id);
    let best;
    for (const {file,meta} of group) {
      if (meta.fork) await consume(meta.fork);
      let current;
      try { current = await readSession(file,meta,turnsById.get(meta.fork)); }
      catch { quality.unreadable++; continue; }
      // Prefer the most complete snapshot, then the live file on ties.
      current.score = current.ordinal - current.quality.malformed - current.quality.oversized;
      if (best) quality.duplicates++;
      if (!best || current.score > best.score
        || (current.score === best.score && best.session.archived && !file.archived)) best = current;
    }
    if (!best) return;
    if (parents.has(id)) turnsById.set(id,best.turnIds);
    for (const [k,n] of Object.entries(best.quality)) quality[k] += n;
    if (visit) await visit(best.session);
    else sessions.push(best.session);
  }
  for (const id of groups.keys()) await consume(id);
  return {sessions,quality};
}
