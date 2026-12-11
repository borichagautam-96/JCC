// Depth effects for the Hub + Logistics pilot (see styles/depth.css).
//
// The rule: JavaScript only WRITES numbers (CSS custom properties, one transform for the
// backdrop spotlight); CSS draws everything. One delegated listener per concern for the whole
// document, one rAF per frame, and nothing at all runs under prefers-reduced-motion or on
// a touch device — those get the calm static state.
//
// It sits beside utils/liquidGlass.js rather than replacing it: that engine owns the
// --lg-mx/--lg-my reflection; this one owns tilt, glare, springs and the backdrop spotlight. They write
// different properties, so an element can carry both.

const reducedQuery = typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const fineQuery = typeof window !== 'undefined' ? window.matchMedia('(pointer: fine)') : null;

export const prefersReducedMotion = () => !!reducedQuery?.matches;
const canPointerFx = () => !prefersReducedMotion() && !!fineQuery?.matches;

// ── Springs ──────────────────────────────────────────────────────────────────
// Sample the step response of a damped spring at 60fps and hand it to CSS as a linear()
// easing, so "pop-in" really overshoots and settles instead of faking it with a bezier.
//   x(t) = 1 - e^(-zeta*w0*t) * (cos(wd*t) + (zeta*w0/wd) * sin(wd*t))
const springEasing = ({ zeta, w0, ms }) => {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const frames = Math.round((ms / 1000) * 60);
    const points = [];
    for (let i = 0; i <= frames; i += 1) {
        const t = i / 60;
        const x = 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
        points.push(i === frames ? '1' : x.toFixed(4));
    }
    return `linear(${points.join(', ')})`;
};

const SPRINGS = {
    soft: { zeta: 0.6, w0: 11.9, ms: 560 },     // settles ~560ms, ~9% overshoot
    snappy: { zeta: 0.5, w0: 40, ms: 200 },     // settles ~200ms, ~16% overshoot
};

const installSprings = () => {
    const root = document.documentElement;
    // Keep the cubic-bezier fallbacks declared in CSS when linear() is unsupported.
    const supported = typeof CSS !== 'undefined' && CSS.supports?.('transition-timing-function', 'linear(0, 1)');
    if (supported) {
        root.style.setProperty('--dx-ease-soft', springEasing(SPRINGS.soft));
        root.style.setProperty('--dx-ease-snappy', springEasing(SPRINGS.snappy));
    }
    root.style.setProperty('--dx-dur-soft', `${SPRINGS.soft.ms}ms`);
    root.style.setProperty('--dx-dur-snappy', `${SPRINGS.snappy.ms}ms`);
};

// ── Tilt + glare ─────────────────────────────────────────────────────────────
const TILT_MAX = 7; // degrees
const TILT_PROPS = ['--tilt-x', '--tilt-y', '--gx', '--gy', '--px', '--py'];
const clamp01 = (v) => Math.min(1, Math.max(0, v));

let tiltEl = null;
let tiltRect = null;
let tx = 0.5;
let ty = 0.5;
let tiltRaf = 0;

const flushTilt = () => {
    tiltRaf = 0;
    if (!tiltEl) return;
    const px = tx * 2 - 1;
    const py = ty * 2 - 1;
    tiltEl.style.setProperty('--tilt-x', `${(-py * TILT_MAX).toFixed(2)}deg`);
    tiltEl.style.setProperty('--tilt-y', `${(px * TILT_MAX).toFixed(2)}deg`);
    tiltEl.style.setProperty('--gx', `${(tx * 100).toFixed(1)}%`);
    tiltEl.style.setProperty('--gy', `${(ty * 100).toFixed(1)}%`);
    tiltEl.style.setProperty('--px', px.toFixed(3));
    tiltEl.style.setProperty('--py', py.toFixed(3));
};

// Remove (not zero) the properties, so the card springs back to its CSS rest state.
const releaseTilt = () => {
    if (tiltEl) TILT_PROPS.forEach((p) => tiltEl.style.removeProperty(p));
    tiltEl = null;
    tiltRect = null;
};

