import express from 'express';
import db from '../database.js';
import { authenticateToken, authorizeRoles } from '../middleware/auth.js';
import { buildPoBreakdown } from '../utils/poBreakdown.js';
import { buildTrend, buildAging } from '../utils/dashboardTrend.js';

const router = express.Router();

// What happened lately, read from the claims themselves (nothing is stored twice). Each claim
// can contribute several events: it was submitted, each approver decided, info was asked for, it
// was recalled. Scoped like the rest of the summary (a normal user sees their own claims; the
// oversight roles see everyone's), and drafts are never shown: they are private to their owner.
const ACTIVITY_LIMIT = 8;
const buildRecentActivity = (vAnd, vArg) => {
  const rows = db.prepare(`
    SELECT v.id, v.jcc_number, v.supplier, v.status, v.created_at,
           CAST(COALESCE(NULLIF(v.gross_amount, ''), v.basic_amount) AS REAL) AS amount,
           u.name AS owner_name,
           v.approver1_name, v.approver1_status, v.approver1_date,
           v.approver2_name, v.approver2_status, v.approver2_date,
           v.info_request_by, v.info_request_at, v.recalled_at
    FROM voucher_requests v
    LEFT JOIN users u ON u.id = v.user_id
    WHERE v.status != 'draft'${vAnd.replace('user_id', 'v.user_id')}
    ORDER BY MAX(
      v.created_at,
      COALESCE(v.approver1_date, ''),
      COALESCE(v.approver2_date, ''),
      COALESCE(v.info_request_at, ''),
      COALESCE(v.recalled_at, '')
    ) DESC
    LIMIT 40
  `).all(...vArg);

  const events = [];
  const push = (v, type, who, at) => {
    if (!at) return;
    events.push({
      key: `${v.id}-${type}`,
      type,
      who: who || '—',
      at,
      voucherId: v.id,
      jccNumber: v.jcc_number || null,
      vendor: v.supplier || null,
      amount: Number.isFinite(v.amount) ? v.amount : null,
    });
  };
  rows.forEach((v) => {
    push(v, 'submitted', v.owner_name, v.created_at);
    [[v.approver1_status, v.approver1_name, v.approver1_date], [v.approver2_status, v.approver2_name, v.approver2_date]]
      .forEach(([status, name, at]) => {
        if (status === 'approved') push(v, 'approved', name, at);
        else if (status === 'rejected') push(v, 'rejected', name, at);
      });
    push(v, 'info', v.info_request_by, v.info_request_at);
    push(v, 'recalled', v.owner_name, v.recalled_at);
  });
  // Dates are stored as "YYYY-MM-DD HH:MM:SS" or ISO; both sort correctly as text once the
  // separator is normalised.
  const norm = (d) => String(d).replace('T', ' ');
  return events.sort((a, b) => (norm(b.at) > norm(a.at) ? 1 : norm(b.at) < norm(a.at) ? -1 : 0)).slice(0, ACTIVITY_LIMIT);
};

