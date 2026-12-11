import { useEffect, useMemo, useState } from 'react';

// Which value should be pointed out on the invoice: the one in the field the person is on.
//
//   const finder = useFindOnInvoice({ invoiceNumber, invoiceDate, basicAmount, grossAmount });
//   <form {...finder.handlers}>   fields are told apart by data-field="invoiceNumber" etc.
//   finder.find -> { kind, value, label } | null

const FIELDS = {
    invoiceNumber: ['text', 'Invoice number'],
    invoiceDate: ['date', 'Invoice date'],
    basicAmount: ['amount', 'Basic amount'],
    grossAmount: ['amount', 'Gross amount'],
};

export const useFindOnInvoice = (values) => {
    const [field, setField] = useState(null);

    const handlers = useMemo(() => {
        // A dropdown or calendar opened by a field is drawn elsewhere on the page, though React
        // reports its events here: leave the highlight as it is for those.
        const inside = (e) => e.currentTarget.contains(e.target);
        const named = (e) => e.target.closest?.('[data-field]')?.getAttribute('data-field') ?? null;
        return {
            onFocus: (e) => { if (inside(e)) setField(named(e)); },
            // Some browsers do not give a clicked button the focus (the date field is one).
            onPointerDown: (e) => { if (inside(e) && named(e)) setField(named(e)); },
        };
    }, []);

    const value = field && FIELDS[field] ? String(values[field] ?? '').trim() : '';

    // Wait for a pause in typing, so half a number is not searched for.
    const [settled, setSettled] = useState({ field: null, value: '' });
    useEffect(() => {
        const timer = window.setTimeout(() => setSettled({ field, value }), 300);
        return () => window.clearTimeout(timer);
    }, [field, value]);

    const find = useMemo(() => {
        const known = FIELDS[settled.field];
        return known && settled.value ? { kind: known[0], label: known[1], value: settled.value } : null;
    }, [settled]);

    return { find, handlers };
};
