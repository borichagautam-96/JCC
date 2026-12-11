// "Fill in" / "Check" / "View" on the invoice result card: go to that part of the form and point at it.
export const showField = (element, focus) => {
    if (!element) return;
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    element.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
    window.setTimeout(() => (focus ?? element.querySelector('button.dx-select-trigger, input:not([tabindex="-1"]), button'))?.focus?.({ preventScroll: true }), 350);
    element.classList.remove('fp-ping');
    void element.offsetWidth; // eslint-disable-line no-void
    element.classList.add('fp-ping');
    window.setTimeout(() => element.classList.remove('fp-ping'), 1500);
};
