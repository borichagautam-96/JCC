import React, { useState, useEffect, useCallback } from 'react';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import { useDialog } from '../components/DialogProvider';
import { formatDateTime } from '../utils/datetime';
import PageSkeleton from '../components/PageSkeleton';
import PageHero from '../components/PageHero';
import EmptyState from '../components/EmptyState';
import { Cog } from 'lucide-react';

const STATUS_LABEL = {
    accepted: { cls: 'bg-sky-100 text-sky-800', label: 'Available — pick up' },
    assigned: { cls: 'bg-indigo-100 text-indigo-800', label: 'Assigned' },
    printing: { cls: 'bg-purple-100 text-purple-800', label: 'Printing' },
    paused: { cls: 'bg-amber-100 text-amber-800', label: 'Paused' },
    printing_completed: { cls: 'bg-teal-100 text-teal-800', label: 'Printed' },
    ready_for_collection: { cls: 'bg-green-100 text-green-800', label: 'Ready for Collection' },
    awaiting_receipt: { cls: 'bg-amber-100 text-amber-800', label: 'Awaiting Receipt' },
    proof_review: { cls: 'bg-blue-100 text-blue-800', label: 'Proof Review' },
    recalled: { cls: 'bg-slate-100 text-slate-700', label: 'Recalled' },
    rework_requested: { cls: 'bg-orange-100 text-orange-800', label: 'Rework Pending' },
    rework_printing: { cls: 'bg-purple-100 text-purple-800', label: 'Rework Printing' },
    sample_review: { cls: 'bg-amber-100 text-amber-800', label: 'Awaiting Sample Approval' },
    printing_remainder: { cls: 'bg-purple-100 text-purple-800', label: 'Printing Remainder' },
};

// The request as the requestor raised it.
//
// The queue row carries job number, requestor and status — enough to pick work up, but
// not enough to run it. Everything that decides HOW a job is printed and handed over
// (classification, deadline, who collects it, the special instructions) already comes
// back from /api/jobs/assigned and was simply never rendered.
//
// Grouped by what the operator does with it rather than by table column order: what to
// print, when it is due, who gets it, and any warning that changes handling.
const Field = ({ label, value, strong = false, tone = null }) => {
    const text = value == null || String(value).trim() === '' ? null : String(value);
    return (
        <div>
            <div className="text-muted" style={{ fontSize: '0.68rem', textTransform: 'uppercase',
                                                 letterSpacing: '0.04em', marginBottom: '0.1rem' }}>
                {label}
            </div>
            <div style={{ fontSize: '0.84rem', fontWeight: strong ? 700 : 500,
                          color: tone || (text ? 'var(--text-strong)' : 'var(--text-muted)') }}>
                {text || '—'}
            </div>
        </div>
    );
};

