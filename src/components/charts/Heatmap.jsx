import React from 'react';
import ChartTooltip from './ChartTooltip';
import { useInView, useTooltip } from './chartKit';

// A grid of cells: rows × columns, shaded in four steps (plus an empty state) by how much
// of the row's largest value each cell holds. Cells sweep in column by column, each one
// fading in, rising a little and scaling up; hovering one dims the rest.
//
// rows:  [{ key, label, hint? }]     cols: [{ key, label }]
// get(rowKey, colKey) → number|undefined     describe(row, col, value) → tooltip content
const levelOf = (value, rowMax) => {
    if (!(value > 0) || !(rowMax > 0)) return 0;
    return Math.min(4, Math.max(1, Math.ceil((value / rowMax) * 4)));
};

const Heatmap = ({ rows, cols, get, describe, rowHeader = 'Item', caption }) => {
    const [ref, inView] = useInView();
    const [tip, tipApi] = useTooltip();

    return (
        <div ref={ref} className="ch-heat-wrap" data-in={inView ? '1' : '0'} onPointerLeave={tipApi.hide}>
            <div
                className="ch-heat"
                role="table"
                aria-label={caption}
                style={{ gridTemplateColumns: `minmax(120px, 190px) repeat(${cols.length}, minmax(64px, 1fr))` }}
            >
                <div className="ch-heat-head ch-heat-corner" role="columnheader">{rowHeader}</div>
                {cols.map((c) => <div key={c.key} className="ch-heat-head" role="columnheader" title={c.label}>{c.label}</div>)}

                {rows.map((r, ri) => {
                    const values = cols.map((c) => Number(get(r.key, c.key)) || 0);
                    const rowMax = Math.max(0, ...values);
                    return (
                        <React.Fragment key={r.key}>
                            <div className="ch-heat-rowlabel" role="rowheader" title={r.label}>{r.label}</div>
                            {cols.map((c, ci) => {
                                const v = values[ci];
                                const level = levelOf(v, rowMax);
                                return (
                                    <div
                                        key={c.key}
                                        role="cell"
                                        className="ch-cell ch-anim"
                                        data-level={level}
                                        style={{ '--cd': `${ci * 55 + ri * 14}ms` }}
                                        onPointerEnter={(e) => tipApi.show(e, describe(r, c, v))}
                                        onPointerMove={tipApi.move}
                                    >
                                        {v > 0 ? v : ''}
                                    </div>
                                );
                            })}
                        </React.Fragment>
                    );
                })}
            </div>
            <div className="ch-heat-legend" aria-hidden="true">
                <span>Less</span>
                {[0, 1, 2, 3, 4].map((l) => <i key={l} className="ch-cell-swatch" data-level={l} />)}
                <span>More</span>
            </div>
            <ChartTooltip tip={tip} />
        </div>
    );
};

export default Heatmap;
