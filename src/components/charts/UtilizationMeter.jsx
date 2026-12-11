import React, { useId } from 'react';
import { clamp, useInView, useWidth } from './chartKit';

// Budget capsule for "how much of this is used". Built for table cells (a PO's utilisation).
//
//   • A rounded track with a fill that sweeps in from zero. The colour is a heat ramp laid
//     across the WHOLE track (teal → green → amber → red) and the fill reveals it, so the
//     colour at the leading edge is the state: a PO at 30% is green, one at 90% has burnt
//     through amber into red. No thresholds to read, the bar itself carries them.
//   • Two faint notches at 50% and 80% mark where it turns amber and where it runs low.
//   • A glowing head at the leading edge. Past 80% the glow breathes.
//   • A chip with the number. Nothing used yet says "Unused" with a dotted ghost track
//     instead of an empty bar, so a column of zeros reads as intentional, not broken.
//
// SVG + CSS like the other charts; motion is only stroke-dashoffset and transform, and
// all of it sits under prefers-reduced-motion (the reduced version is the final state).
//
//   value   percent used (can exceed 100: over budget)
//   label   spoken name of what is measured
//   detail  optional hover text, e.g. "₹4,20,000 of ₹5,00,000 used"
//   delay   ms before the entrance starts, for staggering rows

const H = 12;                 // track thickness
const PAD = 5;                // room above/below for the head glow

// The ramp, as [position 0..1, colour]. Shared by the SVG gradient and the head colour.
const RAMP = [
    [0, '#14B8A6'], [0.42, '#10B981'], [0.52, '#F59E0B'], [0.74, '#F59E0B'], [0.84, '#EF4444'], [1, '#DC2626'],
];
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const colourAt = (t) => {
    const x = clamp(t, 0, 1);
    for (let i = 1; i < RAMP.length; i += 1) {
        const [p1, c1] = RAMP[i];
        if (x <= p1) {
            const [p0, c0] = RAMP[i - 1];
            const k = p1 === p0 ? 1 : (x - p0) / (p1 - p0);
            const a = hex(c0); const b = hex(c1);
            return `rgb(${a.map((v, j) => Math.round(v + (b[j] - v) * k)).join(',')})`;
        }
    }
    return RAMP[RAMP.length - 1][1];
};

const toneOf = (pct) => (pct <= 0 ? 'idle' : pct > 100 ? 'over' : pct > 80 ? 'high' : pct > 50 ? 'mid' : 'ok');
const WORDS = { idle: 'unused', ok: 'healthy', mid: 'over half used', high: 'running low', over: 'over budget' };
const fmt = (n) => `${Number(n.toFixed(1))}%`;

const UtilizationMeter = ({ value, label = 'Utilisation', detail, delay = 0 }) => {
    const [ref, inView] = useInView();
    const [artRef, width] = useWidth(160);
    const gid = useId().replace(/:/g, '');

    const pct = Math.max(0, Number(value) || 0);
    const ratio = clamp(pct / 100, 0, 1);
    const tone = toneOf(pct);

    const cy = PAD + H / 2;
    const r = H / 2;
    const x1 = r;
    const x2 = Math.max(r + 8, width - r);
    const len = x2 - x1;
    const xAt = (t) => x1 + len * t;
    const headColour = colourAt(ratio);

    return (
        <div
            ref={ref}
            className="ch-util"
            data-in={inView ? '1' : '0'}
            data-tone={tone}
            role="meter"
            aria-label={`${label}: ${fmt(pct)}, ${WORDS[tone]}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(pct, 100)}
            title={detail || undefined}
        >
            <div className="ch-util-art" ref={artRef}>
                <svg width={width} height={H + PAD * 2} viewBox={`0 0 ${width} ${H + PAD * 2}`} aria-hidden="true">
                    <defs>
                        <linearGradient id={`ug-${gid}`} gradientUnits="userSpaceOnUse" x1={x1} x2={x2} y1="0" y2="0">
                            {RAMP.map(([p, c]) => <stop key={p} offset={p} stopColor={c} />)}
                        </linearGradient>
                    </defs>

                    <line className="ch-util-track" x1={x1} x2={x2} y1={cy} y2={cy} strokeWidth={H} strokeLinecap="round" />
                    {tone === 'idle' && (
                        <line className="ch-util-ghost" x1={x1 + 2} x2={x2 - 2} y1={cy} y2={cy} strokeWidth="3" strokeLinecap="round" strokeDasharray="0.1 8" />
                    )}

                    {ratio > 0 && (
                        <>
                            <line
                                className="ch-util-fill ch-anim"
                                x1={x1} x2={x2} y1={cy} y2={cy}
                                stroke={`url(#ug-${gid})`} strokeWidth={H} strokeLinecap="round"
                                pathLength="1" strokeDasharray="1" strokeDashoffset={1 - ratio}
                                style={{ '--d': `${delay}ms` }}
                            />
                            {/* A thin highlight along the top edge: the glassy "raised" look. */}
                            <line
                                className="ch-util-shine ch-anim"
                                x1={x1 + 3} x2={x2 - 3} y1={cy - H * 0.2} y2={cy - H * 0.2}
                                strokeWidth={H * 0.28} strokeLinecap="round"
                                pathLength="1" strokeDasharray="1" strokeDashoffset={1 - ratio}
                                style={{ '--d': `${delay}ms` }}
                            />
                        </>
                    )}

                    {/* Where it turns amber (50%) and where it runs low (80%). */}
                    <line className="ch-util-notch" x1={xAt(0.5)} x2={xAt(0.5)} y1={cy - r + 2.5} y2={cy + r - 2.5} strokeWidth="1.5" strokeLinecap="round" />
                    <line className="ch-util-notch" x1={xAt(0.8)} x2={xAt(0.8)} y1={cy - r + 2.5} y2={cy + r - 2.5} strokeWidth="1.5" strokeLinecap="round" />

                    {ratio > 0 && (
                        <g
                            className="ch-util-head ch-anim"
                            style={{ '--x': `${len * ratio}px`, '--d': `${delay}ms`, '--hc': headColour }}
                        >
                            <circle className="ch-util-halo" cx={x1} cy={cy} r={r + 2.5} />
                            <circle cx={x1} cy={cy} r="2.8" fill="#fff" />
                        </g>
                    )}
                </svg>
            </div>
            <span className="ch-util-chip">{tone === 'idle' ? 'Unused' : fmt(pct)}</span>
        </div>
    );
};

export default UtilizationMeter;
