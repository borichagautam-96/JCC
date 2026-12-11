import { useCallback } from 'react';
import { useAuth, getDeviceId } from '../contexts/AuthContext';

const authHeaders = (getToken) => ({
    Authorization: `Bearer ${getToken()}`,
    'X-Device-ID': getDeviceId(),
});

// Thin wrapper over fetch for /api/logistics: adds the auth headers, parses JSON and
// throws an Error carrying the server's message, so pages can just try/catch.
export const useLogisticsApi = () => {
    const { getToken } = useAuth();

    // `idempotencyKey`: send the same key when a request is retried, and the server posts it once.
    // `formData`: a multipart upload (the browser sets the Content-Type, with its boundary).
    return useCallback(async (path, { method = 'GET', body, idempotencyKey, formData } = {}) => {
        const headers = { ...authHeaders(getToken) };
        if (!formData) headers['Content-Type'] = 'application/json';
        if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
        const res = await fetch(`/api/logistics${path}`, {
            method,
            headers,
            body: formData || (body === undefined ? undefined : JSON.stringify(body)),
        });
        let data = null;
        try { data = await res.json(); } catch { /* empty body */ }
        if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
        return data;
    }, [getToken]);
};

// Fetches a file (Excel, PDF) with the auth headers. `open: true` shows it in a new tab
// (the challan); otherwise it is saved under the server's suggested filename.
export const useLogisticsDownload = () => {
    const { getToken } = useAuth();

    return useCallback(async (path, { open = false, fallbackName = 'download' } = {}) => {
        const res = await fetch(`/api/logistics${path}`, { headers: authHeaders(getToken) });
        if (!res.ok) {
            let message = `Download failed (${res.status})`;
            try { message = (await res.json()).error || message; } catch { /* not JSON */ }
            throw new Error(message);
        }
        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        if (open) {
            window.open(url, '_blank', 'noopener');
            setTimeout(() => window.URL.revokeObjectURL(url), 60000);
            return;
        }
        const match = /filename="?([^";]+)"?/i.exec(res.headers.get('Content-Disposition') || '');
        const a = document.createElement('a');
        a.href = url;
        a.download = match?.[1] || fallbackName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => window.URL.revokeObjectURL(url), 5000);
    }, [getToken]);
};

// Locations come from the shared /api/locations endpoint (active ones only).
export const useLocationsApi = () => {
    const { getToken } = useAuth();
    return useCallback(async () => {
        const res = await fetch('/api/locations', { headers: authHeaders(getToken) });
        if (!res.ok) throw new Error('Failed to load locations');
        return res.json();
    }, [getToken]);
};

// A fresh key per form (not per click), so a double click or a retry cannot post twice.
export const newIdempotencyKey = () => (
    typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`
);

// Opens a stored document (auth header required, so not a plain link).
export const useLogisticsFile = () => {
    const { getToken } = useAuth();
    return useCallback(async (path) => {
        const res = await fetch(`/api/logistics${path}`, { headers: authHeaders(getToken) });
        if (!res.ok) {
            let message = `Could not open the file (${res.status})`;
            try { message = (await res.json()).error || message; } catch { /* not JSON */ }
            throw new Error(message);
        }
        const url = window.URL.createObjectURL(await res.blob());
        window.open(url, '_blank', 'noopener');
        setTimeout(() => window.URL.revokeObjectURL(url), 60000);
    }, [getToken]);
};

// ?a=1&b=2 from an object, skipping blanks.
export const toQuery = (obj) => {
    const p = new URLSearchParams();
    Object.entries(obj).forEach(([k, v]) => { if (v) p.set(k, v); });
    const s = p.toString();
    return s ? `?${s}` : '';
};

export const MOVEMENT_LABELS = {
    stock_in: 'Stock in',
    dispatch_out: 'Dispatched out',
    dispatch_in: 'Received',
    dispatch_cancel: 'Dispatch cancelled',
    adjustment: 'Adjustment',
    damage: 'Damaged / lost',
    grn_in: 'Goods received (GRN)',
    reserve: 'Stock reserved',
    reserve_release: 'Reservation released',
    quarantine_in: 'Moved to quarantine',
    quarantine_out: 'Written off from quarantine',
    quarantine_release: 'Released from quarantine',
    recovered: 'Recovered',
    reversal: 'Reversal',
};

export const BUCKET_LABELS = { usable: 'Usable', quarantine: 'Quarantine', reserved: 'Reserved' };

export const REQUEST_STATUS_LABELS = {
    submitted: 'Awaiting approval', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled',
    partially_dispatched: 'Partly dispatched', fulfilled: 'Fulfilled',
};
export const requestBadgeClass = (status) => (
    status === 'fulfilled' ? 'badge badge-success'
        : status === 'rejected' || status === 'cancelled' ? 'badge badge-danger'
            : status === 'submitted' ? 'badge badge-warning' : 'badge badge-info'
);

export const DISCREPANCY_LABELS = { missing: 'Missing', damaged: 'Damaged', rejected: 'Rejected', incorrect: 'Incorrect item' };

export const LOCATION_TYPE_LABELS = {
    central_warehouse: 'Central warehouse', regional_warehouse: 'Regional warehouse', internal_store: 'Internal store', department: 'Department',
    project_location: 'Project location', customer_location: 'Customer location', vendor_location: 'Vendor location', other_external: 'Other external',
};

// A return reuses the dispatch movement types; say "Return" so the ledger reads right.
export const movementLabel = (m) => {
    if (m.dispatch_type === 'return') {
        if (m.movement_type === 'dispatch_out') return 'Return sent';
        if (m.movement_type === 'dispatch_in') return 'Return received';
        if (m.movement_type === 'dispatch_cancel') return 'Return cancelled';
    }
    return MOVEMENT_LABELS[m.movement_type] || m.movement_type;
};

export const STATUS_LABELS = {
    requested: 'Awaiting approval',
    in_transit: 'In transit',
    received: 'Received',
    cancelled: 'Cancelled',
    rejected: 'Rejected',
};

export const statusBadgeClass = (status) => (
    status === 'received' ? 'badge badge-success'
        : status === 'cancelled' || status === 'rejected' ? 'badge badge-danger'
            : 'badge badge-warning'
);

export const formatDateTime = (value) => {
    if (!value) return '—';
    // SQLite datetime('now') is UTC without a zone marker; mark it so the browser converts.
    const d = new Date(String(value).includes('T') ? value : `${String(value).replace(' ', 'T')}Z`);
    return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString();
};
