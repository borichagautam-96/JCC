import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Plus, FileSpreadsheet, Pencil, Trash2, TriangleAlert, ChevronLeft, ChevronRight, Building2 } from 'lucide-react';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import { useDialog } from '../components/DialogProvider';
import { TableSkeleton } from '../components/PageSkeleton';
import GlassTabs from '../components/GlassTabs';
import EmptyState from '../components/EmptyState';
import Highlight from '../components/Highlight';
import RowMenu from '../components/RowMenu';
import { useSortable, SortTh } from '../utils/useSortable';

const INITIAL_FORM_DATA = { vendorName: '', vendorCode: '', address: '', mailId: '' };
const PAGE_SIZE = 15;

// The order the list has always been shown in (a short list of the vendors people use most comes first).
const TEMP_ALLOWED_VENDOR_NAMES = [
    'ALLWYN JUMBO PRINTS AND EXCHANGER PVT LTD',
    'Armoured Vehicles Nigam Limited',
    'Asha Furniture Works',
    'Balaji Arts',
    'Bharat Electronics Limited',
    'CHANDRAHAS SHETTY',
    'DDSPLM Pvt. Ltd.',
    'Delos Consulting Pvt. Ltd.',
    'DesignTech Systems Pvt. Ltd.',
    'GenieHR Solutions Pvt. Ltd.',
    'Global Publishing Solutions Ltd.',
    'Hornbill Studios Pvt Ltd',
    'JUSTVFX STUDIOS',
    'LOUISCIAGA OVERSEAS PVT. LTD',
    'MICROPOINT COMPUTERS PRIVATE LIMITED',
    'Pentagon System And Services Pvt. Ltd',
    'PEREVODRU',
    'PEREVODRU GLOBAL TRANSLATION SERVICES',
    'Pixlar Art Creation',
    'RAC IT SOLUTIONS PVT. LTD.',
    'Schneider Electric India Pvt. Limited (SEIPL)',
    'Shezarweb Technologies',
    'Shivam Computers',
    'SIEMENS INDUSTRY SOFTWARE (INDIA)',
    'Smartify Software Solutions LLP',
    'Somshanti Enterprises',
    'Urgent Courier',
    'Vendor Name',
    'Voice Kraft Productions',
    'White Globe Pvt. Ltd.',
    'Track On Courier',
];

const normalizeVendorName = (value) => String(value || '').trim().toLowerCase();

const TEMP_ALLOWED_VENDOR_NAME_INDEX = TEMP_ALLOWED_VENDOR_NAMES.reduce((map, name, index) => {
    map.set(normalizeVendorName(name), index);
    return map;
}, new Map());

const nameOf = (v) => v.vendor_name || v.bp_name || '';

// What the table sorts by (module scope: the hook needs a stable object).
const SORT = {
    vendor: (v) => nameOf(v),
    id: (v) => v.vendor_code,
    address: (v) => v.address,
};

// Vendor IDs look like the first four letters of the name plus a running number (ALLW003, ARMO001), so
// the next one is the highest number already used with that prefix, plus one. Only ever a suggestion.
const suggestVendorId = (name, vendors) => {
    const prefix = String(name || '').replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase();
    if (prefix.length < 3) return '';
    let max = 0;
    vendors.forEach((v) => {
        const code = String(v.vendor_code || '').toUpperCase();
        if (!code.startsWith(prefix)) return;
        const n = Number.parseInt(code.slice(prefix.length), 10);
        if (Number.isFinite(n) && n > max) max = n;
    });
    return `${prefix}${String(max + 1).padStart(3, '0')}`;
};

