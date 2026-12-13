// Only aggregates and closed sets of labels may cross the report boundary.
// In particular, never serialize a session, a row or even a raw grouping key.
import { collect } from './collector.mjs';
import { reconcile } from './accounting.mjs';
import { clockFor } from './periods.mjs';
import { estimate, modelLabel } from './pricing.mjs';

const fields = ['input', 'cached', 'write', 'output', 'reasoning', 'total'];
// The reader can collect additional diagnostics without silently releasing
// paths, error text or other private information in the report.
const scanFields = ['files','compressed','unreadable','unsupportedCompression',
  'malformed','oversized','duplicates','inherited','symlinks'];
const efforts = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']);
const sources = new Set(['Desktop', 'CLI', 'Subagent', 'Other']);
const tools = new Map(Object.entries({
  exec_command:'Shell', shell:'Shell', shell_command:'Shell', local_shell:'Shell',
  write_stdin:'Terminal input', apply_patch:'Edits', exec:'Code runner',
  web_search:'Web search', web_search_call:'Web search', view_image:'Images',
  image_gen:'Images', image_generation_call:'Images', update_plan:'Planning',
  request_user_input:'Questions', request_user_input_async:'Questions',
  spawn_agent:'Subagents', send_message:'Subagents', wait_agent:'Subagents',
  close_agent:'Subagents', list_agents:'Subagents', followup_task:'Subagents',
  read_file:'Read files', list_dir:'List files', grep_files:'Search files',
  list_mcp_resources:'MCP discovery', list_mcp_resource_templates:'MCP discovery',
  read_mcp_resource:'MCP resources', tool_search:'Tool discovery', tool_search_call:'Tool discovery'
}));
const increment = (map, key) => map.set(key, (map.get(key) || 0) + 1);
const rank = (map, alias) => Array.from(map).sort((a,b) => b[1] - a[1])
  .map(([key, count], i) => ({name: alias ? alias + ' ' + (i+1) : key, count}));
const group = (map, key, init) => {
  if (!map.has(key)) map.set(key, init());
  return map.get(key);
};
const modelOf = raw => modelLabel(raw) || (raw ? 'Other model' : 'Unavailable');
const effortOf = raw => {
  const key = typeof raw === 'string' ? raw.toLowerCase().replace('x-high','xhigh') : '';
  return efforts.has(key) ? key : 'Unavailable';
};
const emptyUsage = () => ({turns:0, records:0, tokens:{}, observed:{}});
function addUsage(bucket, row) {
  bucket.records++;
  for (const key of fields) {
    if (row[key] == null) continue;
    bucket.tokens[key] = (bucket.tokens[key] || 0) + row[key];
    if (!Number.isSafeInteger(bucket.tokens[key])) throw new RangeError('Token count outside safe range');
    bucket.observed[key] = (bucket.observed[key] || 0) + 1;
  }
}
function finalize(bucket) {
  const status = {};
  for (const key of fields) {
    bucket.tokens[key] ??= null;
    status[key] = !bucket.observed[key] ? 'unavailable'
      : bucket.observed[key] < bucket.records ? 'partial' : 'measured';
  }
  return {turns:bucket.turns, records:bucket.records, tokens:bucket.tokens, status};
}
function lineup(map) {
  return Array.from(map, ([name,b]) => ({name,...finalize(b)}))
    .sort((a,b) => b.turns-a.turns || b.records-a.records);
}

function durationStats(intervals, spans, sessions) {
  // Estimate time present from adjacent events at most five minutes apart.
  // Union intervals across threads so concurrent agents cannot multiply it.
  let end = -Infinity, active = 0;
  for (const [a,b] of intervals.sort((a,b) => a[0]-b[0])) {
    active += Math.max(0, b - Math.max(a,end));
    end = Math.max(end,b);
  }
  spans.sort((a,b) => a-b);
  const n = spans.length;
  return {
    observedSessions:n, unavailableSessions:sessions-n,
    sumSeconds:n ? spans.reduce((a,b) => a+b,0) / 1000 : null,
    medianSeconds:n ? (spans[(n-1)>>1]+spans[n>>1]) / 2000 : null,
    longestSeconds:n ? spans[n-1] / 1000 : null,
    estimatedActiveSeconds:intervals.length ? active/1000 : null,
    method:'Observed spans run from first to last distinct timestamp in range, including idle gaps. Active time estimates merge concurrent intervals and omit gaps over 5 minutes.'
  };
}

