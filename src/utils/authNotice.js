// A one-line reason shown on the sign-in screen after you were taken there: "Your session expired",
// "You've been signed out". Kept in sessionStorage (it survives the page reload that follows, and
// goes away with the tab), and shown once.
const KEY = 'infloai-auth-notice';

export const setAuthNotice = (kind, message) => {
    try { sessionStorage.setItem(KEY, JSON.stringify({ kind, message: message || '' })); } catch { /* storage blocked */ }
};

export const peekAuthNotice = () => {
    try {
        const raw = sessionStorage.getItem(KEY);
        const n = raw ? JSON.parse(raw) : null;
        return n && typeof n.kind === 'string' ? n : null;
    } catch {
        return null;
    }
};

export const clearAuthNotice = () => {
    try { sessionStorage.removeItem(KEY); } catch { /* storage blocked */ }
};
