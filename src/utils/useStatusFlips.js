import { useCallback, useState } from 'react';

// Remembers the last status this browser saw for each record, and reports which ones have
// CHANGED since — so a pill can flip in when something moved while you were away.
//
// First visit (nothing stored yet) reports no changes: flipping every row on day one would
// be noise, not information. Storage is a convenience only; if it is unavailable the pills
// simply do not flip.
export const useStatusFlips = (storageKey) => {
    const [flips, setFlips] = useState({}); // id -> the status it changed TO

    const record = useCallback((rows) => {
        try {
            const raw = window.localStorage.getItem(storageKey);
            const seen = raw ? JSON.parse(raw) : null;
            const next = { ...(seen || {}) };
            const changed = {};
            rows.forEach((row) => {
                if (seen && seen[row.id] && seen[row.id] !== row.status) changed[row.id] = row.status;
                next[row.id] = row.status;
            });
            window.localStorage.setItem(storageKey, JSON.stringify(next));
            // Merge, never replace: a later reload of the same screen (filters, React dev
            // double-mount) finds nothing new and must not cancel a flip still playing.
            if (Object.keys(changed).length) setFlips((prev) => ({ ...prev, ...changed }));
        } catch { /* storage blocked — no flip, no harm */ }
    }, [storageKey]);

    return [flips, record];
};

// The classes a status pill carries when it has just changed.
export const flipClass = (status) => (
    status === 'received' ? 'dx-flip dx-pulse'
        : status === 'cancelled' ? 'dx-flip dx-shake'
            : 'dx-flip'
);
