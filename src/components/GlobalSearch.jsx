import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth, getDeviceId } from '../contexts/AuthContext';

// Global search: a glass trigger in the navbar (with a "Ctrl K" key cap) that opens a centred
// search dialog. Type a JCC number, vendor or invoice number and jump to it.
//
// The dialog is rendered through a portal on purpose. The navbar uses backdrop-filter, which
// makes it the containing block for any `position: fixed` descendant — a fixed dialog left
// inside it would be positioned (and clipped) relative to the bar, not the screen.
const statusLabel = (s) => {
    const map = {
        pending_approval_1: 'Pending L1',
        pending_approval_2: 'Pending L2',
        approved: 'Approved',
        rejected: 'Rejected',
        processed: 'Processed',
    };
    return map[s] || s || '';
};

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent || '');

const GlobalSearch = () => {
    const { getToken } = useAuth();
    const navigate = useNavigate();
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState('');
    const [results, setResults] = useState([]);
    const [loading, setLoading] = useState(false);
    const [active, setActive] = useState(0);
    const inputRef = useRef(null);
    const triggerRef = useRef(null);
    const debounceRef = useRef(null);

    const close = useCallback(() => {
        setOpen(false);
        setQ('');
        setResults([]);
        setActive(0);
        // Hand focus back to the trigger so keyboard users land where they started.
        window.requestAnimationFrame(() => triggerRef.current?.focus());
    }, []);

    // Ctrl/Cmd + K toggles the dialog from anywhere — including from inside a text field,
    // which is what people expect of a command palette.
    useEffect(() => {
        const onKey = (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                setOpen((wasOpen) => !wasOpen);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    useEffect(() => {
        if (open) window.requestAnimationFrame(() => inputRef.current?.focus());
    }, [open]);

    useEffect(() => {
        if (debounceRef.current) clearTimeout(debounceRef.current);
        const term = q.trim();
        if (!open || term.length < 2) {
            setResults([]);
            setLoading(false);
            return undefined;
        }
        setLoading(true);
        debounceRef.current = setTimeout(async () => {
            try {
                const res = await fetch(`/api/jcc/search?q=${encodeURIComponent(term)}`, {
                    headers: { Authorization: `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() },
                });
                if (res.ok) {
                    const data = await res.json();
                    setResults(Array.isArray(data.results) ? data.results : []);
                    setActive(0);
                }
            } catch (err) {
                console.warn('Global search failed:', err);
            } finally {
                setLoading(false);
            }
        }, 300);
        return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [q, open]);

    const goTo = (r) => {
        navigate(`/voucher-history?q=${encodeURIComponent(r.jccNumber || r.invoiceNumber || '')}`);
        setOpen(false);
        setQ('');
        setResults([]);
    };

    const onInputKeyDown = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); close(); return; }
        if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, Math.max(results.length - 1, 0))); }
        if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
        if (e.key === 'Enter' && results[active]) { e.preventDefault(); goTo(results[active]); }
    };

    const term = q.trim();
    const hint = term.length < 2
        ? 'Type at least two characters — a JCC number, vendor, PO or invoice number.'
        : loading ? 'Searching…' : results.length === 0 ? 'No matches found.' : '';

    return (
        <>
            <button
                ref={triggerRef}
                type="button"
                className="nav-glass-btn search-trigger"
                onClick={() => setOpen(true)}
                aria-label="Search"
                aria-haspopup="dialog"
            >
                <span className="search-trigger-label">
                    <Search size={16} aria-hidden="true" />
                    <span className="search-trigger-text">Search</span>
                </span>
                <kbd className="search-keycap" aria-hidden="true">{isMac ? '⌘ K' : 'Ctrl K'}</kbd>
            </button>

            {open && createPortal(
                <div
                    className="search-overlay"
                    onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}
                >
                    <div className="search-dialog" role="dialog" aria-modal="true" aria-label="Search">
                        <div className="search-input-row">
                            <Search size={18} aria-hidden="true" />
                            <input
                                ref={inputRef}
                                className="search-input"
                                value={q}
                                onChange={(e) => setQ(e.target.value)}
                                onKeyDown={onInputKeyDown}
                                placeholder="Search invoices, PO, vendor, claims…"
                                aria-label="Search invoices, PO, vendor, claims"
                                autoComplete="off"
                            />
                            <kbd className="search-keycap" aria-hidden="true">Esc</kbd>
                        </div>

                        <div className="search-results" role="listbox" aria-label="Results">
                            {hint && <div className="search-hint">{hint}</div>}
                            {!loading && results.map((r, i) => (
                                <button
                                    key={r.id}
                                    type="button"
                                    role="option"
                                    aria-selected={i === active}
                                    className={`search-result${i === active ? ' is-active' : ''}`}
                                    onMouseEnter={() => setActive(i)}
                                    onClick={() => goTo(r)}
                                >
                                    <div className="search-result-top">
                                        <span className="search-result-ref">{r.jccNumber}</span>
                                        <span className="search-result-status">{statusLabel(r.status)}</span>
                                    </div>
                                    <div className="search-result-name">{r.supplier || '—'}</div>
                                    <div className="search-result-meta">
                                        Inv: {r.invoiceNumber || '—'} · ₹{Number.parseFloat(r.basicAmount || 0).toLocaleString()}
                                    </div>
                                </button>
                            ))}
                        </div>

                        <div className="search-foot">
                            <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
                            <span><kbd>↵</kbd> open</span>
                            <span><kbd>Esc</kbd> close</span>
                        </div>
                    </div>
                </div>,
                document.body,
            )}
        </>
    );
};

export default GlobalSearch;
