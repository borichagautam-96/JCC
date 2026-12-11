import React from 'react';
import { ArrowRight } from 'lucide-react';
import CountUp from './CountUp';
import Sparkline from './charts/Sparkline';

// A KPI tile for the dashboards: rises in turn (--i), tilts under the pointer with a moving
// glare, and counts up when the value is a number. A string (e.g. "4.2 h" or an em dash)
// is shown as-is — only real numbers animate.
//
// Same markup the plain `.metric-card` pages used, so the glass material, label and value
// styles are unchanged; this only adds the depth behaviour.
//
// `onClick` (optional) makes the tile a link: it gets the pointer, a keyboard route
// (Enter / Space) and a small "hint →" line saying where it goes.
//
// Two more things a tile can opt into (nothing changes for a tile that does not pass them):
//   trend   { data: number[], label, unit? }  a sparkline under the number (components/charts/Sparkline)
//   alert   { tone: 'amber' | 'red', text }   a slow glowing edge and a line of text, for a tile that
//                                             needs attention (e.g. claims waiting too long)
const KpiCard = ({ label, value, color, index = 0, prefix = '', suffix = '', onClick, hint, trend, alert }) => {
    const link = typeof onClick === 'function';
    const linkProps = link ? {
        role: 'link',
        tabIndex: 0,
        onClick,
        onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(e); } },
    } : {};
    return (
        <div className={`metric-card dx-tilt dx-rise${link ? ' is-link' : ''}${alert ? ` kpi-alert is-${alert.tone || 'amber'}` : ''}`} style={{ '--i': index }} {...linkProps}>
            <span className="dx-glare" aria-hidden="true" />
            {alert && <span className="kpi-edge" aria-hidden="true" />}
            <h3 className="metric-label">{label}</h3>
            <p className="metric-value dx-mono" style={{ color }}>
                {typeof value === 'number'
                    ? <CountUp value={value} prefix={prefix} suffix={suffix} />
                    : value}
            </p>
            {trend && Array.isArray(trend.data) && trend.data.length > 1 && (
                <div className="kpi-spark">
                    <Sparkline data={trend.data} color={color} label={trend.label || label} unit={trend.unit || ''} delay={index * 120 + 200} />
                </div>
            )}
            {alert && alert.text && <span className="kpi-alert-note" role="status">{alert.text}</span>}
            {link && hint && <span className="kpi-go">{hint}<ArrowRight size={13} aria-hidden="true" /></span>}
        </div>
    );
};

export default KpiCard;