export async function buildReport(home, period, read = collect) {
  const clock = clockFor(period.timezone);
  const shared = {}, usage = emptyUsage(), models = new Map(), reasoning = new Map();
  const projects = new Map(), skillCalls = new Map(), toolCalls = new Map(), integrations = new Map();
  const days = new Map(), clients = new Map(), intervals = [], spans = [], pricing = [];
  const hours = Array(24).fill(0), weekdays = Array(7).fill(0);
  const totals = {sessions:0,active:0,archived:0,prompts:0,turns:0,toolCalls:0,
    skillActivations:0,mcpCalls:0,compactions:0,sessionsWithUsage:0};
  let skipped = 0, warnings = 0;
  const {quality:diagnostics} = await read(home, session => {
    const result = reconcile(session.tokens, shared);
    skipped += result.skipped;
    warnings += result.warnings;
    const rows = session.events.concat(result.events).sort((a,b) => a.ts - b.ts);
    let start, last, begin, hasUsage = false;
    const seenProjects = new Set(), seenDays = new Set();
    for (const row of rows) {
      if (!Number.isFinite(row.ts)) continue;
      const {day,hour,weekday} = clock(row.ts);
      if (day.length !== 10 || !Number.isInteger(weekday)) { warnings++; continue; }
      if ((period.from && day < period.from) || (period.to && day > period.to)) continue;
      const daily = group(days,day,() => ({date:day,sessions:0,prompts:0,turns:0,toolCalls:0}));
      if (!seenDays.has(day)) { daily.sessions++; seenDays.add(day); }
      start ??= row.ts;
      if (last == null || row.ts-last > 300000) {
        if (begin < last) intervals.push([begin,last]);
        begin = row.ts;
      }
      last = row.ts;
      let project;
      if (row.project) {
        project = group(projects,row.project,() => ({sessions:0,prompts:0,turns:0,toolCalls:0,tokens:null}));
        if (!seenProjects.has(project)) { project.sessions++; seenProjects.add(project); }
      }
      switch (row.type) {
        case 'prompt':
          totals.prompts++; daily.prompts++; hours[hour]++; weekdays[weekday]++;
          if (project) project.prompts++;
          break;
        case 'turn':
          totals.turns++; daily.turns++; usage.turns++;
          group(models,modelOf(row.model),emptyUsage).turns++;
          group(reasoning,effortOf(row.effort),emptyUsage).turns++;
          if (project) project.turns++;
          break;
        case 'skill':
          totals.skillActivations++;
          increment(skillCalls,row.name || null);
          break;
        case 'tool':
          totals.toolCalls++; daily.toolCalls++;
          if (project) project.toolCalls++;
          if (row.server) { totals.mcpCalls++; increment(integrations,row.server); }
          increment(toolCalls,row.server ? 'MCP' : tools.get(row.name) || 'Other tools');
          break;
        case 'compaction': totals.compactions++; break;
        case 'activity': break;
        default: {
          if (!Object.hasOwn(row,'total')) break;
          // Check every field before mutating any bucket. Nonnegative counts
          // guarantee that a safe grand total also bounds every subgroup.
          if (fields.some(key => row[key] != null &&
              !Number.isSafeInteger((usage.tokens[key] || 0) + row[key]))) {
            skipped++;
            warnings++;
            break;
          }
          hasUsage = true;
          const model = modelOf(row.model);
          addUsage(usage,row);
          addUsage(group(models,model,emptyUsage),row);
          addUsage(group(reasoning,effortOf(row.effort),emptyUsage),row);
          if (project && row.total != null) project.tokens = (project.tokens || 0) + row.total;
          const {input,cached,write,output,reasoning:reason,aggregate} = row;
          pricing.push({model,input,cached,write,output,reasoning:reason,aggregate});
        }
      }
    }
    if (start == null) return;
    if (hasUsage) totals.sessionsWithUsage++;
    totals.sessions++;
    totals[session.archived ? 'archived':'active']++;
    increment(clients,sources.has(session.source) ? session.source : 'Unknown');
    if (begin < last) intervals.push([begin,last]);
    if (last > start) spans.push(last-start);
  });
  const duration = durationStats(intervals,spans,totals.sessions);
  const daily = Array.from(days.values()).sort((a,b) => a.date < b.date ? -1 : 1);
  totals.activeDays = daily.length;
  totals.projects = projects.size;
  totals.integrations = integrations.size;
  let streak = 0, previous;
  totals.longestStreak = 0;
  for (const d of daily) {
    const day = Date.parse(d.date);
    streak = day - previous === 86400000 ? streak+1 : 1;
    totals.longestStreak = Math.max(totals.longestStreak, streak);
    previous = day;
  }
  const projectList = Array.from(projects.values())
    .sort((a,b) => b.sessions-a.sessions || b.turns-a.turns || b.toolCalls-a.toolCalls ||
      b.prompts-a.prompts || b.tokens-a.tokens).map((p,i) => ({name:'Project '+(i+1),...p}));
  const peakHour = totals.prompts ? hours.indexOf(Math.max(...hours)) : null;
  const clockLabel = peakHour == null ? null : peakHour < 5 || peakHour >= 21 ? 'Night owl'
    : peakHour < 12 ? 'Morning person' : peakHour < 17 ? 'Afternoon regular' : 'Evening regular';
  const tokenUsage = finalize(usage);
  const quality = Object.fromEntries(scanFields.map(k => [
    k, Number.isSafeInteger(diagnostics[k]) && diagnostics[k] >= 0 ? diagnostics[k] : 0
  ]));
  const incomplete = ['unreadable','malformed','oversized','unsupportedCompression','symlinks']
    .some(k => quality[k]>0) || warnings>0 || totals.sessionsWithUsage < totals.sessions;
  const value = estimate(pricing);
  if (incomplete && value.usd != null) value.status = 'partial';
  return {
    schemaVersion:1, period, totals, duration, usage:tokenUsage, value,
    coverage:{firstDay:daily[0]?.date ?? null,lastDay:daily.at(-1)?.date ?? null,
      incomplete,scan:{...quality,suppressedTokenRows:skipped,accountingWarnings:warnings}},
    clients:rank(clients),models:lineup(models),reasoning:lineup(reasoning),
    projects:projectList,tools:rank(toolCalls),skills:rank(skillCalls,'Skill'),mcp:rank(integrations,'Integration'),
    clock:{hours,weekdays,peakHour,label:clockLabel}, daily,
    biggestDay:totals.prompts ? daily.reduce((a,b) => b.prompts > a.prompts ? b : a) : null,
    personality: totals.sessions ? persona(totals,peakHour) : null,
    notes:[
      'Counts describe recorded events within the selected dates. Missing history cannot be reconstructed. Zero means no matching marker was observed.',
      'Token fields cover the usage records in each group. Cached reads and writes are part of input. Reasoning is part of output. A partial field sums only records that include it.',
      'Turns and usage records are separate measures. One turn can contain many responses. Model and reasoning labels use recorded settings where available.',
      'Tool counts include distinct nested invocations. MCP calls are a subset. Skills and compactions require recognizable markers.',
      'Projects group working directories. Numbered labels are local to this report. Activity by hour and busiest day use recorded prompt counts.',
      'Scan diagnostics apply to the entire input before filtering. Estimated costs are a hypothetical comparison with list prices. The persona is a playful rule-based interpretation.'
    ]
  };
}

