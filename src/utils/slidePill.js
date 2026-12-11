import { useEffect } from 'react';

// The slide pill: ONE engine that glides (and, for tab bars, stretches) a glass highlight to
// whichever item is current, and a second quieter pill that follows the pointer.
//
// There are no per-item backgrounds. The pill is a single absolutely-positioned element per
// bar; this engine only measures the current item and writes a transform (plus width/height).
// Everything you see — bevel, edge light, glint — is CSS (styles/shell.css).
//
// It re-binds itself: a MutationObserver watches the bar, so when a view re-renders its items
// (a different module's nav, a role change) the pill finds the new current item on its own.

// Travel time scales with distance: a one-row hop should feel brisk, a five-row trip should
// not look rushed. (A single fixed duration made short hops sluggish and long ones frantic.)
const DUR_MIN = 460;
const DUR_MAX = 840;
const durationFor = (distancePx) => Math.round(Math.min(DUR_MAX, Math.max(DUR_MIN, 400 + distancePx * 1.25)));
const LAND_MS = 720;      // how long the glint sweep is allowed to run after landing
const RESYNC_MS = 900;    // if a click never produced a navigation, glide back to the real page

const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = () => typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

export const createSlidePill = ({
    root,
    pill,
    hoverPill = null,
    itemSelector,
    activeSelector = '[aria-current="page"]',
}) => {
    let activeEl = null;
    let moveTimer = 0;
    let landTimer = 0;
    let syncTimer = 0;
    let raf = 0;
    let placedOnce = false;
    let hoverSized = '';
    let lastRect = { x: 0, y: 0, w: 0, h: 0 };

    const rectOf = (el) => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
    const sameRect = (a, b) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

    const write = (target, r) => {
        target.style.width = `${r.w}px`;
        target.style.height = `${r.h}px`;
        target.style.transform = `translate(${r.x}px, ${r.y}px)`;
        if (target === pill) lastRect = r;
    };

    // Jump with no transition (first placement, resizes) — then restore transitions next frame.
    const snap = (r) => {
        pill.classList.add('is-instant');
        write(pill, r);
        void pill.offsetWidth; // eslint-disable-line no-void
        requestAnimationFrame(() => pill.classList.remove('is-instant'));
    };

    // Glide to `el`. Drops the live blur while travelling, then glints on landing.
    const travelTo = (el, r) => {
        const ms = reduced() ? 0 : durationFor(Math.hypot(r.x - lastRect.x, r.y - lastRect.y));
        // On the bar (not the pill) so the icon pop can wait for the landing too.
        root.style.setProperty('--pill-dur', `${ms}ms`);
        window.clearTimeout(moveTimer);
        window.clearTimeout(landTimer);
        pill.classList.remove('is-landed');
        pill.classList.add('is-moving');
        activeEl = el;
        pill.dataset.visible = '1';
        write(pill, r);
        moveTimer = window.setTimeout(() => {
            pill.classList.remove('is-moving');
            pill.classList.add('is-landed');
            landTimer = window.setTimeout(() => pill.classList.remove('is-landed'), LAND_MS);
        }, ms);
    };

    const place = () => {
        const el = root.querySelector(activeSelector);
        if (!el) {
            pill.dataset.visible = '0';
            activeEl = null;
            return;
        }
        const r = rectOf(el);
        if (!r.w || !r.h) return; // hidden (display:none) — measure again when it is shown

        pill.dataset.visible = '1';
        if (!placedOnce) {
            snap(r);
            placedOnce = true;
            activeEl = el;
            return;
        }

        if (el === activeEl) {
            // Already heading here (the click got there first) or already here. Never restart
            // the glide — that cut it short — just keep the pill glued to the item's box.
            if (sameRect(r, lastRect)) return;
            if (pill.classList.contains('is-moving')) write(pill, r); // retarget mid-glide, transition intact
            else snap(r);                                             // a resize / collapse: no glide
            return;
        }

        if (reduced()) { activeEl = el; snap(r); return; }
        travelTo(el, r);
    };

    // Coalesce bursts of DOM changes into one measurement per frame.
    const schedule = () => {
        if (raf) return;
        raf = requestAnimationFrame(() => { raf = 0; place(); });
    };

    // Start gliding the instant the click lands, not when React has finished rendering the
    // next page. Rendering can stall the main thread for tens of milliseconds; a pill that
    // waits for it starts late and then jumps. Started now, the transform transition runs on
    // the compositor and stays smooth however busy the page is.
    const onClick = (event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const el = event.target.closest?.(itemSelector);
        if (!el || el === activeEl || !placedOnce || reduced()) return;
        const r = rectOf(el);
        if (!r.w || !r.h) return;
        travelTo(el, r);
        // If nothing navigated (blocked, same URL, new tab), glide back to the real page.
        window.clearTimeout(syncTimer);
        syncTimer = window.setTimeout(schedule, RESYNC_MS);
    };
    root.addEventListener('click', onClick);

    const mutations = new MutationObserver(schedule);
    mutations.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-current', 'aria-selected'] });
    // Resizing includes the sidebar collapsing, which changes every item's width.
    const resizes = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    resizes?.observe(root);
    window.addEventListener('resize', schedule);

    // ── Hover pill: slides only (a transform), never re-sizes per frame ──
    const onOver = (event) => {
        if (!hoverPill) return;
        const el = event.target.closest?.(itemSelector);
        if (!el || el.matches(activeSelector)) { hoverPill.dataset.visible = '0'; return; }
        const r = rectOf(el);
        const size = `${r.w}x${r.h}`;
        if (size !== hoverSized) {
            hoverPill.style.width = `${r.w}px`;
            hoverPill.style.height = `${r.h}px`;
            hoverSized = size;
        }
        hoverPill.style.transform = `translate(${r.x}px, ${r.y}px)`;
        hoverPill.dataset.visible = '1';
    };
    const onLeave = () => { if (hoverPill) hoverPill.dataset.visible = '0'; };
    if (hoverPill && finePointer()) {
        root.addEventListener('mouseover', onOver);
        root.addEventListener('mouseleave', onLeave);
    }

    place();

    return {
        refresh: schedule,
        destroy() {
            mutations.disconnect();
            resizes?.disconnect();
            window.removeEventListener('resize', schedule);
            root.removeEventListener('mouseover', onOver);
            root.removeEventListener('mouseleave', onLeave);
            root.removeEventListener('click', onClick);
            window.clearTimeout(syncTimer);
            window.clearTimeout(moveTimer);
            window.clearTimeout(landTimer);
            cancelAnimationFrame(raf);
        },
    };
};

// React binding. The bar renders its own pill elements (so React owns the DOM); this hook
// just hands them to the engine and cleans up.
//
//   const navRef = useRef(); const pillRef = useRef(); const hoverRef = useRef();
//   useSlidePill({ rootRef: navRef, pillRef, hoverPillRef: hoverRef, itemSelector: '.sb-item' });
export const useSlidePill = ({ rootRef, pillRef, hoverPillRef, itemSelector, activeSelector }) => {
    useEffect(() => {
        if (!rootRef.current || !pillRef.current) return undefined;
        const engine = createSlidePill({
            root: rootRef.current,
            pill: pillRef.current,
            hoverPill: hoverPillRef?.current || null,
            itemSelector,
            activeSelector,
        });
        return () => engine.destroy();
        // The refs and selectors are fixed for the life of the bar.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
};
