// Reconcile a complete, ordered rollout before filtering dates. Responses, turns
// and thread snapshots describe overlapping usage. Never sum the three layers.
const fields = ['input', 'cached', 'output', 'reasoning', 'write', 'total']
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null
const id = v => typeof v === 'string' && v.length ? v : null

function normalize(v, warn) {
  if (!v || typeof v !== 'object') return null
  const values = [
    v.input_tokens, v.cached_input_tokens ?? v.cache_read_input_tokens ?? v.input_tokens_details?.cached_tokens,
    v.output_tokens, v.reasoning_output_tokens ?? v.reasoning_tokens ?? v.output_tokens_details?.reasoning_tokens,
    v.cache_write_input_tokens, v.total_tokens
  ]
  if (values.some(n => n != null && count(n) === null)) warn()
  const usage = Object.fromEntries(fields.map((key, i) => [key, count(values[i])]))
  if (usage.input != null && usage.output != null) {
    const sum = count(usage.input + usage.output)
    if (sum == null) {
      // Two individually safe integers can still have an unsafe total.
      // Never price the split or advance a ledger with a lossy value.
      warn()
      return null
    }
    if (usage.total != null && usage.total !== sum) warn()
    usage.total = sum
  }
  if (usage.input == null && usage.output == null && usage.total == null) return null
  return checkSubsets(usage, warn)
}

function checkSubsets(usage, warn) {
  if (usage.input != null && usage.cached != null && usage.write != null &&
      usage.cached + usage.write > usage.input) {
    usage.cached = usage.write = null
    warn()
  }
  for (const [part, whole] of [['cached', 'input'], ['write', 'input'], ['reasoning', 'output']]) {
    if (usage[whole] != null && usage[part] > usage[whole]) {
      usage[part] = null
      warn()
    }
  }
  return usage
}

function combine(a, b, sign) {
  return Object.fromEntries(fields.map(key => [key, a[key] == null || b[key] == null
    ? null : count(a[key] + sign * b[key])]))
}

function key(usage) {
  if (!usage) return null
  return usage.total == null ? JSON.stringify([usage.input, usage.output]) : String(usage.total)
}

function pairKey(item) {
  return JSON.stringify([item.turn, item.usage.input, item.usage.output, item.usage.total])
}

function repeated(candidate, shared) {
  const {row, response, snapshot, usage, turn} = candidate
  const identities = []
  if (response) identities.push(JSON.stringify(['response', response]))
  // Forked rollouts can inherit the parent's token events, with new file names
  // and sometimes new timestamps. Never merge unrelated sessions by amount.
  if (!response) {
    // With no cumulative counter, equal amounts in a turn are not an
    // identity. Keep distinct timestamps after an intervening sample.
    const position = snapshot && turn ? turn : [row.ts,turn,row.generation]
    for (const session of [id(row.session), id(row.fork)]) {
      if (session) identities.push(JSON.stringify(['sample', session, position,
        key(snapshot), key(usage)]))
    }
  }
  const seen = shared.accounted ??= new Set()
  const duplicate = identities.some(value => seen.has(value))
  for (const value of identities) seen.add(value)
  return duplicate
}