const RequestDetails = ({ job }) => {
    // A classified document changes how the printout is handled and stored, so it is
    // called out rather than sitting quietly among the other fields.
    const restricted = job.classification && !/not applicable/i.test(job.classification);

    return (
        <div style={{ padding: '0.85rem 1rem', marginBottom: '0.75rem', borderRadius: '10px',
                      background: 'var(--surface-1)', border: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.7rem', flexWrap: 'wrap' }}>
                <strong style={{ color: 'var(--text-strong)', fontSize: '0.9rem' }}>Request details</strong>
                <span className="text-muted" style={{ fontSize: '0.78rem' }}>
                    {job.request_id}{job.job_number ? ` · ${job.job_number}` : ''}
                </span>
                {restricted && (
                    <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '0.15rem 0.5rem',
                                   borderRadius: '999px', background: 'rgba(220,38,38,0.12)', color: '#B91C1C' }}>
                        {job.classification}
                    </span>
                )}
                {job.priority > 0 && (
                    <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '0.15rem 0.5rem',
                                   borderRadius: '999px', background: 'rgba(234,88,12,0.12)', color: '#C2410C' }}>
                        RUSH
                    </span>
                )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
                          gap: '0.7rem 1rem' }}>
                <Field label="Requestor" value={job.requestor_name} strong />
                <Field label="PS No." value={job.employee_id} />
                <Field label="Department" value={[job.department_name, job.department_code].filter(Boolean).join(' · ')} />
                <Field label="Debit code" value={job.debit_code} />
                <Field label="Project" value={job.project_name} />
                <Field label="DT number" value={job.dt_number} />
                <Field label="Shipset / batch" value={job.shipset_batch} />
                <Field label="Team lead" value={job.lead_name} />
                <Field label="Total pages" value={job.number_of_pages} />
                {/* EDC is the date the requestor needs it by — the one field that decides
                    what to print first. */}
                <Field label="Needed by (EDC)" value={job.edc} strong tone={job.edc ? '#B45309' : null} />
                <Field label="Purpose" value={job.purpose} />
                <Field label="Site" value={job.location_name} />
                <Field label="Submitted" value={job.submitted_at ? formatDateTime(job.submitted_at) : null} />
                <Field label="Collected by" value={job.recipient_name} />
                <Field label="Contact" value={job.recipient_contact} />
            </div>

            {(job.recipient_address || job.remarks || job.pre_printing_checklist
              || job.printing_form_available || job.vl_review || job.drp_remarks
              || job.coordinator_remarks) && (
                <div style={{ marginTop: '0.75rem', paddingTop: '0.7rem', borderTop: '1px solid var(--border)',
                              display: 'grid', gap: '0.5rem' }}>
                    {job.recipient_address && <Field label="Delivery address" value={job.recipient_address} />}
                    {job.remarks && <Field label="Requestor remarks" value={job.remarks} />}
                    {job.pre_printing_checklist && <Field label="Pre-printing checklist" value={job.pre_printing_checklist} />}
                    {job.printing_form_available && <Field label="Printing form available" value={job.printing_form_available} />}
                    {job.vl_review && <Field label="VL review" value={job.vl_review} />}
                    {job.drp_remarks && <Field label="DRP remarks" value={job.drp_remarks} />}
                    {/* The coordinator verified this job before it reached the queue; if
                        they left a note it is an instruction, not background. */}
                    {job.coordinator_remarks && (
                        <Field label="Coordinator note" value={job.coordinator_remarks} strong tone="#B45309" />
                    )}
                </div>
            )}
        </div>
    );
};

