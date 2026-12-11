import { useEffect } from 'react';

// Behaviour every modal in the app should have and, until now, did not:
//   - the page behind stops scrolling while one is open,
//   - focus moves into it, Tab stays inside it, and focus returns to where it was on close,
//   - Escape closes it (by clicking its backdrop, so each modal's own close logic runs).
//
// There are ~25 hand-written modals (`.app-modal-backdrop`, `.voucher-modal-backdrop`,
// `.team-modal-overlay`), each with its own open/close state in its page. Rather than edit every
// one, this watches for them once, at the shell. It never changes a modal's content, and it
// leaves alone everything that already manages itself: the dialog provider's overlays, and the
// dropdown / date-picker lists (an Escape meant for those must close only those).
const MODAL = '.app-modal-backdrop, .voucher-modal-backdrop, .team-modal-overlay';
const SELF_MANAGED = '.lg-dialog-overlay, .dx-sel-pop, .dp-pop';
const EDITABLE = 'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([readonly]):not([disabled]), textarea:not([readonly]):not([disabled]), .dx-select-trigger:not(:disabled), .dp-input:not(:disabled)';
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const topModal = () => {
    const all = document.querySelectorAll(MODAL);
    return all.length ? all[all.length - 1] : null;
};

const focusables = (root) => Array.from(root.querySelectorAll(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);

export const useModalBehaviour = () => {
    useEffect(() => {
        let openCount = 0;
        let previousOverflow = '';
        let returnTo = null;
        let focusTimer = 0;

        const sync = () => {
            const count = document.querySelectorAll(MODAL).length;
            if (count > 0 && openCount === 0) {
                // First modal opened: freeze the page, remember where focus was, move it inside.
                previousOverflow = document.body.style.overflow;
                document.body.style.overflow = 'hidden';
                returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                window.clearTimeout(focusTimer);
                focusTimer = window.setTimeout(() => {
                    const modal = topModal();
                    if (!modal || modal.contains(document.activeElement)) return; // it already took focus
                    const card = modal.firstElementChild || modal;
                    const first = focusables(card).find((el) => !el.closest('.app-modal-actions')) || focusables(card)[0];
                    if (first) first.focus({ preventScroll: true });
                    else if (card instanceof HTMLElement) { card.setAttribute('tabindex', '-1'); card.focus({ preventScroll: true }); }
                }, 60);
            } else if (count === 0 && openCount > 0) {
                document.body.style.overflow = previousOverflow;
                window.clearTimeout(focusTimer);
                if (returnTo && document.contains(returnTo)) returnTo.focus({ preventScroll: true });
                returnTo = null;
            }
            openCount = count;
        };

        const onKeyDown = (e) => {
            const modal = topModal();
            if (!modal) return;
            if (e.key === 'Escape') {
                if (document.querySelector(SELF_MANAGED)) return;
                // Click the backdrop itself: the modal's own onClick runs, whatever "close" means
                // for it (and a modal that does not close on outside click does not close here).
                modal.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
                // A window that ignores outside clicks and only READS (no fields to lose) closes
                // through its own Close button. A form never does: Escape must not throw away
                // what someone has typed — they use Cancel for that.
                requestAnimationFrame(() => {
                    if (!document.body.contains(modal)) return;
                    if (modal.querySelector(EDITABLE)) return;
                    const closer = Array.from(modal.querySelectorAll('button')).find((b) => /^(close|done|ok|dismiss)$/i.test(b.textContent.trim()));
                    if (closer) closer.click();
                });
                return;
            }
            if (e.key !== 'Tab') return;
            if (document.querySelector('.lg-dialog-overlay')) return;
            const card = modal.firstElementChild || modal;
            const items = focusables(card);
            if (!items.length) return;
            const first = items[0];
            const last = items[items.length - 1];
            if (e.shiftKey && (document.activeElement === first || !card.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && (document.activeElement === last || !card.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
        };

        const mo = new MutationObserver(sync);
        mo.observe(document.body, { childList: true, subtree: true });
        document.addEventListener('keydown', onKeyDown, true);
        sync();
        return () => {
            mo.disconnect();
            document.removeEventListener('keydown', onKeyDown, true);
            window.clearTimeout(focusTimer);
            if (openCount > 0) document.body.style.overflow = previousOverflow;
        };
    }, []);
};

export default useModalBehaviour;
