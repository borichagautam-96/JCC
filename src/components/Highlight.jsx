import React from 'react';

// Wraps the part of `text` that matches `query` in <mark class="dx-hit"> so a search shows
// WHY a row matched. Case-insensitive, plain-text (the query is escaped, never a pattern),
// and a no-op for an empty query or a non-string value, so it can wrap any cell.
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const Highlight = ({ text, query }) => {
    const value = text == null ? '' : String(text);
    const q = (query || '').trim();
    if (!q || !value) return <>{value}</>;
    const parts = value.split(new RegExp(`(${escapeRegExp(q)})`, 'ig'));
    if (parts.length === 1) return <>{value}</>;
    return (
        <>
            {parts.map((part, i) => (
                i % 2 === 1 ? <mark key={i} className="dx-hit">{part}</mark> : part
            ))}
        </>
    );
};

export default Highlight;
