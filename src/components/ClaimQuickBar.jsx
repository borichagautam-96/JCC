import React, { useEffect, useRef, useState } from 'react';
import { Repeat2, FileClock, ChevronDown, Trash2, Check, Loader2 } from 'lucide-react';
import { formatDateTimeShort } from '../utils/datetime';

// The two shortcuts above the claim form: copy your last claim, or pick up a saved draft.
// Drafts open in a small list (title, when it was saved, a delete button on each) instead of a bare
// dropdown, and the save status sits beside them as a pill.
//
//   <ClaimQuickBar onRepeat={fn} drafts={[…]} draftId={id} onResume={(id) => …} onDelete={(id) => …} status="Draft saved" />
const ClaimQuickBar = ({ onRepeat, drafts, draftId, onResume, onDelete, status }) => {
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [done, setDone] = useState(false);
    const rootRef = useRef(null);

    useEffect(() => {
        if (!open) return undefined;
        const onDown = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false); };
        const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
    }, [open]);

    const repeat = async () => {
        if (busy) return;
        setBusy(true);
        try { if ((await onRepeat()) !== false) { setDone(true); setTimeout(() => setDone(false), 1600); } } finally { setBusy(false); }
    };

    return (
        <div className="cq-bar">
            <button type="button" className={`cq-btn${busy ? ' is-busy' : ''}${done ? ' is-done' : ''}`} onClick={repeat} disabled={busy}
                title="Copy your most recent claim (vendor, PO, project, approvers) — you only re-enter the invoice details">
                <span className="cq-ico" aria-hidden="true">{busy ? <Loader2 size={17} className="cq-spin" /> : done ? <Check size={17} /> : <Repeat2 size={17} />}</span>
                <span>{done ? 'Copied' : 'Repeat last claim'}</span>
            </button>

            <div className="cq-drafts" ref={rootRef}>
                <button type="button" className={`cq-btn${open ? ' is-open' : ''}`} aria-haspopup="listbox" aria-expanded={open}
                    onClick={() => setOpen((v) => !v)}>
                    <span className="cq-ico" aria-hidden="true"><FileClock size={17} /></span>
                    <span>Drafts</span>
                    <span className={`cq-count${drafts.length ? ' has' : ''}`}>{drafts.length}</span>
                    <ChevronDown size={15} className="cq-chev" aria-hidden="true" />
                </button>

                {open && (
                    <div className="cq-pop" role="listbox" aria-label="Saved drafts">
                        {drafts.length === 0 ? (
                            <p className="cq-empty">No saved drafts yet.<span>Your work is saved automatically while you fill in the form.</span></p>
                        ) : drafts.map((d) => (
                            <div key={d.id} className={`cq-item${d.id === draftId ? ' is-current' : ''}`} role="option" aria-selected={d.id === draftId}>
                                <button type="button" className="cq-item-main" onClick={() => { setOpen(false); onResume(d.id); }}>
                                    <span className="cq-item-title">{d.title || 'Untitled draft'}</span>
                                    <span className="cq-item-sub">{d.id === draftId ? 'Open now · ' : ''}Saved {formatDateTimeShort(d.updated_at)}</span>
                                </button>
                                <button type="button" className="cq-item-del" aria-label={`Delete draft ${d.title || ''}`} title="Delete this draft"
                                    onClick={() => onDelete(d.id)}><Trash2 size={15} /></button>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {status && <span className="cq-status"><span className="cq-dot" aria-hidden="true" />{status}</span>}
        </div>
    );
};

export default ClaimQuickBar;
