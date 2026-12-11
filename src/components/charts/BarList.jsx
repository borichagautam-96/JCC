import React from 'react';
import ChartTooltip from './ChartTooltip';
import { useInView, useTooltip } from './chartKit';

// Horizontal bars, one row per item: label | bar | count. The bars grow in from the left
// one after another; hovering a row dims the others and shows a small tooltip with the
// detail. Same row geometry the old plain bars had (label column, 22px bar, count column).
//
// rows: [{ key, label, value, color, detail? }]   detail is the tooltip text/JSX.
const BarList = ({ rows, labelWidth = 160, valueWidth = 44, formatValue = (v) => v }) => {
    const [ref, inView] = useInView();
    const [tip, tipApi] = useTooltip();
    const max = Math.max(1, ...rows.map((r) => Number(r.value) || 0));

    return (
        <div ref={ref} className="ch-bars" data-in={inView ? '1' : '0'} onPointerLeave={tipApi.hide}>
            {rows.map((r, i) => {
                const v = Number(r.value) || 0;
                return (
                    <div
                        key={r.key}
                        className="ch-bar-row"
                        onPointerEnter={(e) => r.detail && tipApi.show(e, r.detail)}
                        onPointerMove={tipApi.move}
                        onPointerLeave={tipApi.hide}
                    >
                        <div className="ch-bar-label" style={{ width: labelWidth }} title={typeof r.label === 'string' ? r.label : undefined}>{r.label}</div>
                        <div className="ch-bar-track">
                            <div
                                className="ch-bar-fill ch-anim"
                                style={{ '--v': v / max, '--c': r.color, '--i': i }}
                            />
                        </div>
                        <div className="ch-bar-value dx-mono" style={{ width: valueWidth, color: r.color }}>{formatValue(v)}</div>
                    </div>
                );
            })}
            <ChartTooltip tip={tip} />
        </div>
    );
};

export default BarList;
