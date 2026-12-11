import React from 'react';
import { clamp, useInView } from './chartKit';

// A notched meter. The track is a row of notches; the fill sweeps in from zero on a
// no-bounce ease when the meter first appears and glides when the value changes.
// An optional marker shows a threshold (e.g. a reorder level) on the same scale.
//
//   value / max   how full (max defaults to 100, so `value` can be a percentage)
//   marker        a value on the same scale to mark with a tick
//   color         any CSS colour or var(); defaults to the blue stat colour
//   label         spoken name, since the meter has no visible text of its own
const LinearGauge = ({ value, max = 100, marker, color = 'var(--stat-blue)', label, height = 10, delay = 0 }) => {
    const [ref, inView] = useInView();
    const safeMax = max > 0 ? max : 1;
    const ratio = clamp((Number(value) || 0) / safeMax, 0, 1);
    const markerAt = marker > 0 ? clamp(marker / safeMax, 0, 1) : null;

    return (
        <div
            ref={ref}
            className="ch-gauge"
            data-in={inView ? '1' : '0'}
            role="meter"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={safeMax}
            aria-valuenow={Math.min(Number(value) || 0, safeMax)}
            style={{ height: height + 6 }}
        >
            <div className="ch-gauge-track" style={{ height }}>
                <div
                    className="ch-gauge-fill ch-anim"
                    style={{ '--v': ratio, '--c': color, '--d': `${delay}ms` }}
                />
            </div>
            {markerAt != null && <i className="ch-gauge-mark" style={{ left: `${markerAt * 100}%`, height: height + 6 }} />}
        </div>
    );
};

export default LinearGauge;
