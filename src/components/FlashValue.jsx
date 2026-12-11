import React, { useEffect, useRef, useState } from 'react';

// Wraps a number (or its formatted text). When the number changes AFTER the first render it flashes
// green for an increase or red for a decrease for a moment, so a change made elsewhere (stock set, a
// receipt confirmed, a refresh) is noticed instead of silently replacing the old figure.
// Nothing happens on first render, and nothing under reduced motion (the CSS is behind that query).
//
//   <FlashValue value={item.available}>{item.available.toLocaleString('en-IN')}</FlashValue>
const FlashValue = ({ value, children, className = '' }) => {
    const prev = useRef(value);
    const [dir, setDir] = useState('');
    useEffect(() => {
        const was = prev.current;
        prev.current = value;
        if (was === value || typeof value !== 'number' || typeof was !== 'number') return undefined;
        setDir(value > was ? 'is-up' : 'is-down');
        const t = window.setTimeout(() => setDir(''), 1200);
        return () => window.clearTimeout(t);
    }, [value]);
    return <span className={`dx-flashval ${dir} ${className}`.trim()}>{children ?? value}</span>;
};

export default FlashValue;
