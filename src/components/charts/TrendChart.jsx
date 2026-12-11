import React, { useId, useMemo, useRef, useState } from 'react';
import ChartTooltip from './ChartTooltip';
import { clamp, niceMax, useInView, useTooltip, useWidth } from './chartKit';

// A stepped area chart for a running balance. Steps (not a smooth curve) on purpose: a
// balance holds its value until the next movement, so a curve would draw stock levels
// that never existed.
//
// It reveals left to right with a clip, has a dashed horizontal grid, and on hover shows a
// vertical crosshair, a dot in a soft halo that springs open, and a tooltip.
//
//   points   [{ t: ms timestamp, v: number, note?: string }] — oldest first
//   unit     appended to values ("pcs")
const M = { top: 12, right: 14, bottom: 24, left: 40 };
const HOUR = 3600000;

// Axis labels adapt to the span: times when it is within a day or two (a day's activity
// would otherwise label every tick "26 Nov"), dates otherwise.
const axisLabel = (t, span) => (span <= 36 * HOUR
    ? new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    : new Date(t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }));
const dateLong = (t) => new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const TrendChart = ({ points, unit = '', height = 190, color = 'var(--stat-blue)', ariaLabel }) => {
    const [rootRef, inView] = useInView();
    const [wrapRef, width] = useWidth(520);
    const [tip, tipApi] = useTooltip();
    const [hover, setHover] = useState(null);
    const uid = useId().replace(/:/g, '');
    const svgRef = useRef(null);

    const geo = useMemo(() => {
        const t0 = points[0].t;
        const t1 = points[points.length - 1].t;
        // At least an hour wide, so a single burst of activity is not a vertical line.
        const span = Math.max(t1 - t0, HOUR);
        const vals = points.map((p) => p.v);
        const lo = Math.min(0, ...vals);
        const hi = niceMax(Math.max(...vals, 1));
        const iw = Math.max(40, width - M.left - M.right);
        const ih = height - M.top - M.bottom;
        const x = (t) => M.left + ((t - t0) / span) * iw;
        const y = (v) => M.top + ih - ((v - lo) / (hi - lo || 1)) * ih;

        // Step-after: hold the value until the next point.
        let line = `M${x(points[0].t)} ${y(points[0].v)}`;
        for (let i = 1; i < points.length; i += 1) {
            line += ` H${x(points[i].t)} V${y(points[i].v)}`;
        }
        line += ` H${M.left + iw}`;
        const base = y(Math.max(lo, 0));
        const area = `${line} V${base} H${x(points[0].t)} Z`;

        const ticks = [0, 1, 2, 3].map((i) => lo + ((hi - lo) * i) / 3);
        const xTicks = [0, 1, 2, 3].map((i) => t0 + (span * i) / 3);
        return { x, y, line, area, ticks, xTicks, iw, ih, t0, span };
    }, [points, width, height]);

    const onMove = (event) => {
        const box = svgRef.current.getBoundingClientRect();
        // Pointer → chart units (the box may be mid-scale inside an opening dialog).
        const px = clamp((event.clientX - box.left) * (width / (box.width || width)), M.left, M.left + geo.iw);
        const t = geo.t0 + ((px - M.left) / geo.iw) * geo.span;
        // Last point at or before the pointer: that is the balance in force there.
        let idx = 0;
        for (let i = 0; i < points.length; i += 1) { if (points[i].t <= t) idx = i; else break; }
        setHover(idx);
        const p = points[idx];
        tipApi.show(event, (
            <>
                <div className="ch-tip-title">{dateLong(p.t)}</div>
                <div className="ch-tip-line"><i className="ch-dot" style={{ background: color }} /> <b className="dx-mono">{p.v.toLocaleString('en-IN')}</b> {unit}</div>
                {p.note && <div className="ch-tip-note">{p.note}</div>}
            </>
        ));
    };
    const onLeave = () => { setHover(null); tipApi.hide(); };

    const hp = hover != null ? points[hover] : null;

    return (
        <div ref={rootRef} className="ch-trend" data-in={inView ? '1' : '0'}>
            <div ref={wrapRef} className="ch-trend-wrap">
                <svg
                    ref={svgRef}
                    className="ch-trend-svg"
                    viewBox={`0 0 ${width} ${height}`}
                    width={width}
                    height={height}
                    role="img"
                    aria-label={ariaLabel}
                    onPointerMove={onMove}
                    onPointerLeave={onLeave}
                >
                    <defs>
                        <linearGradient id={`${uid}-fill`} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" style={{ stopColor: color, stopOpacity: 0.32 }} />
                            <stop offset="100%" style={{ stopColor: color, stopOpacity: 0 }} />
                        </linearGradient>
                    </defs>

                    <g className="ch-grid" aria-hidden="true">
                        {geo.ticks.map((tv) => (
                            <g key={tv}>
                                <line x1={M.left} x2={M.left + geo.iw} y1={geo.y(tv)} y2={geo.y(tv)} />
                                <text x={M.left - 8} y={geo.y(tv)} textAnchor="end" dominantBaseline="middle">{Math.round(tv).toLocaleString('en-IN')}</text>
                            </g>
                        ))}
                        {geo.xTicks.map((t, i) => (
                            <text key={t} x={geo.x(t)} y={height - 6} textAnchor={i === 0 ? 'start' : i === geo.xTicks.length - 1 ? 'end' : 'middle'}>{axisLabel(t, geo.span)}</text>
                        ))}
                    </g>

                    {/* The reveal clips this group, so the line wipes in left to right. */}
                    <g className="ch-trend-reveal ch-anim">
                        <path d={geo.area} fill={`url(#${uid}-fill)`} />
                        <path d={geo.line} className="ch-trend-line" style={{ stroke: color }} />
                    </g>

                    {hp && (
                        <g aria-hidden="true" className="ch-hover">
                            <line className="ch-crosshair" x1={geo.x(hp.t)} x2={geo.x(hp.t)} y1={M.top} y2={M.top + geo.ih} />
                            <g style={{ transform: `translate(${geo.x(hp.t)}px, ${geo.y(hp.v)}px)` }} className="ch-hover-dot">
                                <circle className="ch-halo" r="9" style={{ fill: color }} />
                                <circle r="4" style={{ fill: color }} className="ch-core" />
                            </g>
                        </g>
                    )}
                </svg>
            </div>
            <ChartTooltip tip={tip} />
        </div>
    );
};

export default TrendChart;