const PrintOperatorPage = () => {
    const { getToken } = useAuth();
    const dialog = useDialog();
    const [jobs, setJobs] = useState([]);
    const [details, setDetails] = useState({}); // jobId -> documents[]
    const [expanded, setExpanded] = useState(null);
    const [busy, setBusy] = useState(false);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');

    const authHeaders = (extra = {}) => ({
        Authorization: `Bearer ${getToken()}`,
        'X-Device-ID': getDeviceId(),
        ...extra,
    });

    const [reworks, setReworks] = useState({});   // job_id -> open rework

    const openReworkPdf = async (jobId, reworkRowId) => {
        try {
            const res = await fetch(`/api/jobs/${jobId}/reworks/${reworkRowId}/file`, { headers: authHeaders() });
            if (!res.ok) {
                const detail = await res.json().catch(() => ({}));
                await dialog.alert(detail.error || `Could not open the revised PDF (error ${res.status}).`,
                    { title: 'Cannot open document', variant: 'error' });
                return;
            }
            const blob = await res.blob();
            const url = window.URL.createObjectURL(blob);
            window.open(url, '_blank', 'noopener');
            setTimeout(() => window.URL.revokeObjectURL(url), 60000);
        } catch (e) {
            console.warn('open rework pdf failed', e);
        }
    };

    const fetchJobs = useCallback(async () => {
        try {
            const [res, rw] = await Promise.all([
                fetch('/api/jobs/assigned', { headers: authHeaders() }),
                fetch('/api/jobs/reworks/assigned', { headers: authHeaders() }),
            ]);
            if (rw.ok) {
                const rows = await rw.json();
                // Keyed by job so a row can show its rework instructions inline.
                setReworks(Object.fromEntries(rows.map((r) => [r.job_id, r])));
            }
            if (res.ok) setJobs(await res.json());
            else setJobs([]);
        } catch (e) {
            console.error('operator fetch failed', e);
        } finally {
            setLoading(false);
        }
    }, [getToken]);

    useEffect(() => {
        fetchJobs();
        const interval = setInterval(fetchJobs, 30000);
        return () => clearInterval(interval);
    }, [fetchJobs]);

    const loadDetails = async (jobId) => {
        try {
            const res = await fetch(`/api/jobs/${jobId}`, { headers: authHeaders() });
            if (res.ok) {
                const data = await res.json();
                setDetails((prev) => ({ ...prev, [jobId]: data.documents || [] }));
            }
        } catch (e) {
            console.warn('detail load failed', e);
        }
    };

    const toggle = async (job) => {
        if (expanded === job.id) { setExpanded(null); return; }
        setExpanded(job.id);
        await loadDetails(job.id);
    };

    const act = async (url, successMsg) => {
        setBusy(true);
        try {
            const res = await fetch(url, { method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }), body: '{}' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Action failed');
            await dialog.alert(successMsg || data.message, { title: 'Done', variant: 'success' });
            await fetchJobs();
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        } finally {
            setBusy(false);
        }
    };

    const toggleFinishing = async (jobId, doc) => {
        try {
            const res = await fetch(`/api/jobs/${jobId}/documents/${doc.id}/finishing`, {
                method: 'PUT',
                headers: authHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({ done: !doc.finishing_done }),
            });
            if (!res.ok) {
                const data = await res.json();
                throw new Error(data.error || 'Failed');
            }
            await loadDetails(jobId);
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        }
    };

    // Opens the CURRENT version. The server decides which file that is — once a
    // rework exists the original is superseded, and printing from it reproduces the
    // very output that was rejected.
    const openDocument = async (jobId, doc) => {
        const url = typeof doc === 'object' && doc.current_file_url
            ? doc.current_file_url
            : `/api/jobs/${jobId}/documents/${typeof doc === 'object' ? doc.id : doc}/file`;
        try {
            const res = await fetch(url, { headers: authHeaders() });
            // A silent return here is how a 403 or a 429 became "the button does
            // nothing" — the operator had no way to tell a permission problem from a
            // missing file from a dead click. Say which it is.
            if (!res.ok) {
                const detail = await res.json().catch(() => ({}));
                await dialog.alert(res.status === 429
                    ? 'Too many requests just now. Wait a moment and open it again.'
                    : detail.error || `Could not open the document (error ${res.status}).`,
                    { title: 'Cannot open document', variant: 'error' });
                return;
            }
            const blob = await res.blob();
            const objectUrl = window.URL.createObjectURL(blob);
            const opened = window.open(objectUrl, '_blank', 'noopener');
            // A blocked pop-up is indistinguishable from a broken button otherwise.
            if (!opened) await dialog.alert('Your browser blocked the PDF window. Allow pop-ups for this site, then try again.',
                { title: 'Pop-up blocked', variant: 'warning' });
            setTimeout(() => window.URL.revokeObjectURL(objectUrl), 60000);
        } catch (e) {
            console.warn('open failed', e);
            await dialog.alert('Could not open the document. Check your connection and try again.',
                { title: 'Cannot open document', variant: 'error' });
        }
    };

    // How many sets ran before the sample went out. Asked rather than assumed: an
    // operator may print two or three for a multi-part document, and the remainder is
    // computed from this so the two numbers cannot disagree.
    const sendSample = async (job) => {
        const ordered = Number(job.copies_ordered) || 0;
        const answer = await dialog.prompt(
            'How many sets have you printed and are handing over for approval?\n\n'
            + (ordered ? `${ordered} set(s) were ordered — enter fewer than that. ` : '')
            + 'The rest of the run is held until the requestor approves it.',
            { title: 'Send First copy for approval', defaultValue: '1' });
        if (answer == null) return;
        const size = parseInt(String(answer).trim(), 10);
        if (!Number.isFinite(size) || size < 1) {
            await dialog.alert('Enter how many sets you printed.', { title: 'Error', variant: 'error' });
            return;
        }
        // Caught here as well as on the server, so the operator is told what the
        // ceiling is instead of being refused after the fact.
        if (ordered && size >= ordered) {
            await dialog.alert(
                `Only ${ordered} set(s) were ordered. Enter fewer than ${ordered} for a sample, `
                + 'or use Complete Printing if the whole run is finished.',
                { title: 'That is the whole order', variant: 'warning' });
            return;
        }
        setBusy(true);
        try {
            const res = await fetch(`/api/jobs/${job.id}/sample-sent`, {
                method: 'POST',
                headers: authHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({ sample_size: size }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not send the sample');
            await dialog.alert(data.message, { title: 'Sample sent', variant: 'success' });
            await fetchJobs();
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        } finally {
            setBusy(false);
        }
    };

    const actionsFor = (job) => {
        switch (job.status) {
            case 'accepted':
                return <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => act(`/api/jobs/${job.id}/start`, 'You picked up the job — now printing.')}>Pick up &amp; Start</button>;
            case 'assigned':
                return <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => act(`/api/jobs/${job.id}/start`)}>Start Printing</button>;
            case 'printing':
                return (
                    <>
                        <button className="btn btn-sm btn-outline" disabled={busy} onClick={() => act(`/api/jobs/${job.id}/pause`)}>Pause</button>
                        {/* Available on any job with more than one copy: the operator at
                            the machine is best placed to judge that a long colour run is
                            worth checking first. `sample_required` means the requestor
                            INSISTED — then completing is blocked until one is approved.

                            A single-copy job is hidden rather than shown-and-refused:
                            one copy IS the delivery, so there is no remainder to hold
                            back and the button could only ever produce an error. */}
                        {job.copies_ordered > 1 && (
                            <button className="btn btn-sm btn-outline" disabled={busy}
                                    onClick={() => sendSample(job)}
                                    title={`Print some of the ${job.copies_ordered} sets, hand one to the requestor, and hold the rest until they approve it`}>
                                Send First copy for Approval
                            </button>
                        )}
                        {job.sample_required ? (
                            <span className="text-muted" style={{ fontSize: '0.76rem' }}>
                                sample approval required
                            </span>
                        ) : (
                            <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => act(`/api/jobs/${job.id}/complete-printing`, 'Printing marked complete.')}>Complete Printing</button>
                        )}
                    </>
                );
            case 'sample_review':
                // The operator waits: only the requestor can release the rest of the run.
                return (
                    <span className="text-muted" style={{ fontSize: '0.8rem' }}>
                        {job.sample_size} set(s) with {job.requestor_name} for approval
                    </span>
                );
            case 'printing_remainder':
                return (
                    <button className="btn btn-sm btn-primary" disabled={busy}
                            onClick={() => act(`/api/jobs/${job.id}/complete-printing`, 'Printing marked complete.')}>
                        Complete Printing
                    </button>
                );
            case 'paused':
                return (
                    <>
                        <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => act(`/api/jobs/${job.id}/resume`)}>Resume</button>
                        <button className="btn btn-sm btn-outline" disabled={busy} onClick={() => act(`/api/jobs/${job.id}/complete-printing`, 'Printing marked complete.')}>Complete Printing</button>
                    </>
                );
            case 'rework_requested': {
                const rw = reworks[job.id];
                if (!rw) return <span className="text-muted" style={{ fontSize: '0.82rem' }}>Awaiting rework details</span>;
                return <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => act(`/api/jobs/${job.id}/reworks/${rw.id}/start`, `${rw.rework_id} started.`)}>Start Rework {rw.rework_id}</button>;
            }
            case 'rework_printing': {
                const rw = reworks[job.id];
                if (!rw) return null;
                return <button className="btn btn-sm btn-outline" disabled={busy} onClick={() => act(`/api/jobs/${job.id}/reworks/${rw.id}/complete`, `${rw.rework_id} completed.`)}>Mark Rework Complete</button>;
            }
            case 'printing_completed':
                return <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => act(`/api/jobs/${job.id}/ready`, 'Marked ready for collection.')}>Mark Ready for Collection</button>;
            case 'ready_for_collection':
                return <span className="text-muted" style={{ fontSize: '0.82rem' }}>Awaiting coordinator handover</span>;
            default:
                return null;
        }
    };

    if (loading) {
        return <PageSkeleton table rows={6} columns={6} />;
    }

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={Cog} title="Printer Operator" sub="Your assigned print jobs — execution and finishing"
                    stats={[
                        { label: 'Assigned', value: jobs.length },
                        { label: 'Printing', value: jobs.filter((j) => j.status === 'printing').length, tone: 'good' },
                        { label: 'Paused', value: jobs.filter((j) => j.status === 'paused').length, tone: jobs.some((j) => j.status === 'paused') ? 'warn' : undefined },
                    ]} />

                <div className="glass-card" style={{ marginBottom: '1rem', display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                    <input className="input-field premium-search-field" style={{ flex: '1 1 260px' }} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search job no or requestor…" />
                    {search && <button className="btn btn-sm btn-outline" onClick={() => setSearch('')}>Clear</button>}
                </div>

                <div className="glass-card">
                    <div className="table-container">
                        <table className="table">
                            <thead>
                                <tr><th>Job No</th><th>Requestor</th><th>Docs</th><th>Status</th><th>Assigned</th><th style={{ textAlign: 'center', minWidth: '260px' }}>Action</th></tr>
                            </thead>
                            <tbody>
                                {(() => {
                                    const q = search.trim().toLowerCase();
                                    const filtered = q ? jobs.filter((j) => [(j.job_number || ''), (j.request_id || ''), (j.requestor_name || '')].some((v) => v.toLowerCase().includes(q))) : jobs;
                                    return filtered.length === 0 ? (
                                    <tr><td colSpan="6">{jobs.length === 0
                                        ? <EmptyState icon="inbox" title="No jobs assigned to you" hint="New jobs appear here as soon as the coordinator assigns them." />
                                        : <EmptyState icon="search" title="No jobs match your search" />}</td></tr>
                                ) : filtered.map((job) => {
                                    const b = STATUS_LABEL[job.status] || { cls: 'bg-slate-100 text-slate-700', label: job.status };
                                    const canFinish = job.status === 'printing' || job.status === 'paused';
                                    return (
                                        <React.Fragment key={job.id}>
                                            {reworks[job.id] && (
                                                <tr>
                                                    <td colSpan="6" style={{ padding: 0 }}>
                                                        <div style={{ margin: '0.5rem 0 0', padding: '0.7rem 0.9rem', borderRadius: '8px',
                                                                      background: 'var(--warn-banner-bg, rgba(245,158,11,0.14))',
                                                                      border: '1px solid rgba(245,158,11,0.38)' }}>
                                                            <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'baseline', flexWrap: 'wrap' }}>
                                                                <strong style={{ color: 'var(--text-strong)', fontSize: '0.85rem' }}>
                                                                    {reworks[job.id].rework_id} · V{reworks[job.id].version_no} — print only these pages:
                                                                </strong>
                                                                <span style={{ fontFamily: 'monospace', fontWeight: 700, color: 'var(--stat-amber)', fontSize: '0.95rem' }}>
                                                                    {reworks[job.id].modified_pages_norm || reworks[job.id].modified_pages}
                                                                </span>
                                                                {reworks[job.id].additional_pages > 0 && (
                                                                    <span style={{ fontSize: '0.82rem', color: 'var(--text-body)' }}>
                                                                        + {reworks[job.id].additional_pages} new page(s)
                                                                        {reworks[job.id].insert_position ? `, ${reworks[job.id].insert_position}` : ''}
                                                                    </span>
                                                                )}
                                                                {/* Paper for the REPRINT. Shown only when the requestor chose
                                                                    one — blank means the document's own stock, and printing
                                                                    "same as before" as a instruction would be noise. */}
                                                                {(reworks[job.id].paper_gsm || reworks[job.id].paper_size) && (
                                                                    <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--stat-amber)',
                                                                                   whiteSpace: 'nowrap' }}>
                                                                        · reprint on {[
                                                                            reworks[job.id].paper_gsm && `${reworks[job.id].paper_gsm} GSM`,
                                                                            reworks[job.id].paper_size,
                                                                        ].filter(Boolean).join(' / ')}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div style={{ fontSize: '0.82rem', color: 'var(--text-body)', marginTop: '0.3rem' }}>
                                                                {reworks[job.id].change_description}
                                                            </div>
                                                            {reworks[job.id].coordinator_remarks && (
                                                                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                                                                    Remarks: {reworks[job.id].coordinator_remarks}
                                                                </div>
                                                            )}
                                                            <div style={{ marginTop: '0.5rem', display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                                                                <button className="btn btn-sm btn-primary"
                                                                        onClick={() => openReworkPdf(job.id, reworks[job.id].id)}>
                                                                    Open V{reworks[job.id].version_no} PDF (print from this)
                                                                </button>
                                                            </div>
                                                        </div>
                                                    </td>
                                                </tr>
                                            )}
                                            <tr>
                                                <td style={{ fontWeight: 600 }}>
                                                    {job.job_number || job.request_id}
                                                    {Number(job.priority) === 1 && (
                                                        <span style={{ marginLeft: '0.4rem', fontSize: '0.68rem', fontWeight: 700, color: '#B91C1C', background: '#FEE2E2', borderRadius: '6px', padding: '1px 5px' }}>🔥 RUSH</span>
                                                    )}
                                                </td>
                                                <td>{job.requestor_name}</td>
                                                <td>{job.document_count}</td>
                                                <td><span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${b.cls}`}>{b.label}</span></td>
                                                <td className="text-muted">{formatDateTime(job.assigned_at)}</td>
                                                <td style={{ textAlign: 'center' }}>
                                                    <div style={{ display: 'flex', gap: '0.35rem', justifyContent: 'center', flexWrap: 'wrap', alignItems: 'center' }}>
                                                        <button className="btn btn-sm btn-outline" onClick={() => toggle(job)}>{expanded === job.id ? 'Hide' : 'Documents'}</button>
                                                        {actionsFor(job)}
                                                    </div>
                                                </td>
                                            </tr>
                                            {expanded === job.id && (
                                                <tr>
                                                    <td colSpan="6" style={{ background: 'var(--surface-2)' }}>
                                                        {!details[job.id] ? (
                                                            <div className="text-muted" style={{ padding: '0.5rem' }}>Loading…</div>
                                                        ) : (
                                                          <>
                                                            {/* What the requestor actually asked for. The queue row can
                                                                only carry job number, requestor and status, so everything
                                                                that decides HOW to print — classification, deadline, who
                                                                collects it, the special instructions — was invisible even
                                                                though /assigned already returns it. */}
                                                            <RequestDetails job={job} />
                                                            <table className="table" style={{ margin: 0 }}>
                                                                <thead>
                                                                    <tr>
                                                                        <th>Document</th><th>Qty</th><th>Pages</th><th>Side</th><th>Size/GSM</th>
                                                                        <th>Colour</th><th>Binding</th><th>Extras</th><th>Changed</th><th>PDF</th>
                                                                        {canFinish && <th>Finishing Done</th>}
                                                                    </tr>
                                                                </thead>
                                                                <tbody>
                                                                    {details[job.id].map((d) => (
                                                                        <tr key={d.id}>
                                                                            <td style={{ fontWeight: 600 }}>{d.document_name}</td>
                                                                            <td>{d.quantity}</td>
                                                                            <td>{d.num_pages || '-'}</td>
                                                                            <td>{d.print_side || '-'}</td>
                                                                            <td>{[d.paper_size, d.paper_gsm].filter(Boolean).join(' / ') || '-'}</td>
                                                                            <td>{d.color_mode || '-'}</td>
                                                                            <td>{d.binding_type || '-'}</td>
                                                                            <td style={{ fontSize: '0.78rem', color: 'var(--text-body)' }}>
                                                                                {[d.soft_lamination && 'Lamination', d.separators && 'Separators', d.hole_punch && 'Hole Punch', d.cover_page && `Cover: ${d.cover_page}`].filter(Boolean).join(', ') || '-'}
                                                                            </td>
                                                                            {/* A replaced file says which pages moved, so a three-page
                                                                                correction is not reprinted as a whole document. */}
                                                                            <td style={{ fontSize: '0.78rem', maxWidth: '220px' }}>
                                                                                {d.replace_reason ? (
                                                                                    <>
                                                                                        <div style={{ fontWeight: 700, color: '#B45309' }}>
                                                                                            {d.replaced_pages ? `Pages ${d.replaced_pages}` : 'Whole document'}
                                                                                        </div>
                                                                                        <div style={{ color: 'var(--text-body)' }}>{d.replace_reason}</div>
                                                                                    </>
                                                                                ) : <span className="text-muted">—</span>}
                                                                            </td>
                                                                            <td>
                                                                                <button className={`btn btn-sm ${d.superseded ? 'btn-primary' : 'btn-outline'}`}
                                                                                        onClick={() => openDocument(job.id, d)}
                                                                                        title={d.superseded
                                                                                            ? `Opens ${d.current_rework_id} — the revised document. The original is superseded.`
                                                                                            : 'Opens the submitted document'}>
                                                                                    Open V{d.current_version || 1}
                                                                                </button>
                                                                                {d.superseded && (
                                                                                    <div style={{ fontSize: '0.68rem', color: 'var(--stat-amber)', fontWeight: 600, marginTop: '0.15rem' }}>
                                                                                        revised — do not print V1
                                                                                    </div>
                                                                                )}
                                                                            </td>
                                                                            {canFinish && (
                                                                                <td style={{ textAlign: 'center' }}>
                                                                                    <input type="checkbox" checked={!!d.finishing_done} onChange={() => toggleFinishing(job.id, d)} />
                                                                                </td>
                                                                            )}
                                                                        </tr>
                                                                    ))}
                                                                </tbody>
                                                            </table>
                                                          </>
                                                        )}

                                                    </td>
                                                </tr>
                                            )}
                                        </React.Fragment>
                                    );
                                });
                                })()}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default PrintOperatorPage;
