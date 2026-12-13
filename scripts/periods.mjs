// Bin timestamps in the selected zone. Compare calendar dates, not fixed-length
// blocks of elapsed time, so 23- and 25-hour days keep all their events.
const months = 'January February March April May June July August September October November December'.split(' ');
const dayMs = 86_400_000;

function zoneFor(timezone) {
  try {
    if (timezone !== undefined && (typeof timezone !== 'string' || /^[+-]/.test(timezone))) {
      throw new RangeError();
    }
    const zone = new Intl.DateTimeFormat('en-US', { timeZone: timezone }).resolvedOptions().timeZone;
    if (zone) return zone;
  } catch { /* Don't copy arbitrary arguments into the diagnostic. */ }
  throw new RangeError('Use an IANA time zone for --timezone, such as America/Chicago or UTC.');
}

export function clockFor(timezone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: zoneFor(timezone), hourCycle: 'h23', calendar: 'gregory',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
  });
  // Nearby events usually share a minute. A UTC hour cache would be incorrect
  // in half-hour and quarter-hour zones. Keep the cache bounded to one entry.
  let minute, bin;
  return ts => {
    if (!Number.isFinite(ts)) throw new RangeError('Expected a timestamp in milliseconds.');
    const key = Math.floor(ts / 60_000);
    if (key === minute) return bin;
    const parts = {};
    for (const { type, value } of formatter.formatToParts(ts)) parts[type] = value;
    const day = `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`;
    bin = Object.freeze({ day, hour: +parts.hour, weekday: new Date(day).getUTCDay() });
    minute = key;
    return bin;
  };
}

function checkDate(value, option) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000')) {
    const stamp = Date.parse(value);
    if (Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value) return value;
  }
  throw new RangeError(`Use a valid YYYY-MM-DD date for --${option}.`);
}

// UTC here is only a way to do Gregorian calendar arithmetic on date labels.
function shift(day, count) {
  const iso = new Date(Date.parse(day) + dayMs * count).toISOString();
  if (iso.startsWith('+') || iso.startsWith('0000')) throw new RangeError('Week outside supported years.');
  return iso.slice(0, 10);
}

function dateLabel(day, withYear = true) {
  const [y, m, d] = day.split('-');
  return `${months[m - 1].slice(0, 3)} ${+d}${withYear ? ', ' + y : ''}`;
}

function rangeLabel(from, to) {
  if (!from) return 'Through ' + dateLabel(to);
  if (!to) return 'From ' + dateLabel(from);
  if (from === to) return dateLabel(from);
  if (from.slice(0, 7) === to.slice(0, 7)) {
    return `${dateLabel(from, false)}–${+to.slice(8)}, ${to.slice(0, 4)}`;
  }
  return dateLabel(from, from.slice(0, 4) !== to.slice(0, 4)) + ' – ' + dateLabel(to);
}

export function periodFor({ period, date, from, to, year, timezone } = {}, now = Date.now()) {
  timezone = zoneFor(timezone);
  if (from !== undefined || to !== undefined) {
    if (date !== undefined || period !== undefined || year !== undefined) {
      throw new RangeError('Use --from and/or --to separately from --date, --period and --year.');
    }
    from = from === undefined ? null : checkDate(from, 'from');
    to = to === undefined ? null : checkDate(to, 'to');
    if (from && to && from > to) throw new RangeError('--from must be on or before --to.');
    return { kind: 'range', from, to, timezone, label: rangeLabel(from, to),
      slug: [from && 'from-' + from, to && 'to-' + to].filter(Boolean).join('-') };
  }

  const kind = period === 'all' ? 'all-time' : (period ?? 'yearly');
  if (kind === 'all-time') {
    if (date !== undefined || year !== undefined) throw new RangeError('All-time reports take no date selectors.');
    return { kind, from: null, to: null, timezone, label: 'All time', slug: 'all-time' };
  }
  if (year !== undefined) {
    if (date !== undefined || kind !== 'yearly') throw new RangeError('Use --year alone or with --period yearly.');
    if (!/^\d{4}$/.test(String(year)) || String(year) === '0000') throw new RangeError('Use YYYY for --year.');
    date = `${year}-01-01`;
  }
  const anchor = date === undefined ? clockFor(timezone)(now).day : checkDate(date, 'date');
  const y = anchor.slice(0, 4), ym = anchor.slice(0, 7);
  switch (kind) {
    case 'daily':
      return { kind, from: anchor, to: anchor, timezone, label: dateLabel(anchor), slug: anchor };
    case 'weekly': {
      const mondayOffset = (new Date(anchor).getUTCDay() + 6) % 7;
      from = shift(anchor, -mondayOffset);
      to = shift(from, 6);
      return { kind, from, to, timezone, label: rangeLabel(from, to), slug: 'week-' + from };
    }
    case 'monthly': {
      const last = new Date(ym + '-01');
      last.setUTCMonth(last.getUTCMonth() + 1, 0);
      return { kind, from: ym + '-01', to: last.toISOString().slice(0, 10), timezone,
        label: months[last.getUTCMonth()] + ' ' + y, slug: ym };
    }
    case 'yearly':
      return { kind, from: y + '-01-01', to: y + '-12-31', timezone, label: y, slug: y };
    default:
      throw new RangeError('Use --period daily, weekly, monthly, yearly or all-time.');
  }
}
