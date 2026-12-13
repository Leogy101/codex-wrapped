import test from 'node:test';
import assert from 'node:assert/strict';
import { clockFor, periodFor } from '../scripts/periods.mjs';

const chicago = 'America/Chicago';
const midnight = Date.parse('2026-01-01T00:03:00Z');
const resolve = options => periodFor({ timezone: 'UTC', ...options }, midnight);

test('year defaults to today in the selected zone and --year chooses a calendar year', () => {
  assert.deepEqual(resolve({}), {
    kind: 'yearly', from: '2026-01-01', to: '2026-12-31', timezone: 'UTC', label: '2026', slug: '2026',
  });
  assert.equal(resolve({ timezone: chicago }).label, '2025');
  assert.equal(periodFor().timezone, Intl.DateTimeFormat().resolvedOptions().timeZone);
  assert.deepEqual(resolve({ year: '2024' }), resolve({ period: 'yearly', date: '2024-02-29' }));
  assert.deepEqual(resolve({ year: '2024' }), resolve({ year: '2024', period: 'yearly' }));
});

test('daily, monthly and weekly calendar boundaries include leap days and Sunday', () => {
  assert.deepEqual(resolve({ period: 'daily', timezone: chicago }), {
    kind: 'daily', from: '2025-12-31', to: '2025-12-31', timezone: chicago,
    label: 'Dec 31, 2025', slug: '2025-12-31',
  });
  assert.deepEqual(resolve({ period: 'monthly', date: '2024-02-15' }), {
    kind: 'monthly', from: '2024-02-01', to: '2024-02-29', timezone: 'UTC',
    label: 'February 2024', slug: '2024-02',
  });
  assert.equal(resolve({ period: 'monthly', date: '2026-12-31' }).to, '2026-12-31');
  assert.equal(resolve({ period: 'monthly', date: '2100-02-26' }).to, '2100-02-28');
  const week = resolve({ period: 'weekly', date: '2026-01-04' });
  assert.deepEqual(week, {
    kind: 'weekly', from: '2025-12-29', to: '2026-01-04', timezone: 'UTC',
    label: 'Dec 29, 2025 – Jan 4, 2026', slug: 'week-2025-12-29',
  });
  assert.deepEqual(week, resolve({ period: 'weekly', date: '2025-12-29' }));
  assert.equal(resolve({ period: 'weekly', date: '2026-01-05' }).label, 'Jan 5–11, 2026');
});

test('custom dates accept either end or both inclusive, all-time has neither end', () => {
  const from = '2026-06-19', to = '2026-07-01';
  assert.deepEqual(resolve({ from, to }), {
    kind: 'range', from, to, timezone: 'UTC', label: 'Jun 19 – Jul 1, 2026', slug: 'from-2026-06-19-to-2026-07-01',
  });
  assert.equal(resolve({ from, to: from }).label, 'Jun 19, 2026');
  assert.equal(resolve({ from }).to, null);
  assert.equal(resolve({ from }).label, 'From Jun 19, 2026');
  assert.equal(resolve({ to }).from, null);
  assert.equal(resolve({ to }).label, 'Through Jul 1, 2026');
  assert.deepEqual(resolve({ period: 'all' }), resolve({ period: 'all-time' }));
  assert.deepEqual(resolve({ period: 'all-time' }), {
    kind: 'all-time', from: null, to: null, timezone: 'UTC', label: 'All time', slug: 'all-time',
  });
});

test('hour and date bins honor both daylight saving transitions and fractional time zones', () => {
  const clock = clockFor(chicago);
  assert.deepEqual(clock(Date.parse('2026-03-08T05:59:59.999Z')), { day: '2026-03-07', hour: 23, weekday: 6 });
  assert.deepEqual(clock(Date.parse('2026-03-08T06:00:00.000Z')), { day: '2026-03-08', hour: 0, weekday: 0 });
  assert.equal(clock(Date.parse('2026-03-08T07:59:59.999Z')).hour, 1);
  assert.equal(clock(Date.parse('2026-03-08T08:00:00.000Z')).hour, 3);
  assert.equal(clock(Date.parse('2026-03-09T05:00:00Z')).day, '2026-03-09');
  assert.deepEqual(clock(Date.parse('2026-11-01T06:07:00Z')), clock(Date.parse('2026-11-01T07:07:00Z')));
  assert.equal(clock(Date.parse('2026-11-02T05:59:59Z')).day, '2026-11-01');
  const kathmandu = clockFor('Asia/Kathmandu');
  assert.equal(kathmandu(Date.parse('2026-12-11T18:14:59Z')).day, '2026-12-11');
  assert.equal(kathmandu(Date.parse('2026-12-11T18:15:00Z')).day, '2026-12-12');
  assert.throws(() => clock(NaN), RangeError);
});

test('conflicting, malformed, non-calendar and backwards dates fail closed', () => {
  const date = '2026-01-01';
  for (const options of [
    { period: 'all', date }, { period: 'weekly', from: date }, { from: date, date },
    { year: '2026', to: date }, { year: '2026', date }, { year: '2025', period: 'monthly' },
    { date: '2025-02-29' }, { date: '2024-02-30' }, { date: '2026-04-31' }, { date: '2026-01-1' },
    { from: '2026-13-01' }, { from: '2026-01-02', to: date }, { to: '' }, { year: '26' },
    { year: '0000' }, { timezone: 'Arbitrary/Place' }, { period: 'hourly' }, { timezone: '+14:00' },
  ]) assert.throws(() => resolve(options), RangeError);
});