function persona(t, hour) {
  const [name,tagline,desc,colors] = t.mcpCalls && t.mcpCalls >= t.toolCalls/4
    ? ['The Connector','You brought the tools together.','At least one in four of your recorded tool calls went through an MCP integration.',['#0F3B2D','#6C4BFF']]
    : hour != null && (hour < 5 || hour >= 21)
    ? ['The Night Owl','Your best time slot came after dark.','Your busiest hour for prompts fell between 9 PM and 5 AM.',['#1A1240','#6C4BFF']]
    : t.toolCalls >= t.sessions*10
    ? ['The Builder','You kept the tools busy.','Your sessions averaged at least ten recorded tool calls each.',['#6C4BFF','#E2653A']]
    : t.longestStreak >= 5
    ? ['The Regular','One day led to another.','You logged activity at least five days in a row.',['#0F3B2D','#55C6F5']]
    : ['The Explorer','A fresh start suits you.','Your recorded sessions mixed shorter runs and lighter tool use, or the logs were sparse.',['#6C4BFF','#FF7AB8']];
  const legend = [t.projects>1?'Variety':'Focus',t.mcpCalls?'Connected':'Solo',t.longestStreak>1?'Rhythm':'Bursts',t.skillActivations?'Skills':'Tools']
    .map(word => ({word,letter:word[0]}));
  return {name,tagline,desc,colors,legend};
}