const VendorManagementPage = () => {
    const { getToken } = useAuth();
    const dialog = useDialog();

    const [vendors, setVendors] = useState([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [query, setQuery] = useState('');
    const [view, setView] = useState('all'); // all | attention
    const [page, setPage] = useState(1);
    const [error, setError] = useState('');
    const [importing, setImporting] = useState(false);
    const [modal, setModal] = useState(null); // null | { mode: 'add' } | { mode: 'edit', vendor }
    const [formData, setFormData] = useState(INITIAL_FORM_DATA);
    const [formError, setFormError] = useState('');
    const excelInputRef = useRef(null);

    const authHeaders = () => ({
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${getToken()}`,
        'X-Device-ID': getDeviceId(),
    });

    const parseJsonSafe = async (response) => {
        try {
            const text = await response.text();
            if (!text) return null;
            try {
                return JSON.parse(text);
            } catch {
                return { error: text };
            }
        } catch {
            return null;
        }
    };

    const fetchVendors = async () => {
        setLoading(true);
        try {
            const response = await fetch('/api/vendors', {
                headers: { 'Authorization': `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() },
            });
            if (response.status === 401) {
                globalThis.location.href = '/login';
                return;
            }
            const data = await parseJsonSafe(response);
            if (!response.ok) throw new Error(data?.error || `Failed to fetch vendors (${response.status})`);
            setVendors(Array.isArray(data) ? data : []);
        } catch (fetchError) {
            setError(fetchError.message || 'Failed to fetch vendors');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { fetchVendors(); }, []);

    // ---- the list: default order, then search, then the view ----
    const ordered = useMemo(() => [...vendors].sort((left, right) => {
        const leftName = normalizeVendorName(nameOf(left));
        const rightName = normalizeVendorName(nameOf(right));
        const leftOrder = TEMP_ALLOWED_VENDOR_NAME_INDEX.get(leftName) ?? Number.MAX_SAFE_INTEGER;
        const rightOrder = TEMP_ALLOWED_VENDOR_NAME_INDEX.get(rightName) ?? Number.MAX_SAFE_INTEGER;
        if (leftOrder !== rightOrder) return leftOrder - rightOrder;
        if (leftName === rightName) return Number(left.id || 0) - Number(right.id || 0);
        return leftName.localeCompare(rightName);
    }), [vendors]);

    // A vendor needs attention when something the form requires is empty.
    const needsAttention = (v) => !String(v.address || '').trim() || !String(v.vendor_code || '').trim();
    const attentionCount = useMemo(() => vendors.filter(needsAttention).length, [vendors]);

    const filtered = useMemo(() => {
        const needle = query.trim().toLowerCase();
        const inView = view === 'attention' ? ordered.filter(needsAttention) : ordered;
        if (!needle) return inView;
        return inView.filter((vendor) => [
            vendor.id, vendor.vendor_name, vendor.vendor_code, vendor.address, vendor.mail_id, vendor.bp_id, vendor.bp_name,
            vendor.city, vendor.country, vendor.nda_date, vendor.nda_expiry_date, vendor.nda_period_year, vendor.project_name,
            vendor.signed_hard_copy_depository_location, vendor.signed_hard_copy_depository_location_fp, vendor.item_type, vendor.vendor_path,
        ].some((field) => String(field || '').toLowerCase().includes(needle)));
    }, [query, view, ordered]);

    const sortable = useSortable(filtered, SORT);
    const rows = sortable.rows;
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    const current = Math.min(page, pages);
    const shown = rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

    useEffect(() => { setPage(1); }, [query, view, sortable.sort]);

    // ---- add / edit ----
    const openAdd = () => { setFormData(INITIAL_FORM_DATA); setFormError(''); setModal({ mode: 'add' }); };
    const openEdit = (vendor) => {
        setFormData({
            vendorName: nameOf(vendor),
            vendorCode: vendor.vendor_code || '',
            address: vendor.address || '',
            mailId: vendor.mail_id || '',
        });
        setFormError('');
        setModal({ mode: 'edit', vendor });
    };
    const closeModal = () => { if (!saving) setModal(null); };
    const updateField = (field, value) => setFormData((prev) => ({ ...prev, [field]: value }));

    const editingId = modal?.mode === 'edit' ? modal.vendor.id : null;
    const typedName = normalizeVendorName(formData.vendorName);
    const typedCode = String(formData.vendorCode || '').trim().toLowerCase();
    const nameClash = typedName ? vendors.find((v) => v.id !== editingId && normalizeVendorName(nameOf(v)) === typedName) : null;
    const codeClash = typedCode ? vendors.find((v) => v.id !== editingId && String(v.vendor_code || '').trim().toLowerCase() === typedCode) : null;
    const idSuggestion = modal && !String(formData.vendorCode).trim() ? suggestVendorId(formData.vendorName, vendors) : '';
    const missingRequired = !formData.vendorName.trim() || !formData.vendorCode.trim() || !formData.address.trim();
    // The server refuses a repeated code always, and a repeated name when adding; an edit may keep a repeated name.
    const blocked = !!codeClash || (modal?.mode === 'add' && !!nameClash);

    const handleSave = async (e) => {
        e.preventDefault();
        setFormError('');
        if (missingRequired || blocked) return;

        const base = {
            vendorName: formData.vendorName.trim(),
            vendorCode: formData.vendorCode.trim(),
            address: formData.address.trim(),
            mailId: formData.mailId.trim(),
        };
        // The server's update rewrites every column it is given, so an edit sends the vendor's other
        // details back unchanged instead of blanking them.
        const v = modal.vendor || {};
        const payload = modal.mode === 'edit'
            ? {
                ...base,
                contactNumber: v.contact_number || '',
                bpId: v.bp_id || '',
                bpName: v.bp_name || base.vendorName,
                city: v.city || '',
                country: v.country || '',
                ndaDate: v.nda_date || '',
                ndaExpiryDate: v.nda_expiry_date || '',
                ndaPeriodYear: v.nda_period_year || '',
                projectName: v.project_name || '',
                signedHardCopyDepositoryLocation: v.signed_hard_copy_depository_location || '',
                signedHardCopyDepositoryLocationFp: v.signed_hard_copy_depository_location_fp || '',
                itemType: v.item_type || '',
                path: v.vendor_path || '',
            }
            : { ...base, contactNumber: '' };

        setSaving(true);
        try {
            const response = await fetch(modal.mode === 'edit' ? `/api/vendors/${modal.vendor.id}` : '/api/vendors', {
                method: modal.mode === 'edit' ? 'PUT' : 'POST',
                headers: authHeaders(),
                body: JSON.stringify(payload),
            });
            if (response.status === 401) {
                globalThis.location.href = '/login';
                return;
            }
            const data = await parseJsonSafe(response);
            if (!response.ok) throw new Error(data?.error || `Failed to save vendor (${response.status})`);

            dialog.toast(modal.mode === 'edit' ? `${base.vendorName} updated.` : `${base.vendorName} added (${base.vendorCode}).`, { variant: 'success' });
            setModal(null);
            await fetchVendors();
        } catch (saveError) {
            setFormError(saveError.message || 'Failed to save vendor');
        } finally {
            setSaving(false);
        }
    };

    const handleDeleteVendor = async (vendor) => {
        const label = nameOf(vendor) || `ID ${vendor.id}`;
        const answer = await dialog.ask({
            tone: 'danger',
            icon: 'trash',
            title: 'Delete vendor',
            message: 'Remove this vendor from the list.',
            summary: { title: label, subtitle: vendor.address || undefined, meta: vendor.vendor_code },
            bullets: ['This cannot be undone.'],
            confirmLabel: 'Delete vendor',
        });
        const confirmed = !!answer;
        if (!confirmed) return;
        setError('');
        try {
            const response = await fetch(`/api/vendors/${vendor.id}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() },
            });
            if (response.status === 401) {
                globalThis.location.href = '/login';
                return;
            }
            const data = await parseJsonSafe(response);
            if (!response.ok) throw new Error(data?.error || `Failed to delete vendor (${response.status})`);
            dialog.toast(`${label} deleted.`, { variant: 'success' });
            await fetchVendors();
        } catch (deleteError) {
            setError(deleteError.message || 'Failed to delete vendor');
        }
    };

    // ---- Excel import ----
    // The server REPLACES the whole list with the file's rows (it clears the table first), so the person
    // is told that, with the numbers, before anything is sent.
    const handleImportVendors = async (event) => {
        const file = event.target.files?.[0];
        const reset = () => { if (excelInputRef.current) excelInputRef.current.value = ''; };
        if (!file) return;

        const answer = await dialog.ask({
            tone: 'danger',
            icon: 'warn',
            title: 'Replace the vendor list?',
            message: 'An import replaces the whole list. It does not add to it.',
            summary: { title: file.name, subtitle: `${vendors.length} vendor${vendors.length === 1 ? '' : 's'} listed now`, meta: 'Replaces all' },
            bullets: [
                `The ${vendors.length} vendor${vendors.length === 1 ? '' : 's'} listed now are removed.`,
                'Only the vendors in the file remain.',
                'This cannot be undone.',
            ],
            typeToConfirm: 'REPLACE',
            confirmLabel: 'Import and replace',
        });
        const ok = !!answer;
        if (!ok) { reset(); return; }

        setError('');
        setImporting(true);
        try {
            const body = new FormData();
            body.append('vendorFile', file);
            const response = await fetch('/api/vendors/import', {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() },
                body,
            });
            if (response.status === 401) {
                globalThis.location.href = '/login';
                return;
            }
            const data = await parseJsonSafe(response);
            if (!response.ok) throw new Error(data?.error || `Failed to import vendors (${response.status})`);

            dialog.toast(
                `Imported ${data.inserted} vendor${data.inserted === 1 ? '' : 's'} from ${data.totalRows ?? data.inserted} row${(data.totalRows ?? data.inserted) === 1 ? '' : 's'}${data.deleted ? ` · replaced ${data.deleted} previous` : ''}${data.skipped ? ` · ${data.skipped} skipped` : ''}.`,
                { variant: 'success', title: 'Import complete' },
            );
            await fetchVendors();
        } catch (importError) {
            setError(importError.message || 'Failed to import vendors');
        } finally {
            setImporting(false);
            reset();
        }
    };

    const menuFor = (vendor) => [
        { key: 'delete', label: 'Delete vendor', icon: <Trash2 size={15} />, tone: 'danger', onClick: () => handleDeleteVendor(vendor) },
    ];

    return (
        <div className="container vm-page">
            <div className="fade-in">
                <header className="vm-hero">
                    <div>
                        <h1 className="vm-title">Vendor Management</h1>
                        <p className="vm-subtitle">Manage core vendor details in one place</p>
                    </div>
                    <div className="vm-hero-actions">
                        <input ref={excelInputRef} type="file" accept=".xlsx,.xls" onChange={handleImportVendors} className="vm-file" tabIndex={-1} aria-hidden="true" />
                        <button
                            type="button"
                            className="btn btn-outline"
                            onClick={() => excelInputRef.current?.click()}
                            disabled={importing}
                            title="Upload an .xlsx/.xls with Vendor Name, Vendor ID, Vendor Address and Email ID. It replaces the whole list."
                        >
                            <FileSpreadsheet size={16} aria-hidden="true" /> {importing ? 'Importing…' : 'Import Excel'}
                        </button>
                        <button type="button" className="btn btn-primary" onClick={openAdd}>
                            <Plus size={16} aria-hidden="true" /> Add vendor
                        </button>
                    </div>
                </header>

                {error && <div className="vm-alert" role="alert">{error}</div>}

                <section className="glass-card vm-card" aria-label="Vendor list">
                    <div className="vm-toolbar">
                        <label className="vm-search">
                            <Search size={16} aria-hidden="true" />
                            <input
                                type="text"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder="Search by vendor, id, address or email"
                                aria-label="Search vendors"
                            />
                        </label>
                        <GlassTabs
                            label="Vendor view"
                            value={view}
                            onChange={setView}
                            tabs={[
                                { key: 'all', label: 'All', count: vendors.length },
                                { key: 'attention', label: 'Needs attention', badge: attentionCount > 0 ? { text: String(attentionCount), tone: 'amber' } : null },
                            ]}
                        />
                        <span className="vm-count">{rows.length === vendors.length ? `${vendors.length} vendors` : `${rows.length} of ${vendors.length} vendors`}</span>
                    </div>

                    {loading ? (
                        <TableSkeleton rows={8} columns={4} />
                    ) : (
                        <div className="vm-table-wrap">
                            <table className="table vm-table">
                                <thead>
                                    <tr>
                                        <SortTh k="vendor" sort={sortable.sort} onSort={sortable.requestSort}>Vendor</SortTh>
                                        <SortTh k="id" sort={sortable.sort} onSort={sortable.requestSort}>Vendor ID</SortTh>
                                        <SortTh k="address" sort={sortable.sort} onSort={sortable.requestSort}>Address</SortTh>
                                        <th className="vm-th-actions">Actions</th>
                                    </tr>
                                </thead>
                                <tbody key={`${view}-${current}`}>
                                    {shown.length === 0 ? (
                                        <tr>
                                            <td colSpan="4" style={{ padding: 0 }}>
                                                <EmptyState
                                                    icon={query || view === 'attention' ? 'search' : 'inbox'}
                                                    title={view === 'attention' && !query ? 'Every vendor has an address and an ID' : query ? 'No vendors match your search' : 'No vendors yet'}
                                                    hint={!query && view === 'all' ? 'Add one, or import a list from Excel.' : undefined}
                                                    compact
                                                />
                                            </td>
                                        </tr>
                                    ) : shown.map((vendor, index) => (
                                        <tr key={vendor.id} className="dx-row" style={{ '--i': Math.min(index, 14) }}>
                                            <td className="vm-vendor">
                                                <div className="vm-name"><Highlight text={nameOf(vendor) || '—'} query={query} /></div>
                                                {vendor.mail_id && <div className="vm-sub"><Highlight text={vendor.mail_id} query={query} /></div>}
                                            </td>
                                            <td className="vm-code">
                                                {vendor.vendor_code
                                                    ? <span className="dx-mono"><Highlight text={vendor.vendor_code} query={query} /></span>
                                                    : <span className="vm-chip"><TriangleAlert size={12} aria-hidden="true" /> No ID</span>}
                                            </td>
                                            <td className="vm-addr">
                                                {String(vendor.address || '').trim()
                                                    ? <span className="vm-addr-text" title={vendor.address}><Highlight text={vendor.address} query={query} /></span>
                                                    : <span className="vm-chip"><TriangleAlert size={12} aria-hidden="true" /> No address</span>}
                                            </td>
                                            <td className="vm-actions">
                                                <div className="vm-actions-row">
                                                    <button type="button" className="vh-icon vh-icon--edit" onClick={() => openEdit(vendor)} title="Edit vendor" aria-label={`Edit ${nameOf(vendor)}`}>
                                                        <Pencil size={16} aria-hidden="true" />
                                                    </button>
                                                    <RowMenu label={`More actions for ${nameOf(vendor)}`} items={menuFor(vendor)} />
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}

                    {!loading && rows.length > PAGE_SIZE && (
                        <nav className="vm-pager" aria-label="Vendor pages">
                            <span className="vm-pager-info">{(current - 1) * PAGE_SIZE + 1}–{Math.min(current * PAGE_SIZE, rows.length)} of {rows.length}</span>
                            <button type="button" className="vm-pager-btn" onClick={() => setPage(current - 1)} disabled={current <= 1} aria-label="Previous page"><ChevronLeft size={16} aria-hidden="true" /></button>
                            <span className="vm-pager-page">Page {current} of {pages}</span>
                            <button type="button" className="vm-pager-btn" onClick={() => setPage(current + 1)} disabled={current >= pages} aria-label="Next page"><ChevronRight size={16} aria-hidden="true" /></button>
                        </nav>
                    )}
                </section>

                {modal && (
                    <div className="app-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) closeModal(); }} onClick={(e) => { if (e.target === e.currentTarget) closeModal(); }}>
                        <div className="app-modal app-modal-sm vm-modal" role="dialog" aria-modal="true" aria-labelledby="vm-modal-title">
                            <h2 className="app-modal-title vm-modal-title" id="vm-modal-title">
                                <span className="vm-modal-icon" aria-hidden="true"><Building2 size={18} /></span>
                                {modal.mode === 'edit' ? 'Edit vendor' : 'Add vendor'}
                            </h2>

                            <form onSubmit={handleSave}>
                                <div className="input-group">
                                    <label className="input-label" htmlFor="vendor-name-input">Vendor *</label>
                                    <input
                                        id="vendor-name-input"
                                        type="text"
                                        className="input-field"
                                        value={formData.vendorName}
                                        onChange={(e) => updateField('vendorName', e.target.value)}
                                        placeholder="Enter vendor name"
                                        autoFocus
                                        required
                                    />
                                    {nameClash && (
                                        <p className={`vm-warn${modal.mode === 'add' ? ' is-bad' : ''}`}>
                                            {modal.mode === 'add' ? 'A vendor with this name already exists' : 'Another vendor has this name'}
                                            {nameClash.vendor_code ? ` (${nameClash.vendor_code})` : ''}.
                                        </p>
                                    )}
                                </div>

                                <div className="input-group">
                                    <label className="input-label" htmlFor="vendor-code-input">Vendor ID *</label>
                                    <input
                                        id="vendor-code-input"
                                        type="text"
                                        className={`input-field${codeClash ? ' is-invalid' : ''}`}
                                        value={formData.vendorCode}
                                        onChange={(e) => updateField('vendorCode', e.target.value)}
                                        placeholder="Enter vendor id"
                                        required
                                    />
                                    {idSuggestion && (
                                        <p className="vm-suggest">
                                            Suggested: <b className="dx-mono">{idSuggestion}</b>
                                            <button type="button" className="vm-suggest-btn" onClick={() => updateField('vendorCode', idSuggestion)}>Use it</button>
                                        </p>
                                    )}
                                    {codeClash && <p className="vm-warn is-bad">This ID is already used by {nameOf(codeClash) || 'another vendor'}.</p>}
                                </div>

                                <div className="input-group">
                                    <label className="input-label" htmlFor="vendor-address-input">Vendor Address *</label>
                                    <textarea
                                        id="vendor-address-input"
                                        className="input-field"
                                        rows="2"
                                        value={formData.address}
                                        onChange={(e) => updateField('address', e.target.value)}
                                        placeholder="Enter vendor address"
                                        required
                                    />
                                </div>

                                <div className="input-group">
                                    <label className="input-label" htmlFor="vendor-email-input">Email ID <span className="vm-opt">(optional)</span></label>
                                    <input
                                        id="vendor-email-input"
                                        type="email"
                                        className="input-field"
                                        value={formData.mailId}
                                        onChange={(e) => updateField('mailId', e.target.value)}
                                        placeholder="vendor@example.com"
                                    />
                                </div>

                                {formError && <div className="vm-alert" role="alert">{formError}</div>}

                                <div className="app-modal-actions">
                                    <button type="button" className="btn btn-outline" onClick={closeModal} disabled={saving}>Cancel</button>
                                    <button type="submit" className="btn btn-primary" disabled={saving || missingRequired || blocked}>
                                        {saving ? 'Saving…' : modal.mode === 'edit' ? 'Save changes' : 'Add vendor'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default VendorManagementPage;