// ── Backdrop: pointer spotlight + parallax ──────────────────────────────────
// --sx/--sy (px) place the lit-grid circle under the pointer; --bx/--by (-1..1) drive the few
// pixels the blobs and grid shift with it. Written on the wrapper once per frame.
let backdrop = null;
let bx = 0;
let by = 0;
let spotX = 0;
let spotY = 0;
let backdropRaf = 0;

const flushBackdrop = () => {
    backdropRaf = 0;
    if (!backdrop) return;
    backdrop.style.setProperty('--sx', `${spotX}px`);
    backdrop.style.setProperty('--sy', `${spotY}px`);
    backdrop.style.setProperty('--bx', bx.toFixed(3));
    backdrop.style.setProperty('--by', by.toFixed(3));
};

const onPointerMove = (event) => {
    if (!canPointerFx()) return;

    // Backdrop: only exists on pages that render a <DxBackdrop/>.
    if (!backdrop || !backdrop.isConnected) backdrop = document.querySelector('.dx-backdrop');
    if (backdrop) {
        spotX = event.clientX;
        spotY = event.clientY;
        bx = (event.clientX / window.innerWidth) * 2 - 1;
        by = (event.clientY / window.innerHeight) * 2 - 1;
        backdrop.dataset.on = '1';
        if (!backdropRaf) backdropRaf = requestAnimationFrame(flushBackdrop);
    }

    const el = event.target.closest?.('.dx-tilt');
    if (el !== tiltEl) {
        releaseTilt();
        tiltEl = el;
        // Measured once on entry: re-measuring a card that is mid-tilt would feed its own
        // rotation back into the maths and make it jitter.
        tiltRect = el ? el.getBoundingClientRect() : null;
    }
    if (!tiltEl || !tiltRect) return;

    tx = clamp01((event.clientX - tiltRect.left) / tiltRect.width);
    ty = clamp01((event.clientY - tiltRect.top) / tiltRect.height);
    if (!tiltRaf) tiltRaf = requestAnimationFrame(flushTilt);
};

const onPointerOut = (event) => {
    // relatedTarget is null when the pointer leaves the window.
    if (!event.relatedTarget) {
        releaseTilt();
        if (backdrop) backdrop.dataset.on = '0';
    }
};

// ── Click effects ────────────────────────────────────────────────────────────
// Anything marked data-fx-click gets a temporary .is-fx (the icon's "success" state).
// CSS decides what that looks like; reduced motion shows the end state at once.
const FX_MS = 2000;

// Play the success state on a button. Used by the delegated click handler below AND called
// directly by code that should only celebrate once the action has actually SUCCEEDED — a
// Save that failed validation must not show a tick.
export const playFx = (el) => {
    if (!el || el.disabled) return;
    el.classList.remove('is-fx');
    // Force a reflow so a second call restarts the animation instead of being ignored.
    void el.offsetWidth; // eslint-disable-line no-void
    el.classList.add('is-fx');
    window.clearTimeout(el.fxTimer);
    el.fxTimer = window.setTimeout(() => el.classList.remove('is-fx'), FX_MS);
};

const onClick = (event) => {
    const el = event.target.closest?.('[data-fx-click]');
    if (el) playFx(el);
};

// Run an action after an icon animation has had time to play (Reset spins, THEN acts).
// Under reduced motion there is no animation, so there is no delay either.
export const afterFx = (fn, ms = 460) => {
    if (prefersReducedMotion()) { fn(); return; }
    window.setTimeout(fn, ms);
};

let installed = false;

export const initDepthFx = () => {
    if (installed || typeof document === 'undefined') return;
    installed = true;

    installSprings();

    document.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerout', onPointerOut, { passive: true });
    // A scroll moves the card under a stale measured rect — let go until the next move.
    document.addEventListener('scroll', releaseTilt, { passive: true, capture: true });
    document.addEventListener('click', onClick);
};
