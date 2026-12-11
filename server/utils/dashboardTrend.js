// The small time series and the "how long have claims been waiting" numbers the dashboard tiles
// draw. Pure functions over the claim rows the summary already reads, so nothing is stored twice and
// they are easy to test.
//
//   buildTrend  claims per rolling 7-day window, oldest first, for the last `weeks` windows:
//                 submitted  claims raised          approved  claims fully approved
//                 dues       gross amount of those approved claims (rupees)
//   buildAging  of the claims still waiting for an approver: how many, how many have waited a week or
//               more (stale) or two weeks or more (late), and the longest wait in days. The thresholds
//               are the same ones the approver's review dialog and Claim History already colour by.

const DAY_MS = 86400000;
export const TREND_WEEKS = 8;
export const STALE_DAYS = 7;
export const LATE_DAYS = 14;

// Naive "YYYY-MM-DD HH:MM:SS" values are UTC (the client reads them the same way); ISO strings keep
// their own zone.
export const parseDbDate = (value) => {
  if (!value) return NaN;
  const text = String(value).trim().replace(' ', 'T');
  return Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(text) ? text : `${text}Z`);
};

const amountOf = (row) => {
  const n = Number.parseFloat(row.gross_amount || row.basic_amount || 0);
  return Number.isFinite(n) ? n : 0;
};

const windowIndex = (at, now, weeks) => {
  if (!Number.isFinite(at)) return -1;
  const age = Math.max(0, now - at);
  const idx = weeks - 1 - Math.floor(age / (7 * DAY_MS));
  return idx >= 0 ? idx : -1;
};

export const buildTrend = (rows, now = Date.now(), weeks = TREND_WEEKS) => {
  const submitted = new Array(weeks).fill(0);
  const approved = new Array(weeks).fill(0);
  const dues = new Array(weeks).fill(0);
  (rows || []).forEach((row) => {
    if (row.status === 'draft') return;
    const raised = windowIndex(parseDbDate(row.created_at), now, weeks);
    if (raised >= 0) submitted[raised] += 1;
    if (row.status === 'approved' || row.status === 'processed') {
      const decided = windowIndex(parseDbDate(row.approver2_date || row.created_at), now, weeks);
      if (decided >= 0) {
        approved[decided] += 1;
        dues[decided] += amountOf(row);
      }
    }
  });
  return { weeks, submitted, approved, dues: dues.map((n) => Math.round(n * 100) / 100) };
};

export const buildAging = (rows, now = Date.now()) => {
  let pending = 0;
  let stale = 0;
  let late = 0;
  let oldestDays = 0;
  (rows || []).forEach((row) => {
    const waiting = row.status === 'pending_approval_1' || row.status === 'pending_approval_2' || row.status === 'pending';
    if (!waiting) return;
    pending += 1;
    // With the final approver the clock restarts when the manager approved.
    const since = row.status === 'pending_approval_2' ? (row.approver1_date || row.created_at) : row.created_at;
    const at = parseDbDate(since);
    if (!Number.isFinite(at)) return;
    const days = Math.max(0, Math.floor((now - at) / DAY_MS));
    if (days >= STALE_DAYS) stale += 1;
    if (days >= LATE_DAYS) late += 1;
    if (days > oldestDays) oldestDays = days;
  });
  return { pending, stale, late, oldestDays };
};
