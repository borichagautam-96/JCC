// The light/dark change as a reveal that grows out of the switch.
//
// Two separate jobs, deliberately kept apart:
//   1. SWAP the palette in one transition-free frame (add .theme-swap, which zeroes every
//      transition, change data-theme, force a reflow, remove .theme-swap). Nothing is left
//      half-way between two palettes.
//   2. REVEAL it. The View Transitions API snapshots the old page and the new one, and we
//      grow the new one outward from the switch with a clip-path circle (780ms). A soft
//      "ripple" — one element, transform/opacity only — rides along for colour. Without the
//      View Transitions API the ripple alone plays and the swap is still instant.
//
// Under prefers-reduced-motion the swap is instant and nothing else happens.

const DURATION = 780;
const EASING = 'cubic-bezier(0.33, 0, 0.2, 1)';

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const playRipple = (x, y, toDark, maxRadius) => {
    const el = document.createElement('div');
    el.className = 'theme-ripple';
    el.setAttribute('aria-hidden', 'true');
    // Cool blue going to light, warm orange going to dark.
    const colour = toDark ? 'rgba(255, 122, 26, 0.5)' : 'rgba(90, 150, 255, 0.5)';
    el.style.background = `radial-gradient(circle, ${colour} 0%, transparent 68%)`;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    document.body.appendChild(el);

    const scale = (maxRadius * 2.2) / 160;
    const animation = el.animate(
        [
            { transform: 'scale(0.1)', opacity: 0.9 },
            { transform: `scale(${scale})`, opacity: 0 },
        ],
        { duration: DURATION, easing: EASING },
    );
    const cleanup = () => el.remove();
    animation.onfinish = cleanup;
    animation.oncancel = cleanup;
    window.setTimeout(cleanup, DURATION + 120); // belt and braces
};

/**
 * @param {'light'|'dark'} next   the theme to switch to
 * @param {HTMLElement|null} originEl   the element the reveal grows from (the switch)
 * @param {() => void} apply   must set data-theme (and persist) synchronously
 */
export const switchThemeWithReveal = (next, originEl, apply) => {
    const root = document.documentElement;

    const swap = () => {
        root.classList.add('theme-swap');
        apply();
        void root.offsetWidth; // eslint-disable-line no-void
        root.classList.remove('theme-swap');
    };

    if (reduced()) { swap(); return; }

    const rect = originEl?.getBoundingClientRect();
    const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const y = rect ? rect.top + rect.height / 2 : 0;
    const maxRadius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));

    playRipple(x, y, next === 'dark', maxRadius);

    if (typeof document.startViewTransition !== 'function') { swap(); return; }

    // Give the switch its own layer in the transition (see shell.css). The name is set only for the
    // length of the transition and only on this element, so two switches never share it.
    if (originEl) originEl.style.viewTransitionName = 'theme-toggle';
    const transition = document.startViewTransition(swap);
    const release = () => { if (originEl) originEl.style.viewTransitionName = ''; };
    transition.finished.then(release, release);
    transition.ready
        .then(() => {
            root.animate(
                { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${maxRadius}px at ${x}px ${y}px)`] },
                { duration: DURATION, easing: EASING, pseudoElement: '::view-transition-new(root)' },
            );
        })
        .catch(() => { /* the swap already happened; the reveal is only decoration */ });
};
