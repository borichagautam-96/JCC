import React, { useRef } from 'react';
import { useSlidePill } from '../utils/slidePill';

// A tab bar whose highlight is the same slide-pill engine the sidebar uses: ONE blue glass
// lozenge that glides and stretches to the selected tab (tabs are different widths, so unlike
// the sidebar it resizes as it travels). No tab owns a background of its own.
//
//   <GlassTabs tabs={[{ key: 'a', label: 'First', count: 3 }, ...]} value={tab} onChange={setTab} />
// `count` is optional; it shows as "(3)" after the label when above zero.
// `badge` ({ text, tone: 'red' | 'amber' | 'none' }) is optional; it shows as a small pill, for "what needs attention".
//
// Real buttons with role="tab" / aria-selected, so Tab reaches them and Enter/Space selects;
// the engine follows aria-selected.
const GlassTabs = ({ tabs, value, onChange, label = 'Sections' }) => {
    const rootRef = useRef(null);
    const pillRef = useRef(null);
    useSlidePill({ rootRef, pillRef, itemSelector: '.glass-tab', activeSelector: '[aria-selected="true"]' });

    return (
        <div className="glass-tabs" role="tablist" aria-label={label} ref={rootRef}>
            <span className="glass-pill glass-pill--tab" ref={pillRef} data-visible="0" aria-hidden="true" />
            {tabs.map((tab) => (
                <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={value === tab.key}
                    className="glass-tab"
                    onClick={() => onChange(tab.key)}
                >
                    {tab.label}
                    {tab.count > 0 && <span className="glass-tab-count">({tab.count})</span>}
                    {tab.badge && <span className={`glass-tab-badge is-${tab.badge.tone || 'none'}`}>{tab.badge.text}</span>}
                </button>
            ))}
        </div>
    );
};

export default GlassTabs;
