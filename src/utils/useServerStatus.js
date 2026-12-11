import { useEffect, useState } from 'react';

// Is the server reachable? Asks the public /api/health endpoint, so it works before anyone is
// signed in. States: 'checking' (first look), 'ok', 'down'.
//
// It re-checks every 30s (every 8s while down, so the dot recovers quickly), skips a check
// while the tab is hidden, and checks at once when the browser comes back online. A request
// that takes longer than 4s counts as down.
const OK_EVERY_MS = 30000;
const DOWN_EVERY_MS = 8000;
const TIMEOUT_MS = 4000;

export const useServerStatus = () => {
    const [state, setState] = useState('checking');

    useEffect(() => {
        let alive = true;
        let timer = 0;

        const schedule = (ms) => {
            window.clearTimeout(timer);
            if (alive) timer = window.setTimeout(check, ms); // eslint-disable-line no-use-before-define
        };

        async function check() {
            window.clearTimeout(timer);
            if (document.hidden) { schedule(OK_EVERY_MS); return; }
            const controller = new AbortController();
            const timeout = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
            let next = 'down';
            try {
                const res = await fetch('/api/health', { signal: controller.signal, cache: 'no-store' });
                const body = await res.json().catch(() => ({}));
                if (res.ok && body?.status === 'ok') next = 'ok';
            } catch { /* unreachable or timed out */ }
            window.clearTimeout(timeout);
            if (!alive) return;
            setState(next);
            schedule(next === 'ok' ? OK_EVERY_MS : DOWN_EVERY_MS);
        }

        check();
        const onOnline = () => check();
        window.addEventListener('online', onOnline);
        return () => {
            alive = false;
            window.clearTimeout(timer);
            window.removeEventListener('online', onOnline);
        };
    }, []);

    return state;
};

export default useServerStatus;