// Get dashboard summary
router.get('/summary', authenticateToken, (req, res) => {
  try {
    // ── Per-user scoping (root-cause fix) ──────────────────────────────────
    // A normal user must only see their OWN JCCs/dues. Only privileged oversight
    // roles get the org-wide view (same access model as GET /api/jcc/vouchers).
    const isPrivileged = ['admin', 'coordinator', 'manager', 'final_approver'].includes(req.user.role);
    const uid = req.user.id;
    // voucher_requests scoping fragment + args
    const vAnd = isPrivileged ? '' : ' AND user_id = ?';
    const vArg = isPrivileged ? [] : [uid];
    // invoices scoping fragment + args (invoices.user_id)
    const iAnd = isPrivileged ? '' : ' AND user_id = ?';
    const iArg = isPrivileged ? [] : [uid];

    // Total dues (jcc_entries via their invoice owner + approved vouchers)
    const jccDuesResult = isPrivileged
      ? db.prepare(`SELECT COALESCE(SUM(approved_amount), 0) as total FROM jcc_entries`).get()
      : db.prepare(`SELECT COALESCE(SUM(j.approved_amount), 0) as total FROM jcc_entries j JOIN invoices i ON j.invoice_id = i.id WHERE i.user_id = ?`).get(uid);

    // Gross: what is actually payable, tax included.
    const voucherDuesResult = db.prepare(`
      SELECT COALESCE(SUM(CAST(COALESCE(NULLIF(gross_amount, ''), basic_amount) AS REAL)), 0) as total
      FROM voucher_requests
      WHERE status = 'approved'${vAnd}
    `).get(...vArg);

    const totalDues = jccDuesResult.total + voucherDuesResult.total;

    // Pending counts (invoices + vouchers), scoped
    const pendingInvoicesCount = db.prepare(`
      SELECT COUNT(*) as count FROM invoices
      WHERE status = 'pending'${iAnd}
    `).get(...iArg);

    const pendingVouchersCount = db.prepare(`
      SELECT COUNT(*) as count FROM voucher_requests
      WHERE status IN ('pending', 'pending_approval_1', 'pending_approval_2')${vAnd}
    `).get(...vArg);

    // Approved counts, scoped
    const approvedInvoicesCount = db.prepare(`
      SELECT COUNT(*) as count FROM invoices
      WHERE status = 'approved'${iAnd}
    `).get(...iArg);

    const approvedVouchersCount = db.prepare(`
      SELECT COUNT(*) as count FROM voucher_requests
      WHERE status = 'approved'${vAnd}
    `).get(...vArg);

    // Vendor dues breakdown (combine invoices and vouchers), scoped
    const invoiceDues = db.prepare(`
      SELECT
        i.vendor_name,
        SUM(j.approved_amount) as total_dues,
        i.status,
        MAX(j.created_at) as last_updated,
        NULL as approver1_name,
        NULL as approver1_status,
        NULL as approver1_date,
        NULL as approver2_name,
        NULL as approver2_status,
        NULL as approver2_date
      FROM jcc_entries j
      JOIN invoices i ON j.invoice_id = i.id
      ${isPrivileged ? '' : 'WHERE i.user_id = ?'}
      GROUP BY i.vendor_name, i.status
    `).all(...(isPrivileged ? [] : [uid]));

    const voucherDues = db.prepare(`
      SELECT
        supplier as vendor_name,
        -- What the vendor is actually owed, GST included.
        SUM(CAST(COALESCE(NULLIF(gross_amount, ''), basic_amount) AS REAL)) as total_dues,
        CASE
          WHEN status = 'approved' THEN 'approved'
          ELSE 'pending'
        END as status,
        MAX(created_at) as last_updated,
        approver1_name,
        approver1_status,
        approver1_date,
        approver2_name,
        approver2_status,
        approver2_date
      FROM voucher_requests
      WHERE status IN ('approved', 'pending', 'pending_approval_1', 'pending_approval_2')${vAnd}
      GROUP BY supplier, status, approver1_name, approver1_status, approver1_date, approver2_name, approver2_status, approver2_date
    `).all(...vArg);

    // Combine both
    const vendorDues = [...invoiceDues, ...voucherDues];

    // For the tiles: a few weeks of claims as a sparkline each, and how long pending claims have waited.
    const claimRows = db.prepare(`
      SELECT status, created_at, approver1_date, approver2_date, gross_amount, basic_amount
      FROM voucher_requests
      WHERE status != 'draft'${vAnd}
    `).all(...vArg);

    res.json({
      totalDues: totalDues,
      pendingInvoices: pendingInvoicesCount.count + pendingVouchersCount.count,
      approvedInvoices: approvedInvoicesCount.count + approvedVouchersCount.count,
      vendorDues,
      recentActivity: buildRecentActivity(vAnd, vArg),
      trend: buildTrend(claimRows),
      aging: buildAging(claimRows),
    });
  } catch (error) {
    console.error('Dashboard error:', error);
    res.status(500).json({ error: 'Failed to fetch dashboard data' });
  }
});

// Get PO budget tracking
router.get('/po-budget', authenticateToken, (req, res) => {
  try {

    // Query purchase_orders and calculate utilization from voucher_requests
    const poBudgetData = db.prepare(`
        SELECT 
            po.po_number as poNumber,
            po.vendor_name as vendorName,
            CAST(po.total_budget AS REAL) as totalAmount,
            COALESCE(used.amount, 0) as usedAmount,
            COALESCE(used.count, 0) as invoiceCount
        FROM purchase_orders po
        LEFT JOIN (
            SELECT 
                po_number, 
                -- A PO is committed at the gross amount, so that is what consumes it.
                SUM(CAST(COALESCE(NULLIF(gross_amount, ''), basic_amount) AS REAL)) as amount,
                COUNT(*) as count
            FROM voucher_requests
            WHERE status != 'rejected' AND po_number IS NOT NULL
            GROUP BY po_number
        ) used ON po.po_number = used.po_number
        WHERE po.status != 'closed'
    `).all();

    const poBudgetWithTotals = poBudgetData.map(po => {
      const remainingAmount = po.totalAmount - po.usedAmount;
      const utilizationPercent = po.totalAmount > 0
        ? ((po.usedAmount / po.totalAmount) * 100).toFixed(1)
        : '0.0';

      return {
        ...po,
        remainingAmount,
        utilizationPercent
      };
    });

    res.json(poBudgetWithTotals);
  } catch (error) {
    console.error('PO Budget error:', error);
    res.status(500).json({ error: 'Failed to fetch PO budget data' });
  }
});

