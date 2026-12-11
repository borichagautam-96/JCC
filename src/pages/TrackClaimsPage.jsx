import React, { useState, useEffect } from 'react';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import { useDialog } from '../components/DialogProvider';
import { useNavigate } from 'react-router-dom';
import '../voucher-styles.css';
import { daysSince, parseServerDate } from '../utils/datetime';
import KpiCard from '../components/KpiCard';
import LinearGauge from '../components/charts/LinearGauge';
import PageSkeleton from '../components/PageSkeleton';
import ApprovalJourney, { claimStage } from '../components/ApprovalJourney';

// ── date/duration helpers ──
const DAY_MS = 86400000;

const compactDate = (v) => {
    const d = parseServerDate(v);
    if (!d) return '';
    return d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const daysBetween = (from, to) => {
    const a = parseServerDate(from), b = parseServerDate(to);
    if (!a || !b) return null;
    return Math.max(0, Math.floor((b - a) / DAY_MS));
};
const elapsedDays = (from) => Math.max(0, daysSince(from) ?? 0);
const overdueColor = (days) => (days >= 4 ? '#DC2626' : days >= 2 ? '#D97706' : '#64748B');
const durLabel = (d) => (d === null ? '' : d === 0 ? 'same day' : `${d} day${d === 1 ? '' : 's'}`);

const ACTIVE_STATUSES = ['pending_approval_1', 'pending_approval_2', 'info_requested'];
const COMPLETED_STATUSES = ['approved', 'processed'];
const TRACKED_STATUSES = [...ACTIVE_STATUSES, ...COMPLETED_STATUSES];
const COMPLETED_LIMIT = 30; // most recent completed claims to keep in the log
const REMIND_MIN_DAYS = 3;  // reminder allowed only after the approver has held it this long

const TrackClaimsPage = () => {
    const { getToken, user } = useAuth();
    const dialog = useDialog();
    const navigate = useNavigate();
    const [claims, setClaims] = useState([]);
    const [loading, setLoading] = useState(true);
    const [remindingId, setRemindingId] = useState(null);
    // Claims reminded in this visit: their button stays on "Reminder sent" (the server also
    // only allows one a day, so a second click would only be refused).
    const [sentIds, setSentIds] = useState(() => new Set());

    const authHeaders = () => ({ 'Authorization': `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() });

    const fetchClaims = async () => {
        try {
            const res = await fetch('/api/jcc/vouchers', { headers: authHeaders() });
            if (res.ok) {
                const data = await res.json();
                const mine = Array.isArray(data)
                    ? data.filter(v => TRACKED_STATUSES.includes(v.status) && (!user?.id || v.user_id === user.id || user?.role === 'admin'))
                    : [];
                setClaims(mine);
            }
        } catch (err) {
            console.error('Error fetching claims to track:', err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchClaims();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleRemind = async (voucher) => {
        setRemindingId(voucher.id);
        try {
            const res = await fetch(`/api/jcc/vouchers/${voucher.id}/remind`, { method: 'POST', headers: authHeaders() });
            const data = await res.json();
            if (res.ok) setSentIds((prev) => new Set(prev).add(voucher.id));
            await dialog.alert(res.ok ? (data.message || 'Reminder sent.') : (data.error || 'Could not send reminder.'));
        } catch (err) {
            console.error('Error sending reminder:', err);
            await dialog.alert('Could not send reminder. Please try again.');
        } finally {
            setRemindingId(null);
        }
    };

    const jccId = (v) => v.jcc_number || `JCC${String(v.id).padStart(4, '0')}`;

    // The steps are built as plain data first so each can be told its position: the line that
    // joins the dots draws down the card in that order.
    const renderTimeline = (v) => {
        const steps = [];
        steps.push({ key: 'sub', dotColor: '#94A3B8', label: 'Submitted', value: compactDate(v.created_at) });
        // Level 1 — reviewer approval, with who + exact time + how long it took
        if (v.approver1_status === 'approved' && v.approver1_date) {
            steps.push({ key: 'l1', dotColor: '#059669', label: `Reviewed by ${v.approver1_name || 'Manager'}`, value: `${compactDate(v.approver1_date)} · ${durLabel(daysBetween(v.created_at, v.approver1_date))}` });
        }
        // Level 2 — final approver, with who + exact time + how long after L1
        if (v.approver2_status === 'approved' && v.approver2_date) {
            steps.push({ key: 'l2', dotColor: '#059669', label: `Approved by ${v.approver2_name || 'Final Approver'}`, value: `${compactDate(v.approver2_date)} · ${durLabel(daysBetween(v.approver1_date, v.approver2_date))}` });
        }
        if (v.status === 'pending_approval_1') {
            const d = elapsedDays(v.created_at);
            steps.push({ key: 'cur', dotColor: overdueColor(d), pulsing: true, label: `Waiting ${durLabel(d)} — with ${v.approver1_name || 'Manager'}`, valueColor: overdueColor(d) });
        } else if (v.status === 'pending_approval_2') {
            const d = elapsedDays(v.approver1_date || v.created_at);
            steps.push({ key: 'cur', dotColor: overdueColor(d), pulsing: true, label: `Waiting ${durLabel(d)} — with ${v.approver2_name || 'Final Approver'}`, valueColor: overdueColor(d) });
        } else if (v.status === 'info_requested') {
            steps.push({ key: 'cur', dotColor: '#B45309', pulsing: true, label: 'More info requested — awaiting your response', valueColor: '#B45309' });
        } else if (COMPLETED_STATUSES.includes(v.status)) {
            const total = daysBetween(v.created_at, v.approver2_date);
            steps.push({ key: 'done', dotColor: '#059669', label: '✓ Fully approved', value: total !== null ? `total ${durLabel(total)}` : '', valueColor: '#059669' });
        }
        return (
            <div className="tc-timeline">
                {steps.map((s, i) => <TimelineRow key={s.key} r={i} {...s} />)}
            </div>
        );
    };

    const renderCard = (v, cardIndex = 0) => {
        const isPending = v.status === 'pending_approval_1' || v.status === 'pending_approval_2';
        const isApproved = COMPLETED_STATUSES.includes(v.status);
        const waitDays = v.status === 'pending_approval_2' ? elapsedDays(v.approver1_date || v.created_at) : elapsedDays(v.created_at);
        const accent = isApproved ? '#059669' : (isPending ? overdueColor(waitDays) : '#B45309');
        return (
            <div key={v.id} className="glass-card tc-card" style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderLeft: `4px solid ${accent}`, padding: '13px 14px', '--i': Math.min(cardIndex, 8) }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', marginBottom: '10px' }}>
                    <div>
                        <div style={{ fontWeight: 700, color: '#0066CC' }}>{jccId(v)}</div>
                        <div style={{ fontSize: '0.85rem', color: 'var(--text-body)' }}>{v.supplier || '—'}</div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                            Inv {v.invoice_number || '—'} · ₹{Number.parseFloat(v.gross_amount || v.basic_amount || 0).toLocaleString('en-IN')}
                        </div>
                    </div>
                    <span className="badge" style={{
                        background: isApproved ? '#DCFCE7' : '#FEF3C7',
                        color: isApproved ? '#166534' : '#92400E',
                        border: `1px solid ${isApproved ? '#86EFAC' : '#FCD34D'}`,
                        whiteSpace: 'nowrap'
                    }}>
                        {v.status === 'pending_approval_1' ? 'Pending Manager' : v.status === 'pending_approval_2' ? 'Pending Final' : isApproved ? '✓ Approved' : 'Info Requested'}
                    </span>
                </div>

                {/* Where the claim is, at a glance: Submitted → Manager → Final → Approved. */}
                <div style={{ padding: '2px 2px 12px' }}>
                    <ApprovalJourney compact {...claimStage(v)} liveColor={accent} />
                </div>

                <div style={{ padding: '10px 0', borderTop: '1px dashed var(--border)' }}>
                    {renderTimeline(v)}
                    {/* How long it has waited, on a scale where the tick is the day the
                        Remind button unlocks. The bar grows with the wait, past a week too. */}
                    {isPending && (
                        <div className="tc-meter">
                            <LinearGauge
                                value={waitDays}
                                max={Math.max(7, waitDays)}
                                marker={REMIND_MIN_DAYS}
                                color={overdueColor(waitDays)}
                                height={6}
                                label={`Waiting ${waitDays} ${waitDays === 1 ? 'day' : 'days'}; reminders unlock after ${REMIND_MIN_DAYS}`}
                            />
                            <div className="tc-meter-caption"><span>Reminders unlock after day {REMIND_MIN_DAYS}</span></div>
                        </div>
                    )}
                </div>

                {(isPending || v.status === 'info_requested') && (
                    <div style={{ display: 'flex', gap: '8px', marginTop: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                        {isPending && waitDays >= REMIND_MIN_DAYS && (
                            <button
                                className="btn"
                                disabled={remindingId === v.id || sentIds.has(v.id)}
                                onClick={() => handleRemind(v)}
                                style={{ background: sentIds.has(v.id) ? '#047857' : '#D97706', color: 'white', padding: '8px 14px', fontSize: '0.85rem' }}
                                title="Remind the current approver (once per day)"
                            >
                                {remindingId === v.id
                                    ? 'Sending…'
                                    : sentIds.has(v.id)
                                        ? <span className="dx-sent-pop">✓ Reminder sent</span>
                                        : <><span className="dx-bell" aria-hidden="true">🔔</span> Remind approver</>}
                            </button>
                        )}
                        {isPending && waitDays < REMIND_MIN_DAYS && (
                            <span style={{ fontSize: '0.78rem', color: 'var(--text-faint)' }}>
                                🔔 You can remind the approver after {REMIND_MIN_DAYS} days ({waitDays} so far)
                            </span>
                        )}
                        {v.status === 'info_requested' && (
                            <button
                                className="btn"
                                onClick={() => navigate('/voucher-history')}
                                style={{ background: '#B45309', color: 'white', padding: '8px 14px', fontSize: '0.85rem' }}
                            >
                                ℹ Respond
                            </button>
                        )}
                    </div>
                )}
            </div>
        );
    };

    // Split into in-progress (oldest first) and completed (most recent approvals first)
    const ts = (v) => (parseServerDate(v)?.getTime() ?? 0);
    const active = claims
        .filter(v => ACTIVE_STATUSES.includes(v.status))
        .sort((a, b) => ts(a.created_at) - ts(b.created_at));
    const completed = claims
        .filter(v => COMPLETED_STATUSES.includes(v.status))
        .sort((a, b) => ts(b.approver2_date || b.created_at) - ts(a.approver2_date || a.created_at))
        .slice(0, COMPLETED_LIMIT);

    // Headline numbers, from the same claims the cards below show.
    const waitOf = (v) => (v.status === 'pending_approval_2' ? elapsedDays(v.approver1_date || v.created_at) : elapsedDays(v.created_at));
    const waits = active.filter((v) => v.status !== 'info_requested').map(waitOf);
    const oldestWait = waits.length ? Math.max(...waits) : null;
    const turnarounds = completed.map((v) => daysBetween(v.created_at, v.approver2_date)).filter((d) => d !== null);
    const avgTurnaround = turnarounds.length ? turnarounds.reduce((a, b) => a + b, 0) / turnarounds.length : null;

    if (loading) {
        return <PageSkeleton layout="cards" />;
    }

    return (
        <div className="container page-shell fade-in">
            <div className="voucher-hero">
                <h1>Track Claims</h1>
                <p>In-progress claims — who has each one and how long it's waited — plus an approval log of recently completed claims with review &amp; approval times.</p>
            </div>

            {active.length === 0 && completed.length === 0 ? (
                <div className="glass-card" style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--text-muted)' }}>
                    <div style={{ fontSize: '2.5rem', marginBottom: '0.5rem' }}>🎉</div>
                    <h3 style={{ margin: '0 0 0.25rem 0', color: 'var(--text-strong)' }}>Nothing to track</h3>
                    <p style={{ margin: 0 }}>You have no claims in progress or recently approved.</p>
                </div>
            ) : (
                <>
                    <div className="card-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
                        <KpiCard index={0} label="In progress" value={active.length} color="var(--stat-amber)" />
                        <KpiCard index={1} label="Oldest waiting" value={oldestWait == null ? '—' : oldestWait} suffix={oldestWait === 1 ? ' day' : ' days'} color={oldestWait != null && oldestWait >= 4 ? 'var(--stat-red)' : 'var(--stat-blue)'} />
                        <KpiCard index={2} label="Completed" value={completed.length} color="var(--stat-emerald)" />
                        <KpiCard index={3} label="Avg. approval time" value={avgTurnaround == null ? '—' : avgTurnaround === 0 ? 'Same day' : `${avgTurnaround.toFixed(1)} days`} color="var(--stat-blue)" />
                    </div>

                    {/* Two clearly separate sections, one below the other: In progress first, then
                        Completed. Each is full width, with its claims laid out in a grid inside it.
                        Both always show, so an empty one says so instead of vanishing. */}
                    <div className="tc-board" style={{ gridTemplateColumns: '1fr' }}>
                        <section className="tc-panel tc-panel--active" aria-labelledby="tc-active-title">
                            <header className="tc-panel-head">
                                <h2 id="tc-active-title" className="tc-col-title">In progress <span className="tc-col-count">{active.length}</span></h2>
                                <p className="tc-panel-sub">Waiting on an approver, or on you</p>
                            </header>
                            {active.length === 0 ? (
                                <p className="tc-panel-empty">Nothing waiting — every claim of yours has been approved.</p>
                            ) : (
                                <div className="tc-panel-grid">
                                    {active.map((v, i) => renderCard(v, i))}
                                </div>
                            )}
                        </section>

                        <section className="tc-panel tc-panel--done" aria-labelledby="tc-done-title">
                            <header className="tc-panel-head">
                                <h2 id="tc-done-title" className="tc-col-title">✓ Completed <span className="tc-col-count">{completed.length}</span></h2>
                                <p className="tc-panel-sub">Approval log — fully approved claims, with review and approval times</p>
                            </header>
                            {completed.length === 0 ? (
                                <p className="tc-panel-empty">No approved claims yet.</p>
                            ) : (
                                <div className="tc-panel-grid">
                                    {completed.map((v, i) => renderCard(v, i))}
                                </div>
                            )}
                        </section>
                    </div>
                </>
            )}
        </div>
    );
};

// One step on a claim's timeline. `r` is its position: the connector line to the next step
// and the dot itself animate in that order (see .tc-* in styles/claims.css). The current step
// (`pulsing`) has a ring that pulses out from its dot.
const TimelineRow = ({ r, dotColor, label, value, valueColor, pulsing }) => (
    <div className="tc-row" style={{ '--r': r, '--tl': dotColor }}>
        <span className={`tc-dot${pulsing ? ' is-live' : ''}`} style={{ background: dotColor }} />
        <span className={`tc-row-label${pulsing ? ' is-live' : ''}`} style={valueColor ? { color: valueColor } : undefined}>{label}</span>
        {value && <span className="tc-row-value">{value}</span>}
    </div>
);

export default TrackClaimsPage;