export function reconcile(rows, shared = {}) {
  const events = []
  let warnings = 0
  const warn = () => { warnings++ }
  const previous = [null, null]
  const candidates = []
  const snapshots = new Map()
  const samples = new Map()
  const responses = [new Set(), new Set()]
  const identified = new Map()
  const broadcasts = [new Set(), new Set()]
  const modernSamples = new Set()
  const divergent = new Set()
  let latest = null

  for (const row of rows) {
    const modern = row.type === 'token_usage' || row.type === 'token_usage_record'
    const data = row.info ?? row.payload
    if (!data || (!modern && row.type !== 'token_count')) continue // rate limit only
    const response = id(data.response_id)
    const turn = id(data.turn_id) ?? id(row.turn)
    const raw = modern ? data.thread_token_usage : data.total_token_usage
    // Codex can fill an exhausted context window synthetically. This is a
    // display marker with no sampled input or output, not paid usage.
    if (raw?.total_tokens > 0 && raw.total_tokens === data.model_context_window &&
        raw.input_tokens === 0 && raw.output_tokens === 0) {
      warn()
      continue
    }
    const snapshot = normalize(raw, warn)
    const sample = normalize(modern ? data.usage : data.last_token_usage, warn)
    if (!snapshot && !sample) continue
    const source = Number(modern)
    const prev = previous[source]
    if (response && responses[source].has(response)) continue
    if (response) responses[source].add(response)
    if (snapshot && !response && key(snapshot) === key(prev?.snapshot)) continue
    if (snapshot && !response) {
      const ledger = broadcasts[source]
      const identity = JSON.stringify(snapshot)
      // A restored counter can be re-broadcast under a different turn ID.
      // It must not roll back the baseline used by the next delta. A new
      // lower snapshot starts a fresh epoch when it has not been seen.
      if (ledger.has(identity)) {
        warn()
        continue
      }
      if (snapshot.total != null && snapshot.total < prev?.snapshot?.total) ledger.clear()
      ledger.add(identity)
    }
    if (!snapshot && !response && prev?.turn === turn &&
        (turn || prev?.generation === row.generation) && prev?.sample &&
        JSON.stringify(prev.sample) === JSON.stringify(sample)) {
      // No identifier or counter to distinguish a broadcast from another call.
      warn()
      continue
    }

    let baseline = prev?.snapshot
    // When one of the two channels missed a notification, its own previous
    // counter will be stale. A complete, continuous combined ledger can
    // prove that equal-sized samples are distinct responses.
    const advanced = sample && snapshot && latest &&
      ['input','output','total'].every(k => sample[k] != null && latest[k] != null &&
        snapshot[k] === latest[k] + sample[k])
    if (advanced) baseline = latest
    if (!snapshot || (latest && !advanced &&
        (snapshot.total == null || snapshot.total !== latest.total))) divergent.add(turn)
    // A client upgrade may leave only the other channel's preceding snapshot.
    if (!sample && latest?.total != null && snapshot?.total >= latest.total &&
        (!baseline || latest.total > baseline.total)) baseline = latest
    const dropped = k => snapshot?.[k] != null && baseline?.[k] != null && snapshot[k] < baseline[k]
    const changedSplit = dropped('input') || dropped('output')
    if (dropped('total') || changedSplit) {
      // If only the split went backwards, retain the measured total delta
      // but discard the now-inconsistent breakdown.
      if (dropped('total') || snapshot.total == null || baseline.total == null) baseline = null
      warn()
    }
    const delta = snapshot && baseline ? combine(snapshot, baseline, -1) : snapshot
    if (baseline && changedSplit) {
      for (const k of fields) if (k !== 'total') delta[k] = null
    }
    if (sample && delta && key(delta) !== key(sample)) warn()
    // A first snapshot may include unobserved or inherited usage. Only its
    // explicit sample is attributable to this timestamp when one is present.
    const usage = sample ?? delta
    if (sample && delta && sample.total != null && sample.total === delta.total &&
        fields.every(k => sample[k] == null || delta[k] == null || sample[k] === delta[k])) {
      for (const k of fields) usage[k] ??= delta[k]
    }
    checkSubsets(usage, warn)
    const next = snapshot ?? (baseline ? combine(baseline, sample, 1) : sample)
    previous[source] = {snapshot: next, sample, turn, generation:row.generation}
    latest = next
    if (row.fork && !prev && !sample && !baseline) {
      // An inherited prefix may have been removed by the collector. The
      // remaining counter is a baseline, not attributable to the child.
      warn()
      continue
    }
    if (usage.total === 0 || fields.every(k => !usage[k])) continue
    const split = JSON.stringify([usage.input,usage.output,usage.cached,usage.reasoning])
    const discontinuity = changedSplit || (sample && delta && key(delta) !== key(sample))
    const item = {row, turn, modern, response, snapshot, usage, aggregate: !sample, split, discontinuity}
    candidates.push(item)
    if (modern) {
      if (response) identified.set(response,item)
      if (sample && usage.input != null && usage.output != null) modernSamples.add(split)
      if (snapshot) snapshots.set(key(snapshot), item)
      const k = pairKey(item)
      samples.set(k, (samples.get(k) ?? 0) + 1)
    }
  }

  // Native records usually precede the matching token_count notification,
  // but either order occurs. Some versions restore only one cumulative ledger,
  // so also pair the per-response usage within a turn when counters diverge.
  // Match equal snapshots first, then consume any remaining response samples
  // one-to-one. Two real responses can have identical token amounts.
  for (const item of candidates) {
    if (item.modern) continue
    // The same response ID may be present on both channels, in either
    // order. Let both advance their ledgers, then retain the native record.
    const direct = identified.get(item.response)
    const match = direct || snapshots.get(key(item.snapshot))
    if (!match) continue
    if (!direct && item.response && match.response && item.response !== match.response) continue
    // Long threads can have drifting ledgers and a legacy counter can land
    // on the cumulative value of an entirely different response. Do not
    // consume that response's mirror unless the known samples also agree.
    if (!direct && !item.aggregate && !match.aggregate &&
        ['input','output','total'].some(field => item.usage[field] != null &&
          match.usage[field] != null && item.usage[field] !== match.usage[field])) continue
    item.paired = true
    if (match.snapshot) snapshots.delete(key(match.snapshot))
    const sampleKey = pairKey(match)
    samples.set(sampleKey, samples.get(sampleKey) - 1)
  }
  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i]
    if (item.paired) continue
    const {row, turn, modern, usage, aggregate} = item
    // Exact response IDs and matching ledger positions were handled above.
    // Amount-only fallback is reserved for absent or divergent counters.
    if (!modern && !item.response) {
      const adjacent = [candidates[i-1], candidates[i+1]].find(other =>
        other?.modern && (!other.turn || !turn) && key(other.usage) === key(usage) &&
        samples.get(pairKey(other)) > 0)
      const k = pairKey(adjacent ?? item)
      if (samples.get(k) > 0 && (turn || adjacent) &&
          (divergent.has(turn) || (adjacent && divergent.has(adjacent.turn)))) {
        samples.set(k, samples.get(k) - 1)
        continue
      }
      // Across a resume the UI may re-emit a sampled response under the
      // new turn, sometimes after a rollback. Do not add a second copy of
      // that exact split when it cannot be explained by a counter advance.
      if (!aggregate && item.discontinuity && modernSamples.has(item.split)) {
        warn()
        continue
      }
    }
    if (repeated(item, shared)) continue
    const model = (modern && id((row.info ?? row.payload)?.model)) || row.model || null
    events.push({ts: row.ts, model, effort: row.effort ?? null,
      turn, project: row.project ?? null, ...usage, aggregate})
  }
  return {events, skipped: rows.length - events.length, warnings}
}
