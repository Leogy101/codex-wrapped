// Offline snapshot, USD per million text tokens. The comparison uses Standard
// rates on the snapshot date, including last listed rates for retired models.
// https://developers.openai.com/api/docs/pricing.md  (Standard, incl. Codex)
// https://developers.openai.com/api/docs/models/<model-id>.md  (legacy models)
// https://developers.openai.com/api/docs/guides/prompt-caching.md
const AS_OF = '2026-12-13';
// [input, cache read, output, has long tier, 30-minute cache write]
const rates = new Map(Object.entries({
  'gpt-6.3-astra': [8, 0.4, 40, true, 10],
  'gpt-6.2-astra': [8, 0.4, 40, true, 10],
  'gpt-6.2-sol': [2, 0.1, 10, true, 2.5],
  'gpt-6.1-sol': [2, 0.1, 10, true, 2.5],
  'gpt-6.1-terra': [1, 0.05, 5, true, 1.25],
  'gpt-6-astra': [10, 1, 50, true, 12.5],
  'gpt-6-sol': [2, 0.2, 10, true, 2.5],
  'gpt-6-luna': [0.1, 0.01, 0.5, true, 0.125],
  'gpt-5.6-sol': [5, 0.5, 30, true, 6.25],
  'gpt-5.6-terra': [2, 0.2, 12, true, 2.5],
  'gpt-5.6-luna': [0.2, 0.02, 1.2, true, 0.25],
  'gpt-5.5': [5, 0.5, 30, true],
  'gpt-5.5-pro': [30, null, 180, true],
  'gpt-5.4': [2.5, 0.25, 15, true],
  'gpt-5.4-pro': [30, null, 180, true],
  'gpt-5.4-mini': [0.75, 0.075, 4.5],
  'gpt-5.4-nano': [0.2, 0.02, 1.25],
  'gpt-5.3-codex': [1.75, 0.175, 14],
  'gpt-5.3-codex-spark': null, // Public model name, no standard API rate.
  'gpt-5.2-codex': [1.75, 0.175, 14],
  'gpt-5.2': [1.75, 0.175, 14],
  'gpt-5.2-pro': [21, null, 168],
  'gpt-5.1': [1.25, 0.125, 10],
  'gpt-5.1-codex': [1.25, 0.125, 10],
  'gpt-5.1-codex-max': [1.25, 0.125, 10],
  'gpt-5.1-codex-mini': [0.25, 0.025, 2],
  'gpt-5-codex': [1.25, 0.125, 10],
  'gpt-5': [1.25, 0.125, 10],
  'gpt-5-mini': [0.25, 0.025, 2],
  'gpt-5-nano': [0.05, 0.005, 0.4],
  'gpt-4.1': [2, 0.5, 8],
  'gpt-4.1-mini': [0.4, 0.1, 1.6],
  'gpt-4o': [2.5, 1.25, 10],
  'gpt-4o-mini': [0.15, 0.075, 0.6],
  'codex-mini-latest': [1.5, 0.375, 6],
  'o4-mini': [1.1, 0.275, 4.4],
  'o3': [2, 0.5, 8],
  'o3-mini': [1.1, 0.55, 4.4],
  'o1': [15, 7.5, 60],
  'o1-mini': [1.1, 0.55, 4.4],
}));

// Never put free-form endpoint names, provider paths or custom deployments
// in the report. A dated public snapshot is grouped under its base model.
export function modelLabel(raw) {
  if (typeof raw !== 'string' || raw.length > 80) return null;
  const id = raw.trim().toLowerCase().replace(/-20\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/, '');
  return rates.has(id) ? id : null;
}

const count = n => Number.isSafeInteger(n) && n >= 0;
// Accumulate whole billionths of a dollar. Rounding individual requests to
// cents would make many real calls appear free.
const price = (tokens, rate) => BigInt(tokens) * BigInt(Math.round(rate * 1000));

export function estimate(events) {
  let amount = 0n, pricedEvents = 0, unpricedEvents = 0;
  let longContextEvents = 0, aggregateEvents = 0, missingWriteEvents = 0;
  for (const event of events) {
    const rate = rates.get(modelLabel(event.model));
    const { input, output, reasoning } = event;
    const cached = event.cached ?? (input === 0 || rate?.[1] === null ? 0 : null);
    const write = event.write ?? 0;
    if (!rate || !count(input) || !count(output) || !count(input + output) || !count(cached) || !count(write)
        || cached + write > input || (cached > 0 && rate[1] == null)
        || (reasoning != null && (!count(reasoning) || reasoning > output))) {
      unpricedEvents++;
      continue;
    }
    const [base, read, out, tiered, writeRate] = rate;
    // Never infer a single long prompt from a sum of multiple responses.
    const long = tiered && input > 272_000 && !event.aggregate;
    if (long) longContextEvents++;
    if (event.aggregate) aggregateEvents++;
    if (writeRate && event.write == null && input > cached) missingWriteEvents++;
    const scale = long ? 2 : 1;
    amount += price(input - cached - write, base * scale)
            + price(cached, (read ?? base) * scale)
            + price(write, (writeRate ?? base) * scale)
            + price(output, out * (long ? 1.5 : 1)); // Includes reasoning.
    pricedEvents++;
  }
  return {
    status: !pricedEvents ? 'unavailable' : unpricedEvents ? 'partial' : 'estimated',
    usd: pricedEvents ? Number(amount) / 1e9 : null,
    pricedEvents, unpricedEvents, longContextEvents, aggregateEvents, missingWriteEvents,
    asOf: AS_OF,
    source: 'OpenAI API pricing and model sheets',
    basis: 'Standard text rates per event. Long rates above 272K input where applicable. '
      + 'Aggregated events use short rates. Reported writes assume 30 minutes. '
      + 'Unreported writes use ordinary input rates. Excludes tool fees, discounts and special tiers.',
  };
}
