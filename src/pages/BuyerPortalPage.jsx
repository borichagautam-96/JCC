import React, { useState, useEffect, useCallback } from 'react';
import { Search, Eye } from 'lucide-react';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import { useDialog } from '../components/DialogProvider';
import { formatDate } from '../utils/datetime';

// The buyer's view of their own purchase orders.
//
// One page rather than two: a buyer's question is almost always "how much of my PO is
// left, and what is being charged to it" — splitting the budget from the claims would
// mean answering it across two screens.
//
// Everything here is read-only except the acknowledgement, which is the buyer's reply
// to whoever raised the claim: received and correct, or something is wrong. It does not
// approve or block anything — the claim is already approved by the time a buyer sees it.

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const ACK_BADGE = {
    pending: { cls: 'bg-slate-100 text-slate-700', label: 'Not yet reviewed' },
    received: { cls: 'bg-green-100 text-green-800', label: '✓ Received' },
    issue_raised: { cls: 'bg-orange-100 text-orange-800', label: '⚠ Issue raised' },
};

const STATUS_BADGE = {
    approved: { cls: 'bg-green-100 text-green-800', label: 'Approved' },
    processed: { cls: 'bg-blue-100 text-blue-800', label: 'Processed' },
    pending_approval_1: { cls: 'bg-amber-100 text-amber-800', label: 'Pending Manager' },
    pending_approval_2: { cls: 'bg-amber-100 text-amber-800', label: 'Pending Final Approval' },
    recalled: { cls: 'bg-orange-100 text-orange-800', label: 'Recalled' },
};

// Utilisation drives the colour: a PO close to its ceiling is the thing a buyer needs to
// notice without reading the numbers.
const barTone = (pct) => (pct >= 90 ? '#DC2626' : pct >= 75 ? '#D97706' : '#16A34A');

