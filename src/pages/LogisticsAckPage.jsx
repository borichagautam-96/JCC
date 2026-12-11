import React, { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';

// Public page for someone OUTSIDE the company to confirm a delivery. No sign-in: the link itself
// (long, random, single-use, expiring) plus the challan reference from the paperwork is the proof.
// It shows only what is needed to count the goods — nothing about internal stock.
const FIELDS = [['accepted', 'Received OK'], ['damaged', 'Damaged'], ['rejected', 'Rejected'], ['incorrect', 'Wrong item'], ['missing', 'Not delivered']];

const LogisticsAckPage = () => {
    const { token } = useParams();
    const [info, setInfo] = useState(null);
    const [error, setError] = useState('');
    const [name, setName] = useState('');
    const [reference, setReference] = useState('');
    const [remarks, setRemarks] = useState('');
    const [rows, setRows] = useState({});
    const [done, setDone] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        (async () => {
            try {
                const res = await fetch(`/api/logistics/public/ack/${encodeURIComponent(token)}`);
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || 'This link is not valid.');
                setInfo(data);
                setRows(Object.fromEntries(data.lines.map((l) => [l.line_id, Object.fromEntries(FIELDS.map(([k]) => [k, '']))])));
            } catch (e) { setError(e.message); }
        })();
    }, [token]);

    const send = async (full) => {
        setError('');
        if (!name.trim() || !reference.trim()) { setError('Please enter your name and the challan reference printed on the delivery paperwork.'); return; }
        const lines = full ? [] : info.lines.map((l) => ({ line_id: l.line_id, ...Object.fromEntries(FIELDS.map(([k]) => [k, Number(rows[l.line_id]?.[k]) || 0])) }));
        setBusy(true);
        try {
            const res = await fetch(`/api/logistics/public/ack/${encodeURIComponent(token)}`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ receiver_name: name, reference, remarks, full, lines }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not record your confirmation.');
            setDone(`${data.message} Reference: ${data.confirmation_no}`);
        } catch (e) { setError(e.message); } finally { setBusy(false); }
    };

    if (done) return <div className="lgx-ack"><div className="glass-card"><h2>Thank you</h2><p>{done}</p><p className="lgx-muted">You can close this page.</p></div></div>;
    if (!info) return <div className="lgx-ack"><div className="glass-card">{error ? <><h2>Link not available</h2><p>{error}</p></> : <p>Loading…</p>}</div></div>;

    return (
        <div className="lgx-ack">
            <div className="glass-card">
                <h2 style={{ marginTop: 0 }}>Confirm your delivery</h2>
                <p className="lgx-muted">For {info.destination}{info.organisation ? `, ${info.organisation}` : ''}{info.expected_delivery_date ? ` · expected ${info.expected_delivery_date}` : ''}</p>
                {error && <p className="lgx-bad" role="alert">{error}</p>}
                <div className="input-group"><label className="input-label">Your name *</label><input className="input-field" value={name} onChange={(e) => setName(e.target.value)} /></div>
                <div className="input-group"><label className="input-label">Challan reference *</label>
                    <input className="input-field" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Printed on the delivery challan, e.g. DC-2026-0042" /></div>
                <div className="lgx-rcv-wrap">
                    <table className="lgx-rcv">
                        <thead><tr><th>Item</th><th>Expected</th>{FIELDS.map(([k, label]) => <th key={k}>{label}</th>)}</tr></thead>
                        <tbody>
                            {info.lines.map((l) => (
                                <tr key={l.line_id}><td className="item">{l.item_name}</td><td>{l.qty_outstanding} {l.unit}</td>
                                    {FIELDS.map(([k, label]) => <td key={k}><input className="input-field" type="number" min="0" step="any" aria-label={`${label} — ${l.item_name}`}
                                        value={rows[l.line_id]?.[k] ?? ''} onChange={(e) => setRows({ ...rows, [l.line_id]: { ...rows[l.line_id], [k]: e.target.value } })} /></td>)}</tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <div className="input-group" style={{ marginTop: '1rem' }}><label className="input-label">Remarks (required if anything was damaged, wrong or missing)</label>
                    <input className="input-field" value={remarks} onChange={(e) => setRemarks(e.target.value)} /></div>
                <div className="lg-actions">
                    <button className={`btn btn-primary${busy ? ' is-loading' : ''}`} disabled={busy} onClick={() => send(true)}>Everything arrived in good condition</button>
                    <button className="btn btn-outline" disabled={busy} onClick={() => send(false)}>Submit these quantities</button>
                </div>
                <p className="lgx-muted">This link works once.</p>
            </div>
        </div>
    );
};

export default LogisticsAckPage;
