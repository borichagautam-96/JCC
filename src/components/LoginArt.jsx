import React, { useEffect, useState } from 'react';

// Decorative art for the sign-in screen's brand pane. Nothing here shows a number or a
// claim of any kind: before anyone is signed in there is no real data to show, so these are
// drawings of the three kinds of work the app does — a timeline filling in, a ring lighting
// up, a stock gauge and a delivery route. The whole pane is aria-hidden.

const WORDS = ['claims', 'approvals', 'printing', 'logistics'];
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// "Made for ___": the last word changes every 2.6s. With reduced motion nothing cycles — the
// four words are listed once, so no information is lost.
export const RotatingWord = () => {
    const [index, setIndex] = useState(0);
    const still = reduced();

    useEffect(() => {
        if (still) return undefined;
        const timer = window.setInterval(() => setIndex((i) => (i + 1) % WORDS.length), 2600);
        return () => window.clearInterval(timer);
    }, [still]);

    if (still) return <p className="lt-brand-for lt-enter" style={{ '--d': '300ms' }}>Made for <b>claims, approvals, printing and logistics</b></p>;
    return (
        <p className="lt-brand-for lt-enter" style={{ '--d': '300ms' }}>
            Made for{' '}
            <span className="lt-word-wrap"><b key={WORDS[index]} className="lt-word">{WORDS[index]}</b></span>
        </p>
    );
};

const TICKS = 36;
const ringTicks = Array.from({ length: TICKS }, (_, i) => {
    const a = (i / TICKS) * Math.PI * 2 - Math.PI / 2;
    return { i, x1: 40 + 18 * Math.cos(a), y1: 42 + 18 * Math.sin(a), x2: 40 + 30 * Math.cos(a), y2: 42 + 30 * Math.sin(a) };
});

// Three glass cards that float in the pane and drift a little with the pointer.
export const FloatCards = () => (
    <div className="lt-floats" aria-hidden="true">
        {/* Claims: a timeline whose steps light up in turn. */}
        <div className="lt-fcard lt-fcard--a lt-enter" style={{ '--d': '640ms', '--depth': 1.3 }}>
            <div className="lt-fcard-in" style={{ '--bob': '7s' }}>
                <div className="lt-fcard-head"><i className="lt-fcard-dot" />Claims</div>
                <svg className="lt-ill" viewBox="0 0 200 76" width="200" height="76">
                    {[0, 1, 2].map((k) => (
                        <g key={k} style={{ '--k': k }}>
                            {k < 2 && <line className="lt-t-line" pathLength="1" x1="10" y1={14 + k * 24} x2="10" y2={14 + (k + 1) * 24} />}
                            <circle className="lt-t-dot" cx="10" cy={14 + k * 24} r="5" />
                            <rect className="lt-bar" x="26" y={9.5 + k * 24} width={[104, 82, 116][k]} height="9" rx="4.5" />
                            <rect className="lt-bar lt-bar--dim" x="150" y={9.5 + k * 24} width="38" height="9" rx="4.5" />
                        </g>
                    ))}
                </svg>
            </div>
        </div>

        {/* Printing: a ring of ticks that light up around it. */}
        <div className="lt-fcard lt-fcard--b lt-enter" style={{ '--d': '780ms', '--depth': 0.8 }}>
            <div className="lt-fcard-in" style={{ '--bob': '8.5s' }}>
                <div className="lt-fcard-head"><i className="lt-fcard-dot" />Printing</div>
                <svg className="lt-ill" viewBox="0 0 200 84" width="200" height="84">
                    {ringTicks.map((t) => (
                        <line key={t.i} className="lt-p-tick" style={{ '--i': t.i }} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} />
                    ))}
                    <circle className="lt-p-core" cx="40" cy="42" r="8" />
                    {[0, 1, 2].map((k) => (
                        <rect key={k} className={`lt-bar${k === 2 ? ' lt-bar--dim' : ''}`} x="88" y={22 + k * 17} width={[96, 78, 58][k]} height="9" rx="4.5" />
                    ))}
                </svg>
            </div>
        </div>

        {/* Logistics: a notched stock gauge and a dispatch route with a dot travelling along it. */}
        <div className="lt-fcard lt-fcard--c lt-enter" style={{ '--d': '920ms', '--depth': 1.05 }}>
            <div className="lt-fcard-in" style={{ '--bob': '7.6s' }}>
                <div className="lt-fcard-head"><i className="lt-fcard-dot" />Logistics</div>
                <div className="lt-ill lt-ill--logi">
                    <div className="lt-gauge"><i /></div>
                    {/* The dot rides the same path the line is drawn on (offset-path), so the
                        two share one box and one set of coordinates. */}
                    <div className="lt-route">
                        <svg viewBox="0 0 200 40" width="200" height="40">
                            <path className="lt-route-line" d="M16 28 C60 2 120 44 184 12" />
                            <circle className="lt-route-end" cx="16" cy="28" r="4.5" />
                            <circle className="lt-route-end" cx="184" cy="12" r="4.5" />
                        </svg>
                        <i className="lt-route-dot" />
                    </div>
                </div>
            </div>
        </div>
    </div>
);
