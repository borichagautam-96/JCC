import React, { useEffect, useId, useMemo, useState } from 'react';
import CountUp from '../CountUp';
import { apportion, formatInt, useInView } from './chartKit';

// A donut drawn as a ring of radial ticks. On entry the ticks light up one after another
// around the ring like a gauge filling; hovering a slice (or its legend row) pushes that
// slice's ticks outward quickly and lets them settle slowly, so sweeping across the ring
// leaves a trail, while the other slices dim. The centre shows the total, or the hovered
// slice's value.
//
// Data in, nothing invented: slices are {key, label, value, color}. Zero-value slices are
// kept in the legend (so the list does not jump) but get no ticks.
const SIZE = 176;
const CX = SIZE / 2;
const R_OUT = 80;
const R_IN = 62;
const HIT_PAD = 10;

const polar = (r, deg) => {
    const a = (deg * Math.PI) / 180;
    return [CX + r * Math.cos(a), CX + r * Math.sin(a)];
};

const sectorPath = (startDeg, endDeg, r0, r1) => {
    const [x0, y0] = polar(r1, startDeg);
    const [x1, y1] = polar(r1, endDeg);
    const [x2, y2] = polar(r0, endDeg);
    const [x3, y3] = polar(r0, startDeg);
    const large = endDeg - startDeg > 180 ? 1 : 0;
    return `M${x0} ${y0} A${r1} ${r1} 0 ${large} 1 ${x1} ${y1} L${x2} ${y2} A${r0} ${r0} 0 ${large} 0 ${x3} ${y3} Z`;
};

const TickRing = ({
    slices,
    ticks = 96,
    centerLabel = 'Total',
    formatValue = formatInt,
    formatCenter,          // the big centre number; defaults to formatValue (e.g. a compact ₹1.2L)
    ariaLabel,
    onHot,                 // optional: told which slice (index, or null) is hovered or focused
}) => {
    const [rootRef, inView] = useInView();
    const [hot, setHot] = useState(null);
    useEffect(() => { onHot?.(hot); }, [hot, onHot]);
    const uid = useId();

    const total = slices.reduce((s, x) => s + (Number(x.value) || 0), 0);

    // Lay the ticks out: each live slice gets its share, plus one empty slot after it.
    const { tickList, arcs } = useMemo(() => {
        const live = slices.map((s) => (Number(s.value) > 0 ? Number(s.value) : 0));
        const liveCount = live.filter(Boolean).length;
        const gaps = liveCount > 1 ? liveCount : 0;
        const counts = apportion(live, Math.max(liveCount, ticks - gaps));
        const list = [];
        const arcList = [];
        let cursor = 0;
        const step = 360 / ticks;
        slices.forEach((s, si) => {
            const n = counts[si];
            if (!n) return;
            const startIdx = cursor;
            for (let k = 0; k < n; k += 1) {
                const deg = -90 + (cursor + k + 0.5) * step;
                const rad = (deg * Math.PI) / 180;
                list.push({ si, deg, dx: Math.cos(rad), dy: Math.sin(rad), order: cursor + k });
            }
            cursor += n;
            // The gap slot belongs to the slice before it for hit-testing.
            const endIdx = cursor + (gaps ? 1 : 0);
            arcList.push({ si, from: -90 + startIdx * step, to: -90 + endIdx * step });
            cursor = endIdx;
        });
        return { tickList: list, arcs: arcList };
    }, [slices, ticks]);

    const step = 360 / ticks;
    const hotSlice = hot != null ? slices[hot] : null;
    const centerValue = hotSlice ? Number(hotSlice.value) || 0 : total;
    const centerText = hotSlice ? hotSlice.label : centerLabel;
    const pct = hotSlice && total > 0 ? Math.round((centerValue / total) * 100) : null;

    const summary = ariaLabel
        || `${centerLabel}: ${formatValue(total)}. ${slices.filter((s) => s.value > 0).map((s) => `${s.label} ${formatValue(s.value)}`).join(', ')}.`;

    return (
        <div
            ref={rootRef}
            className="ch-ring"
            data-in={inView ? '1' : '0'}
            data-hot={hot != null ? '1' : '0'}
            style={{ '--ch-stagger': `${Math.round(1000 / ticks)}ms` }}
        >
            <div className="ch-ring-art" style={{ width: SIZE, height: SIZE }}>
                <svg viewBox={`0 0 ${SIZE} ${SIZE}`} width={SIZE} height={SIZE} role="img" aria-label={summary}>
                    {/* The faint full ring underneath: what the ticks light up. */}
                    <g className="ch-ring-track" aria-hidden="true">
                        {Array.from({ length: ticks }, (_, i) => {
                            const rad = ((-90 + (i + 0.5) * step) * Math.PI) / 180;
                            return (
                                <line
                                    key={i}
                                    x1={CX + R_IN * Math.cos(rad)} y1={CX + R_IN * Math.sin(rad)}
                                    x2={CX + R_OUT * Math.cos(rad)} y2={CX + R_OUT * Math.sin(rad)}
                                />
                            );
                        })}
                    </g>
                    <g aria-hidden="true">
                        {tickList.map((t) => {
                            const s = slices[t.si];
                            return (
                                <line
                                    key={`${uid}-${s.key}-${t.order}`}
                                    className={`ch-tick ch-anim${hot === t.si ? ' is-hot' : ''}`}
                                    x1={CX + R_IN * Math.cos((t.deg * Math.PI) / 180)} y1={CX + R_IN * Math.sin((t.deg * Math.PI) / 180)}
                                    x2={CX + R_OUT * Math.cos((t.deg * Math.PI) / 180)} y2={CX + R_OUT * Math.sin((t.deg * Math.PI) / 180)}
                                    style={{ stroke: s.color, '--ti': t.order, '--dx': t.dx.toFixed(3), '--dy': t.dy.toFixed(3) }}
                                />
                            );
                        })}
                    </g>
                    {/* Generous invisible sectors: a 2.5px tick is a poor pointer target. */}
                    <g>
                        {arcs.map((a) => (
                            <path
                                key={`${uid}-hit-${slices[a.si].key}`}
                                className="ch-ring-hit"
                                d={sectorPath(a.from, a.to, R_IN - HIT_PAD, R_OUT + HIT_PAD)}
                                onPointerEnter={() => setHot(a.si)}
                                onPointerLeave={() => setHot(null)}
                            />
                        ))}
                    </g>
                </svg>
                <div className="ch-ring-center" aria-hidden="true">
                    <span className="ch-ring-center-label">{centerText}</span>
                    <CountUp className="ch-ring-center-value dx-mono" value={centerValue} format={formatCenter || formatValue} />
                    <span className="ch-ring-center-pct">{pct != null ? `${pct}%` : ' '}</span>
                </div>
            </div>

            <ul className="ch-legend">
                {slices.map((s, i) => {
                    const v = Number(s.value) || 0;
                    return (
                        <li key={s.key}>
                            <button
                                type="button"
                                className={`ch-legend-row${hot === i ? ' is-hot' : ''}${v === 0 ? ' is-zero' : ''}`}
                                onPointerEnter={() => setHot(i)}
                                onPointerLeave={() => setHot(null)}
                                onFocus={() => setHot(i)}
                                onBlur={() => setHot(null)}
                            >
                                <i className="ch-dot" style={{ background: s.color }} />
                                <span className="ch-legend-label">{s.label}</span>
                                <span className="ch-legend-value dx-mono">{formatValue(v)}</span>
                                <span className="ch-legend-pct">{total > 0 ? `${Math.round((v / total) * 100)}%` : '—'}</span>
                            </button>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
};

export default TickRing;
