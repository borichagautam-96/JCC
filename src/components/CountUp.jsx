import React, { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../utils/depthFx';

// A number that counts up to its value (700ms, exponential ease-out). Prefix/suffix are
// kept, digits use Indian grouping (1,23,456), zero is shown as-is without animating, and
// reduced motion shows the final value immediately.
//
// Rendered as text, so it stays selectable and screen readers read the final number once
// the count settles — the live animation frames are marked aria-hidden.
const DURATION = 700;
const easeOutExpo = (t) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t));

// `format` (optional) replaces the default Indian-grouped rendering, e.g. a compact ₹1.2L.
const CountUp = ({ value, prefix = '', suffix = '', className, style, format: formatter }) => {
    const target = Number(value) || 0;
    const skip = target === 0 || prefersReducedMotion();
    const [shown, setShown] = useState(skip ? target : 0);
    const fromRef = useRef(skip ? target : 0);

    useEffect(() => {
        if (target === 0 || prefersReducedMotion()) {
            fromRef.current = target;
            setShown(target);
            return undefined;
        }
        const from = fromRef.current;
        const start = performance.now();
        let raf = 0;
        const frame = (now) => {
            const p = Math.min(1, (now - start) / DURATION);
            const current = Math.round(from + (target - from) * easeOutExpo(p));
            fromRef.current = current;
            setShown(current);
            if (p < 1) raf = requestAnimationFrame(frame);
        };
        raf = requestAnimationFrame(frame);
        return () => cancelAnimationFrame(raf);
    }, [target]);

    const format = formatter || ((n) => `${prefix}${n.toLocaleString('en-IN')}${suffix}`);
    return (
        <span className={className} style={style}>
            <span aria-hidden="true">{format(shown)}</span>
            <span className="dx-sr-only">{format(target)}</span>
        </span>
    );
};

export default CountUp;
