import React, { useState, useEffect, useCallback } from 'react';
import DatePicker from '../components/DatePicker';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import { useDialog } from '../components/DialogProvider';
import { formatDateTime } from '../utils/datetime';
import Select from '../components/Select';
import PageHero from '../components/PageHero';
import EmptyState from '../components/EmptyState';
import { History } from 'lucide-react';
import { format, subDays } from 'date-fns';

// Coordinator job history.
//
// The Coordinator page's six tabs are live work queues — every one filters on an
// in-flight status, so a job vanishes from all of them the moment it completes. This is
// the lookup view for everything that has already happened: search by job number,
// requestor, project or debit code, narrow by status and date, and open a row for its
// documents and full activity trail.
//
// Filtering happens on the server. Searching a truncated page would only search the
// rows that happened to be fetched, which quietly misses matches.

const STATUS_BADGE = {
    submitted: { cls: 'bg-blue-100 text-blue-800', label: 'Pending Verification' },
    returned: { cls: 'bg-orange-100 text-orange-800', label: 'Returned' },
    recalled: { cls: 'bg-slate-100 text-slate-700', label: 'Recalled' },
    rejected: { cls: 'bg-red-100 text-red-800', label: 'Rejected' },
    accepted: { cls: 'bg-teal-100 text-teal-800', label: 'Accepted (Queued)' },
    assigned: { cls: 'bg-indigo-100 text-indigo-800', label: 'Assigned' },
    printing: { cls: 'bg-purple-100 text-purple-800', label: 'Printing' },
    paused: { cls: 'bg-amber-100 text-amber-800', label: 'Paused' },
    printing_completed: { cls: 'bg-teal-100 text-teal-800', label: 'Printed' },
    ready_for_collection: { cls: 'bg-green-100 text-green-800', label: 'Ready for Collection' },
    awaiting_receipt: { cls: 'bg-amber-100 text-amber-800', label: 'Awaiting Receipt' },
    proof_review: { cls: 'bg-blue-100 text-blue-800', label: 'Proof Review' },
    rework_requested: { cls: 'bg-orange-100 text-orange-800', label: 'Rework Pending' },
    rework_printing: { cls: 'bg-purple-100 text-purple-800', label: 'Rework Printing' },
    dispatched: { cls: 'bg-purple-100 text-purple-800', label: 'In Transit' },
    completed: { cls: 'bg-green-100 text-green-800', label: 'Completed' },
    cancelled: { cls: 'bg-slate-100 text-slate-500', label: 'Cancelled' },
};

const ACTION_LABEL = {
    CREATE_PRINT_REQUEST: 'Request created',
    SUBMIT_PRINT_JOB: 'Submitted for verification',
    ACCEPT_PRINT_JOB: 'Accepted & queued',
    RETURN_PRINT_JOB: 'Returned for correction',
    REJECT_PRINT_JOB: 'Rejected',
    ASSIGN_PRINT_JOB: 'Assigned to operator',
    START_PRINTING: 'Printing started',
    PAUSE_PRINTING: 'Printing paused',
    RESUME_PRINTING: 'Printing resumed',
    COMPLETE_PRINTING: 'Printing completed',
    READY_FOR_COLLECTION: 'Ready for collection',
    DISPATCH_PRINT_JOB: 'Dispatched (courier)',
    DELIVER_PRINT_JOB: 'Delivered',
    HANDOVER_PRINT_JOB: 'Handed over',
    CONFIRM_PRINT_RECEIPT: 'Receipt confirmed',
    COMPLETE_PRINT_JOB: 'Collected & closed',
    RECALL_PRINT_JOB: 'Recalled for correction',
    RELEASE_PROOF: 'Proof copy released',
    REWORK_REQUESTED: 'Corrections reported',
    REQUEST_REWORK: 'Rework requested',
    CREATE_REWORK: 'Rework created',
    ASSIGN_REWORK: 'Rework assigned',
    START_REWORK: 'Rework started',
    COMPLETE_REWORK: 'Rework completed',
    CLONE_PRINT_REQUEST: 'Cloned from another request',
};

