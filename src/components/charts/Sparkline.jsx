import React, { useId, useMemo } from 'react';
import { useInView, useWidth } from './chartKit';

// A tiny trend line for a KPI tile: a line and a soft area under it, with a dot on the latest
// value. It draws itself left to right when the tile first scrolls into view and the dot pops at
// the end; with reduced motion you get the finished line. It is a picture of the shape only (no
// axes, no numbers), so the spoken label says what it shows, from the first value to the last.
//
//   data    numbers, oldest first (at least two to draw a line)
//   color   any CSS colour or var()
//   label   what the line is, e.g. "Claims raised per week"
//   unit    appended to the first/last values in the spoken label
const PAD = 4;

const Sparkline = ({ data, color = 'var(--stat-blue)', label = 'Trend', height = 34, unit = '', delay = 0 }) => {
    const [ref, inView] = useInView();
    const [wrapRef, width] = useWidth(140);
    const uid = useId().replace(/:/g, '');
    const values = useMemo(() => (Array.isArray(data) ? data.map((n) => Number(n) || 0) : []), [data]);

    const geo = useMemo(() => {
        if (values.length < 2) return null;
        const max = Math.max(...values);
        const min = Math.min(...values);
        const span = max - min;
        const w = Math.max(60, width);
        const x = (i) => PAD + (i * (w - PAD * 2)) / (values.length - 1);
        // Flat data sits on the middle of the box rather than hugging the bottom edge.
        const y = (v) => (span === 0 ? height / 2 : PAD + (1 - (v - min) / span) * (height - PAD * 2 - 2));
        const pts = values.map((v, i) => [x(i), y(v)]);
        const line = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join('');
        const area = `${line}L${pts[pts.length - 1][0].toFixed(1)} ${height}L${pts[0][0].toFixed(1)} ${height}Z`;
        return { w, line, area, last: pts[pts.length - 1] };
    }, [values, width, height]);

    const first = values[0];
    const last = values[values.length - 1];
    const spoken = values.length < 2
        ? `${label}: not enough data yet`
        : `${label}, last ${values.length} weeks: from ${first}${unit} to ${last}${unit}`;

    return (
        <div ref={(node) => { ref.current = node; wrapRef.current = node; }} className="ch-spark" data-in={inView ? '1' : '0'} style={{ height, '--c': color, '--d': `${delay}ms` }}>
            {geo && (
                <svg width={geo.w} height={height} viewBox={`0 0 ${geo.w} ${height}`} role="img" aria-label={spoken}>
                    <defs>
                        <linearGradient id={`sp-${uid}`} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0" stopColor="var(--c)" stopOpacity="0.32" />
                            <stop offset="1" stopColor="var(--c)" stopOpacity="0" />
                        </linearGradient>
                    </defs>
                    <path className="ch-spark-area ch-anim" d={geo.area} fill={`url(#sp-${uid})`} />
                    <path className="ch-spark-line ch-anim" d={geo.line} pathLength="1" />
                    <circle className="ch-spark-halo ch-anim" cx={geo.last[0]} cy={geo.last[1]} r="6" />
                    <circle className="ch-spark-dot ch-anim" cx={geo.last[0]} cy={geo.last[1]} r="3" />
                </svg>
            )}
            {!geo && <span className="dx-sr-only">{spoken}</span>}
        </div>
    );
};

export default Sparkline;
