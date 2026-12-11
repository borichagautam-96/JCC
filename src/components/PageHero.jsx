import React from 'react';
import CountUp from './CountUp';

// The calm page header used across the printing screens: an icon tile, the title, a one-line
// subtitle, optional at-a-glance stats and optional actions on the right.
//
//   <PageHero icon={Printer} title="My Printing Jobs" sub="…" stats={[{ label: 'Need you', value: 2, tone: 'warn' }]}>
//       <button className="btn btn-primary">+ New</button>
//   </PageHero>
const PageHero = ({ icon: Icon, title, sub, stats, children }) => (
    <header className="ph-hero">
        {Icon && <span className="ph-icon" aria-hidden="true"><Icon size={24} /></span>}
        <div className="ph-text">
            <h1 className="ph-title">{title}</h1>
            {sub && <p className="ph-sub">{sub}</p>}
        </div>
        {stats && stats.length > 0 && (
            <ul className="ph-stats">
                {stats.map((s) => (
                    <li key={s.label} className={`ph-stat${s.tone ? ` is-${s.tone}` : ''}`}>
                        <b>{typeof s.value === 'number' ? <CountUp value={s.value} /> : s.value}</b><span>{s.label}</span>
                    </li>
                ))}
            </ul>
        )}
        {children && <div className="ph-actions">{children}</div>}
    </header>
);

export default PageHero;