// What a PO's budget has gone on, for the donut in the PO detail. It lists claims, so it is limited
// to the roles that can open the Purchase Orders page.
router.get('/po-budget/:poNumber/breakdown', authenticateToken, authorizeRoles('admin', 'manager', 'coordinator'), (req, res) => {
  try {
    const po = db.prepare(`
      SELECT po_number, vendor_name, CAST(total_budget AS REAL) as totalAmount
      FROM purchase_orders
      WHERE po_number = ?
      LIMIT 1
    `).get(req.params.poNumber);
    if (!po) return res.json({ found: false });

    const rows = db.prepare(`
      SELECT id, jcc_number, supplier, status, gross_amount, basic_amount
      FROM voucher_requests
      WHERE po_number = ? AND status != 'rejected'
    `).all(po.po_number);

    res.json({ found: true, poNumber: po.po_number, vendorName: po.vendor_name, ...buildPoBreakdown(po.totalAmount, rows) });
  } catch (error) {
    console.error('PO breakdown error:', error);
    res.status(500).json({ error: 'Failed to fetch the PO breakdown' });
  }
});

// Get budget status for a single PO number (used by claim form for real-time warning)
// Optional query param: ?claimAmount=<number> — if provided, also checks whether
// existing_used + new_claim would exceed the budget (wouldExceed flag).
router.get('/po-budget/:poNumber', authenticateToken, (req, res) => {
  try {
    const { poNumber } = req.params;
    const claimAmount = parseFloat(req.query.claimAmount) || 0;
    // A claim being edited and sent again: leave its old amount out, or it is counted twice.
    const excludeClaim = Number.parseInt(req.query.excludeClaim, 10) || 0;

    // Any casing, as resubmit accepts it: the number may be typed by hand there.
    const po = db.prepare(`
      SELECT po_number, vendor_name, CAST(total_budget AS REAL) as totalAmount
      FROM purchase_orders
      WHERE UPPER(TRIM(po_number)) = UPPER(TRIM(?)) AND status != 'closed'
      LIMIT 1
    `).get(poNumber);

    if (!po) {
      return res.json({ found: false });
    }

    // Must match the PO Budget Tracking table exactly. If this counted basic while the
    // dashboard counted gross, one PO would report two different utilisations and the
    // over-budget warning would fire late — after the tax had taken it past the ceiling.
    const used = db.prepare(`
      SELECT COALESCE(SUM(CAST(COALESCE(NULLIF(gross_amount, ''), basic_amount) AS REAL)), 0) as usedAmount,
             COUNT(*) as claimCount
      FROM voucher_requests
      WHERE po_number = ? AND status != 'rejected' AND id != ?
    `).get(po.po_number, excludeClaim);

    const usedAmount = used?.usedAmount || 0;
    const totalAmount = po.totalAmount || 0;
    const remainingAmount = totalAmount - usedAmount;
    const utilizationPercent = totalAmount > 0
      ? parseFloat(((usedAmount / totalAmount) * 100).toFixed(1))
      : 0;

    // Would this new claim push the PO over budget?
    const wouldExceed = claimAmount > 0 && totalAmount > 0 && (usedAmount + claimAmount) > totalAmount;
    const amountAfterClaim = usedAmount + claimAmount;

    res.json({
      found: true,
      poNumber: po.po_number,
      vendorName: po.vendor_name,
      totalAmount,
      usedAmount,
      remainingAmount,
      utilizationPercent,
      claimCount: used?.claimCount || 0,
      isExceeded: remainingAmount < 0,
      isNearLimit: utilizationPercent >= 90 && remainingAmount >= 0,
      wouldExceed,
      amountAfterClaim,
    });
  } catch (error) {
    console.error('PO Budget check error:', error);
    res.status(500).json({ error: 'Failed to check PO budget' });
  }
});

export default router;