const PAGE_SIZE = 50;
const money = (paise) => `₹${(Number(paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

const PrintJobHistoryPage = () => {
    const { getToken } = useAuth();
    const dialog = useDialog();
    const [rows, setRows] = useState([]);
    const [total, setTotal] = useState(0);
    const [statuses, setStatuses] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [offset, setOffset] = useState(0);
    const [expanded, setExpanded] = useState(null);
    const [details, setDetails] = useState({});   // jobId -> { job, documents }
    const [logs, setLogs] = useState({});         // jobId -> events[]

    // `applied` is what the server has been asked for; the inputs are what the user is
    // still typing. Without that split every keystroke would fire a request.
    const EMPTY = { search: '', status: 'all', from: '', to: '' };
    const [draft, setDraft] = useState(EMPTY);
    const [applied, setApplied] = useState(EMPTY);

    const authHeaders = (extra = {}) => ({
        Authorization: `Bearer ${getToken()}`,
        'X-Device-ID': getDeviceId(),
        ...extra,
    });

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
            Object.entries(applied).forEach(([k, v]) => {
                if (String(v).trim() && v !== 'all') params.set(k, v);
            });
            const res = await fetch(`/api/jobs/history?${params}`, { headers: authHeaders() });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Unable to load the job history.');
            setRows(data.jobs || []);
            setTotal(data.total || 0);
            setStatuses(data.statuses || []);
        } catch (e) {
            // Clearing matters: stale rows under a new filter would read as results.
            setRows([]);
            setTotal(0);
            setError(e.message || 'Unable to load the job history.');
        } finally {
            setLoading(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [applied, offset]);

    useEffect(() => { load(); }, [load]);

    const search = () => { setOffset(0); setApplied(draft); };
    // Results follow the filters: dropdown and dates apply at once, typing waits a beat.
    useEffect(() => {
        if (JSON.stringify(draft) === JSON.stringify(applied)) return undefined;
        const onlyTyping = draft.status === applied.status && draft.from === applied.from && draft.to === applied.to;
        const t = setTimeout(() => { setOffset(0); setApplied(draft); }, onlyTyping ? 350 : 0);
        return () => clearTimeout(t);
    }, [draft, applied]);
    const ISO = 'yyyy-MM-dd';
    const quickRange = (days) => setDraft((d) => ({ ...d, from: format(days === 0 ? new Date() : subDays(new Date(), days), ISO), to: format(new Date(), ISO) }));
    const activeRange = (days) => draft.to === format(new Date(), ISO) && draft.from === format(days === 0 ? new Date() : subDays(new Date(), days), ISO);

    const exportCsv = () => {
        const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const lines = [['Job No', 'Requestor', 'Project', 'Debit code', 'Docs', 'Status', 'Submitted', 'Annexure'].map(esc).join(',')];
        rows.forEach((j) => lines.push([j.job_number || j.request_id, j.requestor_name, j.project_name, j.debit_code, j.document_count,
            (STATUS_BADGE[j.status] || {}).label || j.status, formatDateTime(j.submitted_at || j.created_at), j.annexure_no].map(esc).join(',')));
        const url = window.URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
        const a = document.createElement('a');
        a.href = url; a.download = 'job-history.csv';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(() => window.URL.revokeObjectURL(url), 5000);
    };
    const reset = () => { setOffset(0); setDraft(EMPTY); setApplied(EMPTY); };

    const toggle = async (job) => {
        if (expanded === job.id) { setExpanded(null); return; }
        setExpanded(job.id);
        if (details[job.id]) return;
        try {
            const [jobRes, logRes] = await Promise.all([
                fetch(`/api/jobs/${job.id}`, { headers: authHeaders() }),
                fetch(`/api/jobs/${job.id}/history`, { headers: authHeaders() }),
            ]);
            if (jobRes.ok) {
                const detail = await jobRes.json();
                setDetails((d) => ({ ...d, [job.id]: detail }));
            }
            if (logRes.ok) {
                const body = await logRes.json();
                setLogs((l) => ({ ...l, [job.id]: body.events || [] }));
            }
        } catch (e) {
            console.warn('detail load failed', e);
        }
    };

    const openDocument = async (jobId, docId) => {
        try {
            const res = await fetch(`/api/jobs/${jobId}/documents/${docId}/file`, { headers: authHeaders() });
            if (!res.ok) {
                const detail = await res.json().catch(() => ({}));
                await dialog.alert(detail.error || `Could not open the document (error ${res.status}).`,
                    { title: 'Cannot open document', variant: 'error' });
                return;
            }
            const url = window.URL.createObjectURL(await res.blob());
            const opened = window.open(url, '_blank', 'noopener');
            if (!opened) {
                await dialog.alert('Your browser blocked the PDF window. Allow pop-ups for this site, then try again.',
                    { title: 'Pop-up blocked', variant: 'warning' });
            }
            setTimeout(() => window.URL.revokeObjectURL(url), 60000);
        } catch (e) {
            await dialog.alert('Could not open the document. Check your connection and try again.',
                { title: 'Cannot open document', variant: 'error' });
        }
    };

    const badge = (status) => STATUS_BADGE[status] || { cls: 'bg-slate-100 text-slate-700', label: status };
    const activeFilters = Object.entries(applied)
        .filter(([k, v]) => String(v).trim() && !(k === 'status' && v === 'all')).length;
    const showing = rows.length ? `${offset + 1}–${offset + rows.length} of ${total}` : `0 of ${total}`;

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={History} title="Job History" sub="Every printing job handled at your site — searchable, whatever its status"
                    stats={[{ label: 'Matching', value: total }]}>
                    <button className="btn btn-outline" onClick={exportCsv} disabled={rows.length === 0}>Export CSV</button>
                </PageHero>

                <div className="glass-card" style={{ marginBottom: '1rem' }}>
                    <div className="pt-filters" style={{ marginBottom: 0 }}>
                        <div className="input-group is-wide">
                            <label className="input-label" htmlFor="jh-search">Search</label>
                            <input id="jh-search" className="input-field" value={draft.search}
                                   placeholder="Job no, requestor, project or debit code…"
                                   onChange={(e) => setDraft({ ...draft, search: e.target.value })}
                                   onKeyDown={(e) => e.key === 'Enter' && search()} />
                        </div>
                        <div className="input-group">
                            <label className="input-label" htmlFor="jh-status">Status</label>
                            <Select id="jh-status" className="input-field" value={draft.status}
                                    onChange={(e) => setDraft({ ...draft, status: e.target.value })}>
                                <option value="all">All statuses</option>
                                {statuses.map((s) => (
                                    <option key={s.status} value={s.status}>
                                        {badge(s.status).label} ({s.c})
                                    </option>
                                ))}
                            </Select>
                        </div>
                        <div className="input-group">
                            <label className="input-label">Submitted from</label>
                            <DatePicker value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
                        </div>
                        <div className="input-group">
                            <label className="input-label">Submitted to</label>
                            <DatePicker value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
                        </div>
                    </div>
                    <div className="pt-chips" style={{ marginTop: '0.75rem' }}>
                        {[[0, 'Today'], [7, 'Last 7 days'], [30, 'Last 30 days']].map(([d, label]) => (
                            <button key={d} type="button" className={`pt-chip${activeRange(d) ? ' is-active' : ''}`} onClick={() => quickRange(d)}>{label}</button>
                        ))}
                        {(activeFilters > 0 || JSON.stringify(draft) !== JSON.stringify(EMPTY)) && (
                            <button type="button" className="btn btn-sm btn-outline" style={{ marginLeft: 'auto' }} onClick={reset}>Clear filters</button>
                        )}
                        {loading && <span className="pt-count">Updating…</span>}
                    </div>
                </div>

                {error && (
                    <div className="glass-card mb-lg" style={{ borderLeft: '4px solid #DC2626' }}>
                        <strong style={{ color: '#DC2626' }}>{error}</strong>
                    </div>
                )}

                <div className="glass-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                        <span className="text-muted" style={{ fontSize: '0.82rem' }}>Showing {showing}</span>
                        {total > PAGE_SIZE && (
                            <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                                <button className="btn btn-sm btn-outline" disabled={offset === 0 || loading}
                                        onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>Previous</button>
                                <button className="btn btn-sm btn-outline"
                                        disabled={offset + PAGE_SIZE >= total || loading}
                                        onClick={() => setOffset(offset + PAGE_SIZE)}>Next</button>
                            </div>
                        )}
                    </div>

                    <div className="table-container">
                        <table className="table">
                            <thead>
                                <tr>
                                    <th>Job No</th>
                                    <th>Requestor</th>
                                    <th>Project / Debit</th>
                                    <th>Docs</th>
                                    <th>Status</th>
                                    <th>Submitted</th>
                                    <th>Annexure</th>
                                    <th></th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading && rows.length === 0 ? (
                                    <tr><td colSpan="8" className="text-center" style={{ padding: '2rem', color: 'var(--text-muted)' }}>Loading…</td></tr>
                                ) : rows.length === 0 ? (
                                    <tr><td colSpan="8">
                                        {activeFilters > 0
                                            ? <EmptyState icon="search" title="No jobs match these filters" hint="Widen the dates or clear the filters." action={{ label: 'Clear filters', onClick: reset }} />
                                            : <EmptyState icon="doc" title="No jobs yet" hint="Jobs appear here once requests reach your site." />}
                                    </td></tr>
                                ) : rows.map((job) => (
                                    <React.Fragment key={job.id}>
                                        <tr>
                                            <td style={{ fontWeight: 600, color: 'var(--text-strong)' }}>
                                                {job.job_number || job.request_id}
                                                {job.priority > 0 && (
                                                    <span style={{ marginLeft: '0.4rem', fontSize: '0.7rem', color: '#EA580C', fontWeight: 700 }}>RUSH</span>
                                                )}
                                            </td>
                                            <td>{job.requestor_name}{job.requestor_ps ? ` (${job.requestor_ps})` : ''}</td>
                                            <td>
                                                {job.project_name || '—'}
                                                {job.debit_code && (
                                                    <div className="text-muted" style={{ fontSize: '0.76rem' }}>{job.debit_code}</div>
                                                )}
                                            </td>
                                            <td>{job.document_count}</td>
                                            <td>
                                                <span className={`px-2 py-1 rounded text-xs font-semibold ${badge(job.status).cls}`}>
                                                    {badge(job.status).label}
                                                </span>
                                                {/* Under the status, where it belongs: who handled it only
                                                    matters once the job has actually reached an operator. */}
                                                {job.operator_name && (
                                                    <div className="text-muted" style={{ fontSize: '0.76rem', marginTop: '0.15rem' }}>
                                                        {job.operator_name}
                                                    </div>
                                                )}
                                            </td>
                                            <td style={{ fontSize: '0.82rem' }}>{formatDateTime(job.submitted_at || job.created_at)}</td>
                                            <td style={{ fontSize: '0.82rem' }}>
                                                {job.annexure_no
                                                    ? <>{job.annexure_no}<br /><span className="text-muted">{money(job.annexure_total_paise)}</span></>
                                                    : '—'}
                                            </td>
                                            <td>
                                                <button className="btn btn-sm btn-outline" onClick={() => toggle(job)}>
                                                    {expanded === job.id ? 'Hide' : 'View'}
                                                </button>
                                            </td>
                                        </tr>
                                        {expanded === job.id && (
                                            <tr>
                                                <td colSpan="8" style={{ background: 'var(--surface-2)', padding: '1rem' }}>
                                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1.25rem' }}>
                                                        <div>
                                                            <div style={{ fontWeight: 700, marginBottom: '0.5rem', fontSize: '0.9rem', color: 'var(--text-strong)' }}>Documents</div>
                                                            {(details[job.id]?.documents || []).length === 0 ? (
                                                                <span className="text-muted" style={{ fontSize: '0.84rem' }}>Loading…</span>
                                                            ) : (
                                                                <table className="table table-compact">
                                                                    <thead>
                                                                        <tr><th>Document</th><th>Qty</th><th>Pages</th><th>Size/GSM</th><th>Colour</th><th>PDF</th></tr>
                                                                    </thead>
                                                                    <tbody>
                                                                        {details[job.id].documents.map((d) => (
                                                                            <tr key={d.id}>
                                                                                <td style={{ fontWeight: 600 }}>{d.document_name}</td>
                                                                                <td>{d.quantity}</td>
                                                                                <td>{d.num_pages}</td>
                                                                                <td>{[d.paper_size, d.paper_gsm].filter(Boolean).join(' / ') || '—'}</td>
                                                                                <td>{d.color_mode || '—'}</td>
                                                                                <td>
                                                                                    <button className="btn btn-sm btn-outline"
                                                                                            onClick={() => openDocument(job.id, d.id)}>Open</button>
                                                                                </td>
                                                                            </tr>
                                                                        ))}
                                                                    </tbody>
                                                                </table>
                                                            )}
                                                        </div>
                                                        <div>
                                                            <div style={{ fontWeight: 700, marginBottom: '0.5rem', fontSize: '0.9rem', color: 'var(--text-strong)' }}>Activity Log</div>
                                                            {(logs[job.id] || []).length === 0 ? (
                                                                <span className="text-muted" style={{ fontSize: '0.84rem' }}>No recorded activity.</span>
                                                            ) : (
                                                                <ul style={{ listStyle: 'none', padding: 0, margin: 0, fontSize: '0.82rem' }}>
                                                                    {logs[job.id].map((ev) => (
                                                                        <li key={ev.id} style={{ padding: '0.35rem 0', borderBottom: '1px solid var(--border)' }}>
                                                                            <strong>{ACTION_LABEL[ev.action] || ev.action}</strong>
                                                                            <span className="text-muted"> — {ev.user_name || 'System'} · {formatDateTime(ev.created_at)}</span>
                                                                            {ev.details && <div className="text-muted">{ev.details}</div>}
                                                                        </li>
                                                                    ))}
                                                                </ul>
                                                            )}
                                                        </div>
                                                    </div>
                                                </td>
                                            </tr>
                                        )}
                                    </React.Fragment>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default PrintJobHistoryPage;