// Label/value pairs for the detail modal. Blank values are dropped rather than
// shown as empty rows — a buyer checking a claim wants what IS there.
const ViewGrid = ({ rows }) => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.6rem 1rem' }}>
        {rows.filter(([, v]) => v != null && String(v).trim() !== '').map(([label, value]) => (
            <div key={label + String(value)} style={{ minWidth: 0 }}>
                <div className="text-muted" style={{ fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    {label}
                </div>
                <div style={{ fontSize: '0.86rem', fontWeight: 600, overflowWrap: 'anywhere' }}>{value}</div>
            </div>
        ))}
    </div>
);

const BuyerPortalPage = () => {
    const { getToken, user } = useAuth();
    const dialog = useDialog();
    const [pos, setPos] = useState([]);
    const [claims, setClaims] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [poFilter, setPoFilter] = useState('all');
    const [search, setSearch] = useState('');
    const [viewClaim, setViewClaim] = useState(null);
    const [viewLoading, setViewLoading] = useState(false);

    const authHeaders = (extra = {}) => ({
        Authorization: `Bearer ${getToken()}`,
        'X-Device-ID': getDeviceId(),
        ...extra,
    });

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const [poRes, claimRes] = await Promise.all([
                fetch('/api/jcc/buyer/pos', { headers: authHeaders() }),
                fetch('/api/jcc/buyer/claims', { headers: authHeaders() }),
            ]);
            if (!poRes.ok) throw new Error((await poRes.json().catch(() => ({}))).error || 'Unable to load your purchase orders.');
            setPos(await poRes.json());
            setClaims(claimRes.ok ? await claimRes.json() : []);
        } catch (e) {
            // Clear rather than leave stale figures under a failed load — a buyer acting
            // on a budget number that did not refresh is worse than an empty screen.
            setPos([]);
            setClaims([]);
            setError(e.message || 'Unable to load your purchase orders.');
        } finally {
            setLoading(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => { load(); }, [load]);

    // The server stores the diff as JSON. Bad JSON must not take the page down,
    // so a parse failure just means "no detail to show".
    const corrections = (claim) => {
        if (!claim.last_correction_summary) return [];
        try {
            const parsed = JSON.parse(claim.last_correction_summary);
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    };

    const showChanges = async (claim) => {
        const list = corrections(claim);
        const jccId = claim.jcc_number || `JCC${String(claim.id).padStart(4, '0')}`;
        const who = claim.last_corrected_by ? ` by ${claim.last_corrected_by}` : '';
        const when = claim.last_corrected_at ? ` on ${formatDate(claim.last_corrected_at)}` : '';
        await dialog.alert(
            list.length
                ? `${jccId} was corrected${who}${when}:\n\n`
                  + list.map((c) => `• ${c.label}\n    was:  ${c.from}\n    now:  ${c.to}`).join('\n\n')
                : `${jccId} was resubmitted${who}${when}, but no field values changed.`,
            { title: 'What changed', variant: 'info' });
    };

    const acknowledge = async (claim, received) => {
        const jccId = claim.jcc_number || `JCC${String(claim.id).padStart(4, '0')}`;
        let note = null;

        if (received) {
            const ok = await dialog.confirm(
                `Confirm you have received ${jccId} and it is correct?\n\n`
                + 'The person who raised the claim will be told.',
                { title: 'Confirm receipt', confirmLabel: 'Yes, received' });
            if (!ok) return;
        } else {
            note = await dialog.prompt(
                `What is wrong with ${jccId}?\n\n`
                + 'This goes straight to the person who raised it, so be specific.',
                { title: 'Report an issue', multiline: true });
            // An issue with no description leaves the claimant nothing to act on.
            if (note == null || !String(note).trim()) return;
        }

        setBusy(true);
        try {
            const res = await fetch(`/api/jcc/buyer/claims/${claim.id}/acknowledge`, {
                method: 'POST',
                headers: authHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({ received, note: note || undefined }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not record your response.');
            await dialog.alert(data.message, {
                title: received ? 'Receipt confirmed' : 'Issue reported',
                variant: received ? 'success' : 'warning',
            });
            await load();
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        } finally {
            setBusy(false);
        }
    };

    const download = async (claim, kind) => {
        const jccId = claim.jcc_number || `JCC${String(claim.id).padStart(4, '0')}`;
        const isInvoice = kind === 'invoice';
        const url = isInvoice
            ? `/api/jcc/voucher-file/${claim.id}`
            : `/api/jcc/download-jcc-pdf/${claim.id}`;
        try {
            const res = await fetch(url, { headers: authHeaders() });
            if (!res.ok) {
                const detail = await res.json().catch(() => ({}));
                await dialog.alert(
                    detail.error
                        || (res.status === 404 && isInvoice
                            ? 'No invoice was attached to this claim.'
                            : `Could not download the file (error ${res.status}).`),
                    { title: 'Download failed', variant: 'error' });
                return;
            }
            const blob = await res.blob();
            // Named for the reader, not by the internal 'voucher-<timestamp>' filename —
            // the same naming the emailed copy uses.
            const ext = isInvoice
                ? (blob.type.includes('pdf') ? '.pdf' : blob.type.includes('png') ? '.png' : '.jpg')
                : '.pdf';
            const label = isInvoice
                ? `Invoice-${String(claim.invoice_number || jccId).replace(/[^A-Za-z0-9._-]+/g, '_')}${ext}`
                : `${jccId}.pdf`;

            const objectUrl = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = objectUrl;
            a.download = label;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => window.URL.revokeObjectURL(objectUrl), 30000);
        } catch (e) {
            await dialog.alert('Could not download the file. Check your connection and try again.',
                { title: 'Download failed', variant: 'error' });
        }
    };

    // Search covers every column the table shows, plus the buyer's own note — the
    // point is "find it by whatever I remember about it", not by one blessed field.
    const matchesSearch = (c) => {
        const q = search.trim().toLowerCase();
        if (!q) return true;
        const ack = ACK_BADGE[String(c.buyer_ack_status || 'pending').toLowerCase()]?.label || '';
        const status = STATUS_BADGE[c.status]?.label || c.status || '';
        return [
            c.jcc_number, `JCC${String(c.id).padStart(4, '0')}`,
            c.supplier, c.invoice_number, c.po_number, c.raised_by,
            status, ack, c.buyer_ack_note, c.prior_buyer_ack_note, c.buyer_ack_by,
            // Amounts searchable both as typed (1180) and as displayed (1,180.00).
            c.gross_amount, c.basic_amount,
            money(c.gross_amount || c.basic_amount),
        ].filter((v) => v != null).some((v) => String(v).toLowerCase().includes(q));
    };

    const visibleClaims = claims
        .filter((c) => poFilter === 'all' || c.po_number === poFilter)
        .filter(matchesSearch);

    // The list endpoint returns a summary; the full claim comes from the shared
    // voucher route, which already scopes buyers to their own POs server-side.
    const openClaim = async (claim) => {
        setViewClaim({ ...claim, _partial: true });
        setViewLoading(true);
        try {
            const res = await fetch(`/api/jcc/vouchers/${claim.id}`, { headers: authHeaders() });
            if (res.ok) setViewClaim({ ...claim, ...(await res.json()) });
        } catch {
            // Keep the summary already on screen rather than blanking the modal.
        } finally {
            setViewLoading(false);
        }
    };
    const badge = (map, key) => map[key] || { cls: 'bg-slate-100 text-slate-700', label: key || '—' };
    const awaiting = claims.filter((c) => c.buyer_ack_status === 'pending'
        && ['approved', 'processed'].includes(c.status)).length;

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <div className="page-header">
                    <div>
                        <h1 className="page-title">My Purchase Orders</h1>
                        <p className="page-subtitle">
                            Your POs, what has been charged against them, and claims awaiting your confirmation
                        </p>
                    </div>
                    <button className="btn btn-outline" onClick={load} disabled={loading}>
                        {loading ? 'Loading…' : 'Refresh'}
                    </button>
                </div>

                {error && (
                    <div className="glass-card" style={{ marginBottom: '1rem', borderLeft: '4px solid #DC2626' }}>
                        <strong style={{ color: '#DC2626' }}>{error}</strong>
                    </div>
                )}

                {/* Surfaced above everything: this is the one thing on the page that
                    needs the buyer to act. */}
                {awaiting > 0 && (
                    <div className="glass-card" style={{
                        marginBottom: '1rem', borderLeft: '4px solid #D97706',
                        background: 'var(--warn-banner-bg, rgba(245,158,11,0.10))',
                    }}>
                        <strong style={{ color: 'var(--text-strong)' }}>
                            {awaiting} claim{awaiting === 1 ? '' : 's'} awaiting your confirmation
                        </strong>
                        <div className="text-muted" style={{ fontSize: '0.84rem', marginTop: '0.2rem' }}>
                            Confirm you received them, or report an issue so the claimant can correct it.
                        </div>
                    </div>
                )}

                {/* ── Purchase orders ── */}
                <div className="glass-card" style={{ marginBottom: '1rem' }}>
                    <h3 style={{ marginTop: 0, color: 'var(--text-strong)', fontSize: '1.05rem' }}>
                        Purchase orders
                    </h3>
                    <div className="table-container table-scroll" style={{ maxHeight: '20rem' }}>
                        <table className="table">
                            <thead>
                                <tr>
                                    <th>PO Number</th><th>Vendor</th>
                                    <th style={{ textAlign: 'right' }}>Total</th>
                                    <th style={{ textAlign: 'right' }}>Used</th>
                                    <th style={{ textAlign: 'right' }}>Remaining</th>
                                    <th style={{ width: '170px' }}>Utilisation</th>
                                    <th>Claims</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading && pos.length === 0 ? (
                                    <tr><td colSpan="7" className="text-center" style={{ padding: '2rem', color: 'var(--text-muted)' }}>Loading…</td></tr>
                                ) : pos.length === 0 ? (
                                    <tr><td colSpan="7" className="text-center" style={{ padding: '2rem', color: 'var(--text-muted)' }}>
                                        No purchase orders are assigned to you.
                                    </td></tr>
                                ) : pos.map((po) => {
                                    const pct = Number(po.utilizationPercent) || 0;
                                    return (
                                        <tr key={po.po_number}>
                                            <td style={{ fontWeight: 600, color: 'var(--text-strong)' }}>{po.po_number}</td>
                                            <td>{po.vendor_name || '—'}</td>
                                            <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{money(po.totalAmount)}</td>
                                            <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--text-muted)' }}>{money(po.usedAmount)}</td>
                                            <td style={{
                                                textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 700,
                                                color: po.remainingAmount > 0 ? '#16A34A' : '#DC2626',
                                            }}>
                                                {money(po.remainingAmount)}
                                            </td>
                                            <td>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                    <div style={{ flex: 1, height: '8px', borderRadius: '999px', background: 'var(--surface-2)', overflow: 'hidden' }}>
                                                        <div style={{ width: `${Math.min(pct, 100)}%`, height: '100%', background: barTone(pct) }} />
                                                    </div>
                                                    <span style={{ fontSize: '0.78rem', fontVariantNumeric: 'tabular-nums' }}>{pct}%</span>
                                                </div>
                                            </td>
                                            <td>
                                                {po.claimCount > 0 ? (
                                                    <button className="btn btn-sm btn-outline"
                                                            onClick={() => setPoFilter(po.po_number)}>
                                                        {po.claimCount}
                                                    </button>
                                                ) : <span className="text-muted">0</span>}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* ── Claims ── */}
                <div className="glass-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                        <h3 style={{ margin: 0, color: 'var(--text-strong)', fontSize: '1.05rem' }}>
                            Claims on my POs
                        </h3>
                        {poFilter !== 'all' && (
                            <button className="btn btn-sm btn-outline" onClick={() => setPoFilter('all')}>
                                Showing {poFilter} — show all
                            </button>
                        )}
                    </div>
                    <p className="text-muted" style={{ fontSize: '0.82rem', margin: '0.3rem 0 0.75rem' }}>
                        Amounts are gross — what is actually payable, and what consumes your PO budget.
                    </p>

                    {/* Searches every column, so a buyer can find a claim by whatever they
                        happen to remember — supplier, invoice number, amount, PO, status.
                        Styled to match the search on Claim History rather than inventing
                        a second look for the same job. */}
                    <div className="relative" style={{ marginBottom: '0.6rem' }}>
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                        <input
                            type="text"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Search JCC, supplier, invoice, PO, amount, status…"
                            aria-label="Search claims"
                            className="premium-search-field w-full rounded-lg border border-slate-300 bg-white py-3 pl-10 pr-4 text-sm text-slate-700 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
                        />
                    </div>
                    {search.trim() && (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                                      gap: '0.75rem', marginBottom: '0.75rem' }}>
                            <p className="text-muted" style={{ fontSize: '0.82rem', margin: 0 }}>
                                Found {visibleClaims.length} result{visibleClaims.length !== 1 ? 's' : ''}
                            </p>
                            <button className="btn btn-sm btn-outline" onClick={() => setSearch('')}>
                                Clear
                            </button>
                        </div>
                    )}

                    <div className="table-container table-scroll" style={{ maxHeight: '26rem' }}>
                        <table className="table">
                            <thead>
                                <tr>
                                    <th style={{ whiteSpace: 'nowrap' }}>JCC</th>
                                    <th>Supplier</th><th>Invoice</th>
                                    <th style={{ textAlign: 'right' }}>Amount</th>
                                    <th>PO</th><th>Raised by</th><th>Status</th><th>Your response</th>
                                    <th style={{ textAlign: 'center', width: '210px' }}>Action</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading && claims.length === 0 ? (
                                    <tr><td colSpan="9" className="text-center" style={{ padding: '2rem', color: 'var(--text-muted)' }}>Loading…</td></tr>
                                ) : visibleClaims.length === 0 ? (
                                    <tr><td colSpan="9" className="text-center" style={{ padding: '2rem', color: 'var(--text-muted)' }}>
                                        {claims.length === 0
                                            ? 'No claims have been raised against your POs.'
                                            : search.trim()
                                                ? `No claims match “${search.trim()}”.`
                                                : 'No claims for this PO.'}
                                    </td></tr>
                                ) : visibleClaims.map((c) => {
                                    // Only a finally-approved claim can be acknowledged — that is
                                    // the point at which the buyer receives the JCC PDF.
                                    const answered = String(c.buyer_ack_status || 'pending').toLowerCase() !== 'pending';
                                    // A response is given once, so once it is recorded the buttons
                                    // go away rather than offering a click the server will reject.
                                    const canRespond = ['approved', 'processed'].includes(c.status) && !answered;
                                    const ack = badge(ACK_BADGE, c.buyer_ack_status || 'pending');
                                    return (
                                        <tr key={c.id}>
                                            <td style={{ fontWeight: 600, color: 'var(--text-strong)', whiteSpace: 'nowrap' }}>
                                                {c.jcc_number || `JCC${String(c.id).padStart(4, '0')}`}
                                            </td>
                                            <td style={{ maxWidth: '150px', overflowWrap: 'anywhere' }}>{c.supplier}</td>
                                            <td style={{ maxWidth: '130px', overflowWrap: 'anywhere' }}>{c.invoice_number || '—'}</td>
                                            <td style={{ textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                                                {money(c.gross_amount || c.basic_amount)}
                                            </td>
                                            <td>{c.po_number}</td>
                                            <td>{c.raised_by}</td>
                                            <td>
                                                <span className={`px-2 py-1 rounded text-xs font-semibold ${badge(STATUS_BADGE, c.status).cls}`}>
                                                    {badge(STATUS_BADGE, c.status).label}
                                                </span>
                                            </td>
                                            <td>
                                                <span className={`px-2 py-1 rounded text-xs font-semibold ${ack.cls}`}>{ack.label}</span>
                                                {/* Their response was cleared because the claim was corrected.
                                                    Without this the row would read "Not yet reviewed" on a claim
                                                    they know they complained about. */}
                                                {!answered && c.prior_buyer_ack_note && (
                                                    <div style={{ fontSize: '0.72rem', marginTop: '0.3rem', maxWidth: '210px',
                                                                  color: 'var(--text-muted)' }}>
                                                        <span style={{ color: '#B45309', fontWeight: 600 }}>Corrected since your report:</span>
                                                        <br />&ldquo;{c.prior_buyer_ack_note}&rdquo;
                                                        {/* Naming the changed fields inline answers "what changed?"
                                                            at a glance; the before/after values are one click away. */}
                                                        {corrections(c).length > 0 && (
                                                            <div style={{ marginTop: '0.3rem' }}>
                                                                <span style={{ color: 'var(--text-strong)' }}>
                                                                    Changed: {corrections(c).map((x) => x.label).join(', ')}
                                                                </span>
                                                                <br />
                                                                <button type="button" onClick={() => showChanges(c)}
                                                                        style={{ background: 'none', border: 'none', padding: 0,
                                                                                 color: '#2563EB', cursor: 'pointer',
                                                                                 fontSize: '0.72rem', textDecoration: 'underline' }}>
                                                                    see before / after
                                                                </button>
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                                {/* The note is the whole point of raising an issue —
                                                    shown so the buyer can see what they reported. */}
                                                {c.buyer_ack_note && (
                                                    <div className="text-muted" style={{ fontSize: '0.74rem', marginTop: '0.2rem', maxWidth: '200px' }}>
                                                        {c.buyer_ack_note}
                                                    </div>
                                                )}
                                                {c.buyer_ack_at && (
                                                    <div className="text-muted" style={{ fontSize: '0.72rem' }}>
                                                        {formatDate(c.buyer_ack_at)}
                                                    </div>
                                                )}
                                            </td>
                                            <td>
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', alignItems: 'center' }}>
                                                    {canRespond && (
                                                        <>
                                                            {/* Responding and downloading are different jobs, so they
                                                                sit on their own lines rather than wrapping into one
                                                                pile that makes every row four buttons tall. */}
                                                            <div style={{ display: 'flex', gap: '0.35rem' }}>
                                                            <button className="btn-ack btn-ack-received" disabled={busy}
                                                                    onClick={() => acknowledge(c, true)}
                                                                    title="Confirm you received this JCC and it is correct">
                                                                ✓ Received
                                                            </button>
                                                            <button className="btn-ack btn-ack-issue" disabled={busy}
                                                                    onClick={() => acknowledge(c, false)}
                                                                    title="Tell the claimant something is wrong with this JCC">
                                                                ⚠ Issue
                                                            </button>
                                                            </div>
                                                        </>
                                                    )}
                                                    {/* Downloads are not once-only: the buyer may need the
                                                        paperwork again long after they have responded. */}
                                                    {['approved', 'processed'].includes(c.status) && (
                                                        <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
                                                            {/* The whole claim, for a buyer who wants to check the
                                                                detail before confirming receipt. Icon-only and
                                                                unboxed, like the eye on Claim History — it is a
                                                                neutral action, not one of the coloured choices. */}
                                                            <button
                                                                onClick={() => openClaim(c)}
                                                                className="btn-icon-neutral inline-flex items-center rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
                                                                title="View the full claim"
                                                                aria-label="View the full claim"
                                                            >
                                                                <Eye className="h-4 w-4" />
                                                            </button>
                                                            <button className="btn-ack btn-ack-file" disabled={busy}
                                                                    onClick={() => download(c, 'jcc')}
                                                                    title="Download the JCC PDF">
                                                                JCC
                                                            </button>
                                                            {/* Only offered when one was uploaded — a button that can
                                                                only ever say "no invoice attached" is worse than none. */}
                                                            {c.has_invoice ? (
                                                                <button className="btn-ack btn-ack-file" disabled={busy}
                                                                        onClick={() => download(c, 'invoice')}
                                                                        title="Download the supplier invoice attached to this claim">
                                                                    Invoice
                                                                </button>
                                                            ) : (
                                                                <span className="text-muted" style={{ fontSize: '0.72rem', alignSelf: 'center' }}>
                                                                    no invoice
                                                                </span>
                                                            )}
                                                        </div>
                                                    )}
                                                    {!['approved', 'processed'].includes(c.status) && (
                                                        <span className="text-muted" style={{ fontSize: '0.76rem' }}>
                                                            awaiting approval
                                                        </span>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            {/* ── Full claim ── */}
            {viewClaim && (
                <div className="modal-overlay" onClick={() => setViewClaim(null)}
                     style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', zIndex: 60,
                              display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
                              padding: '2rem 1rem', overflowY: 'auto' }}>
                    <div className="glass-card" onClick={(e) => e.stopPropagation()}
                         style={{ maxWidth: '860px', width: '100%', maxHeight: '90vh', overflowY: 'auto' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                      gap: '1rem', flexWrap: 'wrap' }}>
                            <h3 style={{ margin: 0, color: 'var(--text-strong)' }}>
                                {viewClaim.jcc_number || `JCC${String(viewClaim.id).padStart(4, '0')}`}
                                <span className={`px-2 py-1 rounded text-xs font-semibold ${badge(STATUS_BADGE, viewClaim.status).cls}`}
                                      style={{ marginLeft: '0.6rem', verticalAlign: 'middle' }}>
                                    {badge(STATUS_BADGE, viewClaim.status).label}
                                </span>
                            </h3>
                            <button className="btn btn-sm btn-outline" onClick={() => setViewClaim(null)}>Close</button>
                        </div>

                        {viewLoading && (
                            <p className="text-muted" style={{ margin: '0.75rem 0 0' }}>Loading the full claim…</p>
                        )}

                        <div className="voucher-modal-panel" style={{ marginTop: '0.75rem' }}>
                            <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Claim</div>
                            <ViewGrid rows={[
                                ['Raised by', viewClaim.raised_by || viewClaim.user_name],
                                ['Claimed by', viewClaim.claimed_by],
                                ['Department', [viewClaim.department, viewClaim.department_code].filter(Boolean).join(' · ')],
                                ['Claim date', viewClaim.claimed_date ? formatDate(viewClaim.claimed_date) : null],
                                ['Booking location', viewClaim.expense_booking_location],
                                ['Nature of expense', viewClaim.nature_of_expenses],
                                ['Category', viewClaim.jcc_category],
                            ]} />
                            {viewClaim.description && (
                                <div style={{ marginTop: '0.6rem' }}>
                                    <div className="text-muted" style={{ fontSize: '0.72rem', textTransform: 'uppercase' }}>
                                        Description / Purpose
                                    </div>
                                    <div style={{ fontSize: '0.86rem' }}>{viewClaim.description}</div>
                                </div>
                            )}
                        </div>

                        <div className="voucher-modal-panel" style={{ marginTop: '0.75rem' }}>
                            <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Invoice &amp; amounts</div>
                            <ViewGrid rows={[
                                ['Supplier', viewClaim.supplier],
                                ['Invoice no.', viewClaim.invoice_number],
                                ['Invoice date', viewClaim.invoice_date ? formatDate(viewClaim.invoice_date) : null],
                                ['PO number', viewClaim.po_number],
                                ['Basic amount', viewClaim.basic_amount != null ? money(viewClaim.basic_amount) : null],
                                ['GST rate', viewClaim.gst_rate != null ? `${viewClaim.gst_rate}%` : null],
                                ['Gross amount', viewClaim.gross_amount != null ? money(viewClaim.gross_amount) : null],
                            ]} />
                        </div>

                        {(viewClaim.project_code || viewClaim.project_name || (viewClaim.materials || []).length > 0) && (
                            <div className="voucher-modal-panel" style={{ marginTop: '0.75rem' }}>
                                <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Project details</div>
                                <ViewGrid rows={[
                                    ['Project code', viewClaim.project_code],
                                    ['Project name', viewClaim.project_name],
                                ]} />
                                {(viewClaim.materials || []).length > 0 && (
                                    <div className="table-container" style={{ marginTop: '0.6rem' }}>
                                        <table className="table table-compact">
                                            <thead>
                                                <tr><th>Description</th><th>Qty</th><th style={{ textAlign: 'right' }}>Amount</th></tr>
                                            </thead>
                                            <tbody>
                                                {viewClaim.materials.map((m, i) => (
                                                    <tr key={m.id || i}>
                                                        <td>{m.description || m.material_description || '—'}</td>
                                                        <td>{m.quantity ?? '—'}</td>
                                                        <td style={{ textAlign: 'right' }}>
                                                            {m.amount != null ? money(m.amount) : '—'}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="voucher-modal-panel" style={{ marginTop: '0.75rem' }}>
                            <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Approvals</div>
                            <ViewGrid rows={[
                                ['Approver 1', viewClaim.approver1_name],
                                ['Status', viewClaim.approver1_status],
                                ['Decided', viewClaim.approver1_date ? formatDate(viewClaim.approver1_date) : null],
                                ['Approver 2', viewClaim.approver2_name],
                                ['Status', viewClaim.approver2_status],
                                ['Decided', viewClaim.approver2_date ? formatDate(viewClaim.approver2_date) : null],
                            ]} />
                        </div>

                        {/* The buyer's own response, and what was corrected in answer to it. */}
                        <div className="voucher-modal-panel" style={{ marginTop: '0.75rem' }}>
                            <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Your response</div>
                            <ViewGrid rows={[
                                ['Response', badge(ACK_BADGE, viewClaim.buyer_ack_status || 'pending').label],
                                ['Responded on', viewClaim.buyer_ack_at ? formatDate(viewClaim.buyer_ack_at) : null],
                            ]} />
                            {viewClaim.buyer_ack_note && (
                                <div style={{ marginTop: '0.6rem', background: '#FEE2E2', borderLeft: '4px solid #DC2626',
                                              padding: '0.5rem 0.75rem', fontSize: '0.84rem' }}>
                                    <strong>Issue you reported:</strong>
                                    <div style={{ marginTop: '0.2rem' }}>{viewClaim.buyer_ack_note}</div>
                                </div>
                            )}
                            {String(viewClaim.buyer_ack_status || 'pending').toLowerCase() === 'pending'
                                && viewClaim.prior_buyer_ack_note && (
                                <div style={{ marginTop: '0.6rem', background: '#FEF3C7', borderLeft: '4px solid #F59E0B',
                                              padding: '0.5rem 0.75rem', fontSize: '0.84rem' }}>
                                    <strong>Issue you raised before this was corrected:</strong>
                                    <div style={{ marginTop: '0.2rem' }}>{viewClaim.prior_buyer_ack_note}</div>
                                </div>
                            )}
                            {corrections(viewClaim).length > 0 && (
                                <div style={{ marginTop: '0.6rem' }}>
                                    <div style={{ fontSize: '0.84rem', fontWeight: 600, marginBottom: '0.3rem' }}>
                                        Corrections made
                                        {viewClaim.last_corrected_by ? ` by ${viewClaim.last_corrected_by}` : ''}
                                        {viewClaim.last_corrected_at ? ` on ${formatDate(viewClaim.last_corrected_at)}` : ''}
                                    </div>
                                    <div className="table-container">
                                        <table className="table table-compact">
                                            <thead><tr><th>Field</th><th>Was</th><th>Now</th></tr></thead>
                                            <tbody>
                                                {corrections(viewClaim).map((c) => (
                                                    <tr key={c.label}>
                                                        <td style={{ fontWeight: 600 }}>{c.label}</td>
                                                        <td style={{ color: '#B91C1C', textDecoration: 'line-through' }}>{c.from}</td>
                                                        <td style={{ color: '#15803D', fontWeight: 600 }}>{c.to}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            )}
                        </div>

                        <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.9rem', flexWrap: 'wrap' }}>
                            <button className="btn-ack btn-ack-file" onClick={() => download(viewClaim, 'jcc')}>
                                Download JCC PDF
                            </button>
                            {Boolean(viewClaim.has_invoice) && (
                                <button className="btn-ack btn-ack-file" onClick={() => download(viewClaim, 'invoice')}>
                                    Download invoice
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default BuyerPortalPage;
