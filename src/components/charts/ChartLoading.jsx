import React from 'react';

// Loading state for a chart: a skeleton stroke with a bright segment travelling along it,
// and a label whose highlight sweeps across the text. Both stop under reduced motion
// (see styles/charts.css), leaving a calm static skeleton and the label.
const ChartLoading = ({ label = 'Loading…', height = 160 }) => (
    <div className="ch-loading" role="status" style={{ height }}>
        <svg viewBox="0 0 300 80" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 62 C30 60 40 30 75 36 S120 66 150 48 S205 12 235 28 S280 40 300 20" pathLength="100" className="ch-loading-base" />
            <path d="M0 62 C30 60 40 30 75 36 S120 66 150 48 S205 12 235 28 S280 40 300 20" pathLength="100" className="ch-loading-pulse" />
        </svg>
        <span className="ch-loading-label">{label}</span>
    </div>
);

export default ChartLoading;
