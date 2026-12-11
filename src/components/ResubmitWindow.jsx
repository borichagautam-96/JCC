import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye } from 'lucide-react';
import InvoiceViewer from './InvoiceViewer';
import { useInvoicePages } from '../utils/useInvoicePages';
import { useFindOnInvoice } from '../utils/useFindOnInvoice';
import { attachmentName } from '../utils/attachmentName';
import { useAuth, getDeviceId } from '../contexts/AuthContext';

// The "Resubmit" / "Respond to approver" window, with the claim's invoice next to the fields.
//
//   <ResubmitWindow voucher={claim} replacement={newFileOrNull} values={{ invoiceNumber, … }}>
//       {(viewButton) => <>…the fields… {viewButton}</>}
//   </ResubmitWindow>
//
// On a wide screen the window has two columns. On a narrow one, `viewButton` opens the invoice
// on top. Once a replacement file is picked, a switch shows the current one or the new one.

const WIDE = '(min-width: 1000px)';

const useWide = () => {
    const [wide, setWide] = useState(() => !!window.matchMedia?.(WIDE).matches);
    useEffect(() => {
        const query = window.matchMedia?.(WIDE);
        if (!query) return undefined;
        const onChange = () => setWide(query.matches);
        query.addEventListener('change', onChange);
        return () => query.removeEventListener('change', onChange);
    }, []);
    return wide;
};

// The invoice already on the claim, fetched with the person's own sign-in.
const useSavedInvoice = (voucher) => {
    const { getToken } = useAuth();
    const [state, setState] = useState({ file: null, error: '' });
    const path = voucher.attachment_path || '';

    useEffect(() => {
        setState({ file: null, error: '' });
        if (!path) return undefined;
        let gone = false;
        (async () => {
            try {
                const res = await fetch(`/api/jcc/voucher-file/${voucher.id}`, { headers: { Authorization: `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() } });
                if (!res.ok) throw new Error(res.status === 403 ? 'You are not allowed to view this file.' : 'The saved invoice couldn’t be loaded.');
                const blob = await res.blob();
                const claimNo = voucher.jcc_number || `JCC${String(voucher.id).padStart(4, '0')}`;
                if (!gone) setState({ file: new File([blob], attachmentName(claimNo, path), { type: blob.type }), error: '' });
            } catch (e) {
                if (!gone) setState({ file: null, error: e.message || 'The saved invoice couldn’t be loaded.' });
            }
        })();
        return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [voucher.id, path]);

    return { ...state, has: !!path };
};

const ResubmitWindow = ({ voucher, replacement = null, values, children }) => {
    const wide = useWide();
    const saved = useSavedInvoice(voucher);
    const savedDoc = useInvoicePages(saved.file);
    const newDoc = useInvoicePages(replacement);
    const finder = useFindOnInvoice(values);
    const [hidden, setHidden] = useState(false);
    const [sheet, setSheet] = useState(false);
    const [which, setWhich] = useState('new'); // only matters once there is a replacement

    useEffect(() => { setWhich('new'); if (replacement) setHidden(false); }, [replacement]);

    const showingNew = !!replacement && (which === 'new' || !saved.has);
    const any = saved.has || !!replacement;
    const docked = any && wide && !hidden;

    let doc = showingNew ? newDoc : savedDoc;
    if (!showingNew && saved.error) doc = { status: 'error', message: saved.error, pages: [], total: 0, url: '' };
    else if (!showingNew && saved.has && !saved.file) doc = { status: 'loading', pages: [], total: 0, url: '' };
    const name = showingNew ? replacement.name : saved.file?.name || 'Invoice';

    const viewer = (onClose, closeLabel) => (
        <InvoiceViewer
            name={name}
            doc={doc}
            find={finder.find}
            onClose={onClose}
            closeLabel={closeLabel}
            extra={replacement && saved.has ? (
                <span className="ip-switch" role="group" aria-label="Which invoice">
                    <button type="button" aria-pressed={!showingNew} onClick={() => setWhich('current')}>Current</button>
                    <button type="button" aria-pressed={showingNew} onClick={() => setWhich('new')}>New</button>
                </span>
            ) : null}
        />
    );

    const viewButton = any && !docked ? (
        <button type="button" className="btn btn-outline btn-sm rs-view" onClick={() => (wide ? setHidden(false) : setSheet(true))}>
            <Eye size={15} aria-hidden="true" /> View invoice
        </button>
    ) : null;

    return (
        <div className={`voucher-modal voucher-modal-md${docked ? ' rs-wide' : ''}`}>
            <div className="rs-form" {...finder.handlers}>{children(viewButton)}</div>
            {docked && <aside className="ip rs-pane" aria-label="Attached invoice">{viewer(() => setHidden(true), 'Hide invoice')}</aside>}
            {sheet && !docked && createPortal(
                <div className="app-modal-backdrop ip-backdrop" onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) setSheet(false); }}>
                    <div className="ip is-sheet" role="dialog" aria-modal="true" aria-label="Attached invoice">
                        {viewer(() => setSheet(false), 'Close')}
                    </div>
                </div>,
                document.body,
            )}
        </div>
    );
};

export default ResubmitWindow;
