// Splits what has been committed against a PO into the groups the PO detail donut shows.
//
// It counts exactly what PO Budget Tracking counts (every claim on the PO that is not rejected, at
// its gross amount, or basic on old rows), so the slices always add up to the "used" figure shown
// elsewhere. Anything that is not approved or waiting for an answer (a recalled claim, say) is kept
// as its own group rather than hidden, because it still consumes the budget.

const GROUPS = [
  { key: 'approved', label: 'Approved', statuses: ['approved', 'processed'] },
  { key: 'awaiting', label: 'Awaiting approval', statuses: ['pending', 'pending_approval_1', 'pending_approval_2', 'info_requested'] },
  { key: 'other', label: 'Recalled / other', statuses: null },
];
const CLAIMS_PER_GROUP = 5;

const amountOf = (row) => {
  const n = Number.parseFloat(row.gross_amount || row.basic_amount || 0);
  return Number.isFinite(n) ? n : 0;
};
const round = (n) => Math.round(n * 100) / 100;

const groupFor = (status) => GROUPS.find((g) => g.statuses && g.statuses.includes(status)) || GROUPS[GROUPS.length - 1];

export const buildPoBreakdown = (totalBudget, rows) => {
  const buckets = new Map(GROUPS.map((g) => [g.key, { key: g.key, label: g.label, amount: 0, count: 0, claims: [] }]));
  (rows || []).forEach((row) => {
    if (row.status === 'rejected') return;
    const bucket = buckets.get(groupFor(row.status).key);
    const amount = amountOf(row);
    bucket.amount += amount;
    bucket.count += 1;
    bucket.claims.push({
      id: row.id,
      jccNumber: row.jcc_number || `JCC${String(row.id).padStart(4, '0')}`,
      supplier: row.supplier || null,
      status: row.status,
      amount: round(amount),
    });
  });

  const groups = [...buckets.values()].map((b) => ({
    ...b,
    amount: round(b.amount),
    claims: b.claims.sort((a, c) => c.amount - a.amount).slice(0, CLAIMS_PER_GROUP),
  }));
  const totalAmount = Number(totalBudget) || 0;
  const usedAmount = round(groups.reduce((n, g) => n + g.amount, 0));
  return { totalAmount, usedAmount, remainingAmount: round(totalAmount - usedAmount), groups };
};
