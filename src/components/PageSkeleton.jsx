import React from 'react';

// Shimmer placeholders shown while a page loads its first data: the SHAPE of what is coming
// (a header, a row of KPI tiles, a table) instead of a lone spinner, so the page does not jump
// when the data lands.
//
//   <PageSkeleton />                         header + a card of lines (the original)
//   <PageSkeleton kpis={3} table />          header + 3 KPI tiles + a table
//   <PageSkeleton table columns={6} rows={8} />
//   <TableSkeleton rows={5} columns={5} />   just a table-shaped block, to drop into a card
//   <SkeletonRows rows={5} columns={7} />    <tr>s for inside a <tbody> that is loading

const widthFor = (r, c) => `${[88, 62, 74, 48, 82, 56, 68][(r * 3 + c * 2) % 7]}%`;

export const TableSkeleton = ({ rows = 6, columns = 5 }) => (
    <div className="dx-skel-table" role="status" aria-label="Loading">
        <div className="dx-skel-table-head" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
            {Array.from({ length: columns }, (_, c) => <div key={c} className="dx-skel" style={{ height: '0.7rem', width: `${52 + (c % 3) * 12}%` }} />)}
        </div>
        {Array.from({ length: rows }, (_, r) => (
            <div key={r} className="dx-skel-table-row" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)`, '--i': r }}>
                {Array.from({ length: columns }, (_, c) => <div key={c} className="dx-skel" style={{ height: '0.9rem', width: widthFor(r, c) }} />)}
            </div>
        ))}
        <span className="dx-sr-only">Loading…</span>
    </div>
);

export const SkeletonRows = ({ rows = 5, columns = 5 }) => (
    <>
        {Array.from({ length: rows }, (_, r) => (
            <tr key={`sk-${r}`} aria-hidden="true">
                {Array.from({ length: columns }, (_, c) => (
                    <td key={c}><div className="dx-skel" style={{ height: '0.9rem', width: widthFor(r, c) }} /></td>
                ))}
            </tr>
        ))}
    </>
);

// ── Layout skeletons: the real page's silhouette, so nothing jumps when the data lands ─────────────
//   <PageSkeleton layout="dashboard" />  hero, search, KPI tiles, tabs, a table
//   <PageSkeleton layout="list" />       hero with stat chips, filter/tabs bar, a table
//   <PageSkeleton layout="detail" />     hero, progress steps, a details card, a table
//   <PageSkeleton layout="form" />       hero and two form cards of input fields
//   <PageSkeleton layout="cards" />      hero with stat chips and a grid of claim cards, each with its progress rail
const Bar = ({ w, h = '0.9rem', style }) => <div className="dx-skel" style={{ width: w, height: h, ...style }} />;

const SkHero = ({ chips = 0 }) => (
    <div className="dx-skel-hero">
        <div className="dx-skel dx-skel-icon" />
        <div className="dx-skel-hero-text">
            <Bar w="13rem" h="1.5rem" />
            <Bar w="min(24rem, 80%)" h="0.8rem" style={{ marginTop: '0.55rem' }} />
        </div>
        {chips > 0 && (
            <div className="dx-skel-chips">
                {Array.from({ length: chips }, (_, i) => <div key={i} className="dx-skel dx-skel-chip" />)}
            </div>
        )}
    </div>
);

const SkTabs = ({ n = 4 }) => (
    <div className="dx-skel-tabs">{Array.from({ length: n }, (_, i) => <div key={i} className="dx-skel" style={{ width: `${5 + (i % 3) * 1.6}rem`, height: '2rem', borderRadius: 999 }} />)}</div>
);

const SkCard = ({ children }) => <div className="dx-skel-card">{children}</div>;

const LayoutSkeleton = ({ layout, rows, columns }) => (
    <div className="container page-shell" role="status" aria-live="polite" aria-label="Loading">
        {layout === 'dashboard' && (
            <>
                <SkHero />
                <div className="dx-skel dx-skel-search" />
                <div className="dx-skel-kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                    {Array.from({ length: 6 }, (_, i) => (
                        <div key={i} className="dx-skel-kpi" style={{ '--i': i }}>
                            <Bar w="40%" h="1.7rem" style={{ margin: '0 auto' }} />
                            <Bar w="62%" h="0.7rem" style={{ margin: '0.7rem auto 0' }} />
                        </div>
                    ))}
                </div>
                <SkTabs n={4} />
                <SkCard><TableSkeleton rows={rows || 4} columns={columns || 5} /></SkCard>
            </>
        )}
        {layout === 'list' && (
            <>
                <SkHero chips={2} />
                <SkCard>
                    <SkTabs n={4} />
                    <TableSkeleton rows={rows || 7} columns={columns || 7} />
                </SkCard>
            </>
        )}
        {layout === 'detail' && (
            <>
                <SkHero chips={3} />
                <SkCard>
                    <div className="dx-skel-steps">
                        {Array.from({ length: 5 }, (_, i) => (
                            <div key={i} className="dx-skel-step"><div className="dx-skel" style={{ width: 32, height: 32, borderRadius: '50%' }} /><Bar w="70%" h="0.7rem" /></div>
                        ))}
                    </div>
                </SkCard>
                <SkCard>
                    <div className="dx-skel-fields">
                        {Array.from({ length: 8 }, (_, i) => <Bar key={i} w={`${60 + (i % 3) * 14}%`} h="0.9rem" />)}
                    </div>
                </SkCard>
                <SkCard><TableSkeleton rows={rows || 3} columns={columns || 6} /></SkCard>
            </>
        )}
        {layout === 'cards' && (
            <>
                <SkHero chips={3} />
                <SkTabs n={4} />
                <div className="dx-skel-cards">
                    {Array.from({ length: rows || 6 }, (_, i) => (
                        <div key={i} className="dx-skel-claim" style={{ '--i': i }}>
                            <div className="dx-skel-claim-head">
                                <Bar w="5.5rem" h="1.05rem" />
                                <div className="dx-skel" style={{ width: '4.6rem', height: '1.4rem', borderRadius: 999 }} />
                            </div>
                            <Bar w="72%" h="0.85rem" style={{ marginTop: '0.7rem' }} />
                            <Bar w="40%" h="0.75rem" style={{ marginTop: '0.5rem' }} />
                            <div className="dx-skel-rail" aria-hidden="true">
                                {Array.from({ length: 4 }, (_, k) => <div key={k} className="dx-skel" style={{ width: 28, height: 28, borderRadius: '50%' }} />)}
                            </div>
                        </div>
                    ))}
                </div>
            </>
        )}
        {layout === 'form' && (
            <>
                <SkHero />
                {[0, 1].map((k) => (
                    <SkCard key={k}>
                        <Bar w="9rem" h="1.1rem" style={{ marginBottom: '1.1rem' }} />
                        <div className="dx-skel-form">
                            {Array.from({ length: k === 0 ? 4 : 3 }, (_, i) => (
                                <div key={i}><Bar w="40%" h="0.7rem" style={{ marginBottom: '0.5rem' }} /><div className="dx-skel dx-skel-input" /></div>
                            ))}
                        </div>
                    </SkCard>
                ))}
            </>
        )}
        <span className="dx-sr-only">Loading…</span>
    </div>
);

const PageSkeleton = ({ rows = 6, kpis = 0, table = false, columns = 5, layout }) => (layout ? <LayoutSkeleton layout={layout} rows={rows === 6 ? undefined : rows} columns={columns === 5 ? undefined : columns} /> : (
    <div className="container page-shell" role="status" aria-live="polite" aria-label="Loading">
        <div className="dx-skel-header">
            <div className="dx-skel" style={{ width: '12rem', height: '1.6rem' }} />
            <div className="dx-skel" style={{ width: '22rem', maxWidth: '70%', height: '0.9rem', marginTop: '0.6rem' }} />
        </div>
        {kpis > 0 && (
            <div className="dx-skel-kpis" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(${kpis > 3 ? 170 : 220}px, 1fr))` }}>
                {Array.from({ length: kpis }, (_, i) => (
                    <div key={i} className="dx-skel-kpi" style={{ '--i': i }}>
                        <div className="dx-skel" style={{ width: '45%', height: '0.7rem' }} />
                        <div className="dx-skel" style={{ width: '60%', height: '1.7rem', marginTop: '0.7rem' }} />
                    </div>
                ))}
            </div>
        )}
        <div className="dx-skel-card">
            {table ? <TableSkeleton rows={rows} columns={columns} /> : Array.from({ length: rows }, (_, i) => (
                <div key={i} className="dx-skel" style={{ height: '1rem', width: `${92 - (i % 3) * 14}%`, marginBottom: '0.9rem' }} />
            ))}
        </div>
        <span className="dx-sr-only">Loading…</span>
    </div>
));

export default PageSkeleton;
