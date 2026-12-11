// Finds where a value typed into the form is printed on the invoice, so it can be highlighted.
//
// The invoice's text comes from the PDF as pieces: { str, x, y, w, h }, with positions as fractions
// of the page (0 to 1), y at the top of the text. Photos and scans have no pieces at all.
//
//   findOnInvoice(textByPage, 'text' | 'amount' | 'date', value) -> [{ page, x, y, w, h }]

// Roughly how wide a character is next to an average one. A piece only gives its total width.
const widthOf = (c) => {
    if (/[ .,:;'|!ijl]/.test(c)) return 0.5;
    if (/[ftrI()[\]/-]/.test(c)) return 0.65;
    if (/[mwMW%@]/.test(c)) return 1.5;
    if (/[A-Z]/.test(c)) return 1.2;
    return 1;
};

// Pieces on the same line, joined into one string that remembers where each character sits.
// A word gap becomes one space and a column gap two, so a value is never read across columns.
const toLines = (pieces) => {
    const lines = [];
    [...pieces].filter((p) => String(p.str).trim()).sort((a, b) => a.y - b.y || a.x - b.x).forEach((p) => {
        const line = lines.find((l) => Math.abs(l.y - p.y) < Math.min(l.h, p.h) * 0.6);
        if (line) line.pieces.push(p);
        else lines.push({ y: p.y, h: p.h, pieces: [p] });
    });
    return lines.map((line) => {
        const chars = [];
        let end = null;
        let average = 0;
        line.pieces.sort((a, b) => a.x - b.x).forEach((p) => {
            const str = String(p.str);
            if (end !== null) {
                const gap = p.x - end;
                if (gap > average * 0.25) {
                    const spaces = gap > average * 2.5 ? 2 : 1;
                    for (let i = 0; i < spaces; i += 1) chars.push({ c: ' ', x0: end, x1: p.x, y: p.y, h: p.h });
                }
            }
            const total = [...str].reduce((n, c) => n + widthOf(c), 0);
            let x = p.x;
            for (let i = 0; i < str.length; i += 1) {
                const w = (p.w * widthOf(str[i])) / total;
                chars.push({ c: str[i], x0: x, x1: x + w, y: p.y, h: p.h });
                x += w;
            }
            end = p.x + p.w;
            average = p.w / str.length;
        });
        return { chars, text: chars.map((ch) => ch.c).join('') };
    });
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';

const iso = (y, m, d) => {
    const year = String(y).length === 2 ? 2000 + Number(y) : Number(y);
    return `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};
const monthNo = (name) => MONTHS.indexOf(name.toLowerCase()) + 1;

// Day first for all-number dates, as invoices here are written.
const DATE_SHAPES = [
    [/(?<!\d)(\d{4})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?(\d{1,2})(?!\d)/g, (m) => iso(m[1], m[2], m[3])],
    [/(?<!\d)(\d{1,2})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?(\d{4}|\d{2})(?!\d)/g, (m) => iso(m[3], m[2], m[1])],
    [new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?[-/.\\s]{0,2}${MONTH}[-/.,\\s']{0,3}(\\d{4}|\\d{2})(?!\\d)`, 'gi'), (m) => iso(m[3], monthNo(m[2]), m[1])],
    [new RegExp(`(?<![a-z])${MONTH}\\s?(\\d{1,2})(?:st|nd|rd|th)?[,\\s]{1,2}(\\d{4})(?!\\d)`, 'gi'), (m) => iso(m[3], monthNo(m[1]), m[2])],
];

const spansIn = {
    // An invoice or PO number, ignoring case and single spaces, never part of a longer word.
    text: (text, value) => {
        const wanted = [...String(value).replace(/\s+/g, '')];
        if (!wanted.length) return [];
        const body = wanted.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s?');
        const shape = new RegExp(`(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])`, 'gi');
        return [...text.matchAll(shape)].map((m) => [m.index, m.index + m[0].length]);
    },
    // The same sum however it is written: 184500, 1,84,500.00, Rs.1,84,500/-
    amount: (text, value) => {
        const wanted = Number(String(value).replace(/,/g, ''));
        if (!(wanted > 0)) return [];
        return [...text.matchAll(/\d(?:[\d,]*\d)?(?:\.\d+)?/g)].filter((m) => {
            const before = text.slice(0, m.index);
            const after = text.slice(m.index + m[0].length);
            if (/[A-Za-z0-9]$/.test(before) && !/(?:INR|Rs)$/i.test(before)) return false;
            if (/^(?:[A-Za-z0-9]|\s?%)/.test(after)) return false;
            return Math.abs(Number(m[0].replace(/,/g, '')) - wanted) < 0.005;
        }).map((m) => [m.index, m.index + m[0].length]);
    },
    date: (text, value) => DATE_SHAPES.flatMap(([shape, read]) => [...text.matchAll(shape)]
        .filter((m) => read(m) === value)
        .map((m) => [m.index, m.index + m[0].length])),
};

export const hasText = (textByPage) => (textByPage || []).some((pieces) => pieces?.some((p) => String(p.str).trim()));

export const findOnInvoice = (textByPage, kind, value) => {
    const find = spansIn[kind];
    if (!find || value === undefined || value === null || String(value).trim() === '') return [];
    return (textByPage || []).flatMap((pieces, page) => toLines(pieces || []).flatMap((line) => find(line.text, value).map(([from, to]) => {
        const chars = line.chars.slice(from, to);
        const x = chars[0].x0;
        const y = Math.min(...chars.map((c) => c.y));
        return { page, x, y, w: chars[chars.length - 1].x1 - x, h: Math.max(...chars.map((c) => c.y + c.h)) - y };
    })));
};
