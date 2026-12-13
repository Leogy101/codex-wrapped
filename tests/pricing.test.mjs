import test from 'node:test';
import assert from 'node:assert/strict';
import { estimate, modelLabel } from '../scripts/pricing.mjs';

const row = { model: 'gpt-6.3-astra', input: 1000, cached: 200, write: 50, output: 100, reasoning: 40 };

test('one rate per token, including read/write subsets and hidden reasoning', () => {
  const result = estimate([row]);
  assert.equal(result.usd, 0.01058);
  assert.equal(result.status, 'estimated');
  assert.equal(result.pricedEvents, 1);
  assert.equal(result.unpricedEvents, 0);
  assert.equal(result.missingWriteEvents, 0);
  assert.equal(estimate([{ ...row, write: null }]).missingWriteEvents, 1);
  assert.equal(estimate([{ ...row, model: 'gpt-5.3-codex', write: 0 }]).usd, 0.002835);
  assert.equal(estimate([{ ...row, model: 'gpt-6.2-sol' }]).usd, 0.002645);
});

test('long rates switch only above 272K, across one event, never across separate prompts', () => {
  const short = { ...row, input: 272000, output: 1, reasoning: 0, cached: 0, write: 0 };
  const long = { ...short, input: 272001 };
  const large = estimate([long]);
  assert.equal(large.usd, 4.352076);
  assert.equal(large.longContextEvents, 1);
  const twoShort = estimate([short, short]);
  assert.equal(twoShort.usd, 4.35208);
  assert.equal(twoShort.longContextEvents, 0);
  const aggregate = estimate([{ ...long, aggregate: true }]);
  assert.equal(aggregate.usd, 2.176048);
  assert.equal(aggregate.aggregateEvents, 1);
});

test('allowlists base and dated model identifiers, omits arbitrary deployment strings', () => {
  assert.equal(modelLabel('gpt-5.4-2026-03-05'), 'gpt-5.4');
  assert.equal(modelLabel(' GPT-5.1-CODEX-MAX '), 'gpt-5.1-codex-max');
  assert.equal(modelLabel('gpt-5.3-codex-spark'), 'gpt-5.3-codex-spark');
  for (const id of [null, {}, 2, '__proto__', 'constructor', 'toString',
    'private/gpt-5', 'gpt-5.4-confidential', 'gpt-5.4-2026-03-05-extra', 'gpt-5.4<script>']) {
    assert.equal(modelLabel(id), null);
  }
  const partial = estimate([row, { ...row, model: 'secret-project-name' }]);
  assert.equal(partial.status, 'partial');
  assert.equal(partial.usd, 0.01058);
  assert.equal(partial.unpricedEvents, 1);
  assert.ok(!JSON.stringify(partial).includes('secret-project-name'));
});

test('missing rates or input breakdowns cannot silently become free usage', () => {
  const unavailable = estimate([
    ...['gpt-5.3-codex-spark', null, 'Other'].map(model => ({ ...row, model })),
    ...[{ cached: null }, { cached: 1000 }, { write: -1 }, { input: null },
      { output: 1.5 }, { output: null }, { reasoning: 101 }, { model: 'gpt-5.4-pro' }]
      .map(fields => ({ ...row, ...fields })),
  ]);
  assert.equal(unavailable.usd, null);
  assert.equal(unavailable.status, 'unavailable');
  assert.equal(unavailable.unpricedEvents, 11);
  assert.equal(estimate([]).usd, null);
  assert.equal(estimate([{ model: 'o3', input: 0, output: 0 }]).usd, 0);
  assert.equal(estimate([{ model: 'gpt-5.4-pro', input: 1, output: 1 }]).usd, 0.00021);
});

test('very small values accumulate before display rounding and do not depend on order', () => {
  const tiny = { model: 'gpt-5-nano', input: 1, cached: 1, output: 0 };
  assert.equal(estimate([tiny]).usd, 0.000000005);
  const calls = [row, ...Array(200).fill(tiny)];
  const result = estimate(calls);
  assert.equal(result.usd, 0.010581);
  assert.deepEqual(estimate(calls.reverse()), result);
});
