import React, { useCallback, useMemo, useState } from 'react';

// Click-to-sort for a table, without touching how its rows are drawn.
//
//   const ACCESSORS = { name: (r) => r.name, qty: (r) => Number(r.qty) };       // module scope
//   const { rows: sorted, sort, requestSort } = useSortable(rows, ACCESSORS);
//   <tr><SortTh k="name" sort={sort} onSort={requestSort}>Item</SortTh> …</tr>
//   {sorted.map((r) => <tr key={r.id}>…</tr>)}
//
// Each click on a header goes ascending -> descending -> back to the original order. Numbers sort
// as numbers, text sorts naturally ("PO-2" before "PO-10") and ignoring case; blanks always sink to
// the bottom whichever way it is sorted. Define `accessors` outside the component so it stays the
// same object between renders.

const blank = (v) => v == null || v === '' || (typeof v === 'number' && Number.isNaN(v));

export const useSortable = (rows, accessors, initial = null) => {
    const [sort, setSort] = useState(initial); // { key, dir: 'asc' | 'desc' } | null

    const requestSort = useCallback((key) => {
        setSort((s) => {
            if (!s || s.key !== key) return { key, dir: 'asc' };
            return s.dir === 'asc' ? { key, dir: 'desc' } : null;
        });
    }, []);

    const sorted = useMemo(() => {
        const get = sort && accessors[sort.key];
        if (!get) return rows;
        const mult = sort.dir === 'asc' ? 1 : -1;
        return [...rows].sort((a, b) => {
            const x = get(a);
            const y = get(b);
            if (blank(x) && blank(y)) return 0;
            if (blank(x)) return 1;
            if (blank(y)) return -1;
            if (typeof x === 'number' && typeof y === 'number') return (x - y) * mult;
            return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' }) * mult;
        });
    }, [rows, sort, accessors]);

    return { rows: sorted, sort, requestSort };
};

// A <th> that sorts. The arrow is faint until the column is active, then points the way it sorts.
export const SortTh = ({ k, sort, onSort, children, style, className = '' }) => {
    const active = sort && sort.key === k;
    return (
        <th
            style={style}
            className={`dx-sort-th${active ? ' is-active' : ''} ${className}`.trim()}
            aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
        >
            <button type="button" className="dx-sort-btn" onClick={() => onSort(k)} title="Click to sort">
                <span>{children}</span>
                <svg className={`dx-sort-arrow${active && sort.dir === 'desc' ? ' is-desc' : ''}`} viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 19V5M6 11l6-6 6 6" />
                </svg>
            </button>
        </th>
    );
};
