// The last few pages a person opened, remembered on this device, for the hub's "continue where you
// left off" row. Newest first, no repeats. Only a path and its title are stored (nothing about the data).
const KEY = 'recent_pages';
const MAX = 6;

export const readRecentPages = () => {
    try {
        const list = JSON.parse(localStorage.getItem(KEY) || '[]');
        return Array.isArray(list) ? list.filter((r) => r && typeof r.to === 'string' && typeof r.title === 'string') : [];
    } catch {
        return [];
    }
};

export const recordRecentPage = (to, title) => {
    if (!to || !title) return;
    try {
        const next = [{ to, title, at: Date.now() }, ...readRecentPages().filter((r) => r.to !== to)].slice(0, MAX);
        localStorage.setItem(KEY, JSON.stringify(next));
    } catch { /* storage unavailable: the row just stays empty */ }
};
