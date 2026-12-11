import React, { useEffect, useState } from 'react';
import { prefersReducedMotion } from '../utils/depthFx';

// Opens and closes a block of content smoothly (height + fade) instead of snapping.
//
//   <Collapse open={showMore}> …fields… </Collapse>
//
// It behaves like `{open && …}`: while closed nothing is rendered, so hidden inputs never take
// part in form validation or submission. Closing keeps the content in place for the length of
// the animation, then removes it. Once fully open the clip is released, so focus rings and
// pop-overs (date pickers) are not cut off. Reduced motion: it simply appears and disappears.
const DURATION = 260;

const Collapse = ({ open, children, className = '' }) => {
    // closed → opening → open → closing → closed
    const [phase, setPhase] = useState(open ? 'open' : 'closed');

    useEffect(() => {
        const reduced = prefersReducedMotion();
        let raf = 0;
        let timer = 0;
        if (open) {
            if (reduced) { setPhase('open'); return undefined; }
            // Mount collapsed, then expand on the next frame so the transition has a start state.
            setPhase((p) => (p === 'open' ? p : 'closed-mounted'));
            raf = requestAnimationFrame(() => {
                raf = requestAnimationFrame(() => setPhase((p) => (p === 'open' ? p : 'opening')));
            });
            timer = window.setTimeout(() => setPhase('open'), DURATION + 80);
        } else {
            if (reduced) { setPhase('closed'); return undefined; }
            setPhase((p) => (p === 'closed' ? p : 'closing'));
            timer = window.setTimeout(() => setPhase('closed'), DURATION + 40);
        }
        return () => { cancelAnimationFrame(raf); window.clearTimeout(timer); };
    }, [open]);

    if (phase === 'closed') return null;
    const expanded = phase === 'opening' || phase === 'open';
    return (
        <div className={`dx-collapse${expanded ? ' is-open' : ''}${phase === 'open' ? ' is-settled' : ''} ${className}`.trim()}>
            <div className="dx-collapse-inner">{children}</div>
        </div>
    );
};

export default Collapse;
