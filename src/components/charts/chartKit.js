import { useCallback, useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../../utils/depthFx';

// Shared plumbing for the SVG/CSS charts (see styles/charts.css).
//
// The motion language, borrowed from Bklit's charts: one entrance curve and ~1.1s for
// reveals, ~0.9s for small marks, a 500ms tween when data changes. All of it is CSS; the
// helpers here only say WHEN to start (once the chart is on screen) and measure size.

export const ENTER_MS = 1100;

// Starts a chart's entrance once it is actually visible, so a chart below the fold does
// not play (and finish) while nobody is looking. Resolves to "in" at once when there is
// no IntersectionObserver or when motion is reduced (there is nothing to wait for).
export const useInView = () => {
    const ref = useRef(null);
    const [inView, setInView] = useState(() => prefersReducedMotion() || typeof IntersectionObserver === 'undefined');

    useEffect(() => {
        if (inView) return undefined;
        const el = ref.current;
        if (!el) return undefined;
        const io = new IntersectionObserver((entries) => {
            if (entries.some((e) => e.isIntersecting)) {
                setInView(true);
                io.disconnect();
            }
        }, { threshold: 0.15 });
        io.observe(el);
        return () => io.disconnect();
    }, [inView]);

    return [ref, inView];
};

// Width of an element, kept current. Charts draw to this so they are crisp at any size.
export const useWidth = (initial = 320) => {
    const ref = useRef(null);
    const [width, setWidth] = useState(initial);
    useEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        // offsetWidth, not getBoundingClientRect: a chart inside a dialog that is still
        // scaling in would otherwise be measured at its mid-animation size.
        const measure = () => setWidth(Math.max(120, el.offsetWidth));
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    return [ref, width];
};

// Pointer-following tooltip state. `show` and `move` take the pointer event; the tooltip
// itself (ChartTooltip) is a portal, so no overflow:hidden card can clip it.
export const useTooltip = () => {
    const [tip, setTip] = useState({ x: 0, y: 0, content: null, visible: false, fresh: true });
    // `fresh` = it was hidden a moment ago, so jump to the pointer instead of gliding in
    // from wherever it last was. Moving between marks while visible glides.
    const show = useCallback((event, content) => {
        setTip((t) => ({ x: event.clientX, y: event.clientY, content, visible: true, fresh: !t.visible }));
    }, []);
    const move = useCallback((event) => {
        setTip((t) => (t.visible ? { ...t, x: event.clientX, y: event.clientY, fresh: false } : t));
    }, []);
    const hide = useCallback(() => setTip((t) => (t.visible ? { ...t, visible: false } : t)), []);
    return [tip, { show, move, hide }];
};

// ── small maths ──────────────────────────────────────────────────────────────
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// A "nice" upper bound for an axis so the top gridline is a round number.
export const niceMax = (max) => {
    if (!(max > 0)) return 1;
    const pow = 10 ** Math.floor(Math.log10(max));
    const n = max / pow;
    const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
    return step * pow;
};

// ₹ in the Indian system, compact: 1,234 → ₹1,234 · 1.2L · 3.4Cr
export const formatCompactINR = (n) => {
    const v = Number(n) || 0;
    const abs = Math.abs(v);
    if (abs >= 1e7) return `₹${(v / 1e7).toFixed(abs >= 1e8 ? 1 : 2).replace(/\.?0+$/, '')}Cr`;
    if (abs >= 1e5) return `₹${(v / 1e5).toFixed(abs >= 1e6 ? 1 : 2).replace(/\.?0+$/, '')}L`;
    return `₹${Math.round(v).toLocaleString('en-IN')}`;
};

export const formatInt = (n) => (Number(n) || 0).toLocaleString('en-IN');

// Split `total` slots between weights by largest remainder, giving every non-zero weight at
// least one slot. Used to turn slice values into whole ticks.
export const apportion = (weights, slots) => {
    const total = weights.reduce((a, b) => a + b, 0);
    if (total <= 0 || slots <= 0) return weights.map(() => 0);
    const raw = weights.map((w) => (w / total) * slots);
    const out = raw.map((r, i) => (weights[i] > 0 ? Math.max(1, Math.floor(r)) : 0));
    let used = out.reduce((a, b) => a + b, 0);
    // Hand out leftover slots to the biggest fractional parts, take back from the biggest
    // slices if the minimum-one rule overshot.
    const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac);
    for (let k = 0; used < slots && k < order.length * 4; k += 1) {
        const { i } = order[k % order.length];
        if (weights[i] > 0) { out[i] += 1; used += 1; }
    }
    while (used > slots) {
        let big = 0;
        out.forEach((v, i) => { if (v > out[big]) big = i; });
        if (out[big] <= 1) break;
        out[big] -= 1; used -= 1;
    }
    return out;
};
