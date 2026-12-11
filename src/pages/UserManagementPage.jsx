import React, { useState, useEffect, useMemo } from 'react';
import { Search, Pencil, Trash2, Unplug, MonitorSmartphone, ChevronLeft, ChevronRight, ShieldCheck, Users } from 'lucide-react';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import { useDialog } from '../components/DialogProvider';
import { formatDateTime, parseServerDate, msSince, dateSortValue } from '../utils/datetime';
import GlassTabs from '../components/GlassTabs';
import { IconPlus, IconReset } from '../components/DxIcons';
import { playFx } from '../utils/depthFx';
import Select from '../components/Select';
import EmptyState from '../components/EmptyState';
import { useSortable, SortTh } from '../utils/useSortable';
import { TableSkeleton } from '../components/PageSkeleton';
import CountUp from '../components/CountUp';
import RowMenu from '../components/RowMenu';
import Highlight from '../components/Highlight';
import { PanelHead } from '../components/DashboardExtras';

const REMINDER_ROLE_OPTIONS = [
    { value: 'admin', label: 'Admin' },
    { value: 'manager', label: 'Manager' },
    { value: 'coordinator', label: 'Coordinator' },
    { value: 'final_approver', label: 'Final Approver' },
    { value: 'initiator', label: 'Initiator' },
    { value: 'user', label: 'User' },
];

const SHOW_APP_SECURITY_SETTINGS = import.meta.env.VITE_SHOW_USER_SECURITY_SETTINGS === 'true';

// Where a user stands right now, read from the same fields the badges always used.
const sessionOf = (u) => {
    if (!u.active_session) return 'none';
    const expires = parseServerDate(u.active_session.expires_at);
    return expires && expires > new Date() ? 'active' : 'expired';
};
const deviceOf = (u) => (u.registered_device_id ? 'bound' : 'unbound');
const SESSION_LABEL = { active: 'Active', expired: 'Expired', none: 'No session' };
const roleLabel = (role) => String(role || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const PAGE_SIZE = 15;

// The status filter: what the summary tiles set, and what the dropdown offers.
const STATUS_FILTERS = [
    { value: 'all', label: 'Any status' },
    { value: 'bound', label: 'Device bound' },
    { value: 'unbound', label: 'Device unbound' },
    { value: 'active', label: 'Session active' },
    { value: 'expired', label: 'Session expired' },
    { value: 'none', label: 'No session' },
];
const matchesStatus = (u, status) => (
    status === 'all' ? true
        : status === 'bound' || status === 'unbound' ? deviceOf(u) === status
            : sessionOf(u) === status
);

// The audit log's action codes, in words, with a tone: green = bound, amber = unbound, red = refused,
// blue = limit changed, purple = data cleared.
const AUDIT_ACTIONS = {
    BOUND: { label: 'Bound', tone: 'green' },
    ADMIN_UNBOUND: { label: 'Unbound by admin', tone: 'amber' },
    BULK_UNBOUND: { label: 'Bulk unbind', tone: 'amber' },
    REJECTED_DEVICE_TAKEN: { label: 'Rejected · device taken', tone: 'red' },
    REJECTED_DEVICE_MISMATCH: { label: 'Rejected · wrong device', tone: 'red' },
    ACCOUNT_LIMIT_CHANGED: { label: 'Limit changed', tone: 'blue' },
    DATA_CLEARED: { label: 'Data cleared', tone: 'purple' },
};
const auditAction = (code) => AUDIT_ACTIONS[code] || { label: roleLabel(String(code || '').toLowerCase()) || '—', tone: 'none' };
const AUDIT_SORT = {
    date: (l) => dateSortValue(l.created_at, 0),
    user: (l) => l.user_name,
    action: (l) => auditAction(l.action).label,
    by: (l) => l.performed_by_name || 'System',
};
const ago = (value) => {
    const ms = msSince(value);
    if (ms === null) return '';
    const min = Math.floor(ms / 60000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min} min ago`;
    const h = Math.floor(min / 60);
    if (h < 24) return `${h} h ago`;
    const d = Math.floor(h / 24);
    return d < 30 ? `${d} day${d === 1 ? '' : 's'} ago` : '';
};

const USER_SORT = {
    ps: (u) => u.ps_number,
    name: (u) => u.name,
    role: (u) => u.role,
    // Signed in on a bound device first, then the rest.
    access: (u) => ({ active: 0, expired: 1, none: 2 }[sessionOf(u)] * 2 + (deviceOf(u) === 'bound' ? 0 : 1)),
    limit: (u) => Number(u.account_limit) || 1,
};

const UserManagementPage = () => {
    const { getToken } = useAuth();
    const dialog = useDialog();
    const [users, setUsers] = useState([]);
    const [userQuery, setUserQuery] = useState('');
    const [roleFilter, setRoleFilter] = useState('all');
    const [statusFilter, setStatusFilter] = useState('all');
    const [userPage, setUserPage] = useState(1);
    const filteredUsers = useMemo(() => {
        const needle = userQuery.trim().toLowerCase();
        return users.filter((u) => (
            (roleFilter === 'all' || u.role === roleFilter)
            && matchesStatus(u, statusFilter)
            && (!needle || [u.name, u.ps_number, u.email].some((v) => String(v || '').toLowerCase().includes(needle)))
        ));
    }, [users, userQuery, roleFilter, statusFilter]);
    const userSort = useSortable(filteredUsers, USER_SORT);
    const [loading, setLoading] = useState(true);
    const [showAddModal, setShowAddModal] = useState(false);
    const [showEditModal, setShowEditModal] = useState(false);
    const [showDeviceModal, setShowDeviceModal] = useState(false);
    const [selectedDeviceUser, setSelectedDeviceUser] = useState(null);
    const [editingUser, setEditingUser] = useState(null);
    const [formData, setFormData] = useState({
        ps_number: '',
        name: '',
        email: '',
        password: '',
        role: 'initiator',
        manager_id: '',
        account_limit: 1
    });
    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');
    const [managers, setManagers] = useState([]);
    const [activeTab, setActiveTab] = useState('users'); // 'users', 'audit', or 'teams'
    // Bulk manager assignment — pick one manager, tick a team, assign them all at once
    // instead of editing every user's Manager field individually.
    const [teamManagerId, setTeamManagerId] = useState('');
    const [teamSelected, setTeamSelected] = useState(() => new Set());
    const [teamShowUnassignedOnly, setTeamShowUnassignedOnly] = useState(true);
    const [teamBusy, setTeamBusy] = useState(false);
    const [auditLogs, setAuditLogs] = useState([]);
    const [auditLoading, setAuditLoading] = useState(false);
    const [auditQuery, setAuditQuery] = useState('');
    const [auditFilter, setAuditFilter] = useState('all');
    const [auditPage, setAuditPage] = useState(1);
    const filteredAudit = useMemo(() => {
        const needle = auditQuery.trim().toLowerCase();
        return auditLogs.filter((l) => (
            (auditFilter === 'all' || l.action === auditFilter)
            && (!needle || [l.user_name, l.user_ps_number, l.action, auditAction(l.action).label, l.device_id, l.performed_by_name, l.details]
                .some((v) => String(v || '').toLowerCase().includes(needle)))
        ));
    }, [auditLogs, auditQuery, auditFilter]);
    const auditSort = useSortable(filteredAudit, AUDIT_SORT);
    const [showAddPw, setShowAddPw] = useState(false);
    const [showEditPw, setShowEditPw] = useState(false);
    const [appSettingsLoading, setAppSettingsLoading] = useState(false);
    const [appSettings, setAppSettings] = useState({
        session_timeout_hours: 8,
        return_maker_checker_enabled: false,
        return_reminder_advance_days: 2,
        reminder_email_roles: ['admin', 'manager', 'coordinator', 'final_approver'],
        reminder_notification_roles: ['admin', 'manager', 'coordinator', 'final_approver'],
    });

    const EyeBtn = ({ show, onToggle }) => (
        <button
            type="button"
            onClick={onToggle}
            tabIndex={-1}
            title={show ? 'Hide password' : 'Show password'}
            style={{
                position: 'absolute',
                right: '0.75rem',
                top: '50%',
                transform: 'translateY(-50%)',
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                color: '#888',
                padding: '0',
                display: 'flex',
                alignItems: 'center'
            }}
        >
            {show ? (
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
                    <line x1="1" y1="1" x2="23" y2="23"/>
                </svg>
            ) : (
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
                    <circle cx="12" cy="12" r="3"/>
                </svg>
            )}
        </button>
    );

    const authHeaders = () => ({
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${getToken()}`,
        'X-Device-ID': getDeviceId(),
    });

    // Uniform, compact style for the row action buttons (consistent size = tidy table).
    const parseJsonSafe = async (response) => {
        try {
            return await response.json();
        } catch {
            return null;
        }
    };

    const [locations, setLocations] = useState([]);

    const fetchLocations = async () => {
        try {
            const res = await fetch('/api/locations', { headers: authHeaders() });
            if (res.ok) setLocations(await res.json());
        } catch (e) {
            console.warn('location load failed', e);
        }
    };

    const handleSetLocation = async (userId, locationId) => {
        try {
            const response = await fetch(`/api/users/${userId}/location`, {
                method: 'POST',
                headers: authHeaders(),
                body: JSON.stringify({ location_id: locationId || null }),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error);
            setSuccess(data.message);
            fetchUsers();
        } catch (error) {
            setError(error.message);
        }
    };

    useEffect(() => {
        fetchUsers();
        fetchManagers();
        fetchLocations();
        if (SHOW_APP_SECURITY_SETTINGS) {
            fetchAppSettings();
        }
    }, []);

    const fetchAppSettings = async () => {
        setAppSettingsLoading(true);
        try {
            const response = await fetch('/api/users/settings/app', { headers: authHeaders() });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Failed to load app settings');
            setAppSettings({
                session_timeout_hours: data.session_timeout_hours ?? 8,
                return_maker_checker_enabled: Boolean(data.return_maker_checker_enabled),
                return_reminder_advance_days: data.return_reminder_advance_days ?? 2,
                reminder_email_roles: Array.isArray(data.reminder_email_roles)
                    ? data.reminder_email_roles
                    : ['admin', 'manager', 'coordinator', 'final_approver'],
                reminder_notification_roles: Array.isArray(data.reminder_notification_roles)
                    ? data.reminder_notification_roles
                    : ['admin', 'manager', 'coordinator', 'final_approver'],
            });
        } catch (error) {
            console.error('Error loading app settings:', error);
        } finally {
            setAppSettingsLoading(false);
        }
    };

    const toggleReminderRole = (field, role) => {
        setAppSettings((prev) => {
            const roles = Array.isArray(prev[field]) ? prev[field] : [];
            const nextRoles = roles.includes(role)
                ? roles.filter((value) => value !== role)
                : [...roles, role];
            return { ...prev, [field]: nextRoles };
        });
    };

    const saveAppSettings = async () => {
        try {
            const response = await fetch('/api/users/settings/app', {
                method: 'PUT',
                headers: authHeaders(),
                body: JSON.stringify(appSettings),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Failed to save app settings');
            setSuccess('App settings updated successfully');
        } catch (error) {
            setError(error.message || 'Failed to save app settings');
        }
    };

    const fetchUsers = async () => {
        try {
            const response = await fetch('/api/users', {
                headers: authHeaders()
            });

            if (response.status === 401) {
                // Session invalidated
                globalThis.location.href = '/login';
                return;
            }

            const data = await parseJsonSafe(response);
            if (!response.ok) {
                throw new Error(data?.error || `Failed to load users (${response.status})`);
            }

            setUsers(Array.isArray(data) ? data : []);
        } catch (error) {
            console.error('Error fetching users:', error);
            setError('Failed to load users');
        } finally {
            setLoading(false);
        }
    };

    const fetchManagers = async () => {
        try {
            const response = await fetch('/api/users', {
                headers: authHeaders()
            });

            if (response.status === 401) {
                globalThis.location.href = '/login';
                return;
            }

            const data = await parseJsonSafe(response);
            if (!response.ok) {
                throw new Error(data?.error || `Failed to load managers (${response.status})`);
            }

            // 'admin' is a system permission, not an org-chart position — an admin
            // account should not show up as a candidate for "who is this person's
            // manager" just because they hold that role.
            const managerUsers = data.filter(u => u.role === 'manager');
            setManagers(managerUsers);
        } catch (error) {
            console.error('Error fetching managers:', error);
        }
    };

    const toggleTeamUser = (id) => {
        setTeamSelected(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    const teamSelectableUsers = users.filter(u =>
        String(u.id) !== String(teamManagerId) && (!teamShowUnassignedOnly || !u.manager_id)
    );

    const selectAllTeamVisible = () => {
        setTeamSelected(prev => {
            const allSelected = teamSelectableUsers.every(u => prev.has(u.id));
            return allSelected ? new Set() : new Set(teamSelectableUsers.map(u => u.id));
        });
    };

    const assignTeam = async () => {
        if (!teamManagerId || teamSelected.size === 0) return;
        setTeamBusy(true);
        setError('');
        setSuccess('');
        try {
            const response = await fetch('/api/users/bulk-assign-manager', {
                method: 'POST',
                headers: authHeaders(),
                body: JSON.stringify({ manager_id: Number(teamManagerId), user_ids: [...teamSelected] }),
            });
            const data = await parseJsonSafe(response);
            if (!response.ok) throw new Error(data?.error || 'Failed to assign manager');
            setSuccess(data.message);
            setTeamSelected(new Set());
            await Promise.all([fetchUsers(), fetchManagers()]);
        } catch (error) {
            setError(error.message);
        } finally {
            setTeamBusy(false);
        }
    };

    // Reassign or unassign a single already-assigned user, straight from the
    // "Current assignments" list — no need to bulk-select just to move one person.
    const [reassigningUserId, setReassigningUserId] = useState(null);
    const changeUserManager = async (userId, newManagerId) => {
        setReassigningUserId(userId);
        setError('');
        setSuccess('');
        try {
            const response = await fetch('/api/users/bulk-assign-manager', {
                method: 'POST',
                headers: authHeaders(),
                body: JSON.stringify({ manager_id: newManagerId ? Number(newManagerId) : null, user_ids: [userId] }),
            });
            const data = await parseJsonSafe(response);
            if (!response.ok) throw new Error(data?.error || 'Failed to update manager');
            setSuccess(data.message);
            await fetchUsers();
        } catch (error) {
            setError(error.message);
        } finally {
            setReassigningUserId(null);
        }
    };

    const fetchAuditLogs = async () => {
        setAuditLoading(true);
        try {
            const response = await fetch('/api/users/device-audit-log', {
                headers: authHeaders()
            });

            if (response.status === 401) {
                globalThis.location.href = '/login';
                return;
            }

            const data = await parseJsonSafe(response);
            if (!response.ok) {
                throw new Error(data?.error || `Failed to fetch audit log (${response.status})`);
            }

            setAuditLogs(Array.isArray(data) ? data : []);
        } catch (error) {
            console.error('Error fetching audit logs:', error);
        } finally {
            setAuditLoading(false);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setSuccess('');

        try {
            const response = await fetch('/api/users/add', {
                method: 'POST',
                headers: authHeaders(),
                body: JSON.stringify(formData)
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.details || data.error || 'Failed to create user');
            }

            setSuccess('User created successfully!');
            setFormData({
                ps_number: '',
                name: '',
                email: '',
                password: '',
                role: 'initiator',
                manager_id: '',
                account_limit: 1
            });
            setShowAddModal(false);
            fetchUsers();
        } catch (error) {
            setError(error.message);
        }
    };

    const handleEdit = (user) => {
        setEditingUser(user);
        setFormData({
            ps_number: user.ps_number || '',
            name: user.name,
            email: user.email || '',
            password: '',
            role: user.role,
            manager_id: '',
            account_limit: user.account_limit || 1,
            is_printer_coordinator: Number(user.is_printer_coordinator) === 1,
            is_rate_approver: Number(user.is_rate_approver) === 1,
            is_printer_operator: Number(user.is_printer_operator) === 1,
            is_logistics_manager: Number(user.is_logistics_manager) === 1,
            is_logistics_receiver: Number(user.is_logistics_receiver) === 1,
            logistics_roles: String(user.logistics_roles || '').split(',').map((r) => r.trim()).filter(Boolean),
            location_id: user.location_id ? String(user.location_id) : '',
        });
        setShowEditModal(true);
    };

    const handleUpdateUser = async () => {
        setError('');
        setSuccess('');

        try {
            const updateData = {
                name: formData.name,
                email: formData.email,
                role: formData.role,
                manager_id: formData.manager_id || null,
                account_limit: parseInt(formData.account_limit) || 1
            };

            if (formData.password && formData.password.trim()) {
                updateData.password = formData.password;
            }

            const response = await fetch(`/api/users/${editingUser.id}`, {
                method: 'PUT',
                headers: authHeaders(),
                body: JSON.stringify(updateData)
            });

            if (!response.ok) {
                const data = await response.json();
                throw new Error(data.error || 'Failed to update user');
            }

            // Apply printing-role flag changes (separate endpoints) only if changed.
            const coordChanged = Number(editingUser.is_printer_coordinator) === 1 !== !!formData.is_printer_coordinator;
            const opChanged = Number(editingUser.is_printer_operator) === 1 !== !!formData.is_printer_operator;
            if (coordChanged) {
                await fetch(`/api/users/${editingUser.id}/printer-coordinator`, {
                    method: 'POST', headers: authHeaders(),
                    body: JSON.stringify({ enabled: formData.is_printer_coordinator ? 1 : 0 }),
                });
            }
            const rateApproverChanged = Number(editingUser.is_rate_approver) === 1 !== !!formData.is_rate_approver;
            if (rateApproverChanged) {
                await fetch(`/api/users/${editingUser.id}/rate-approver`, {
                    method: 'POST', headers: authHeaders(),
                    body: JSON.stringify({ enabled: formData.is_rate_approver ? 1 : 0 }),
                });
            }
            if (opChanged) {
                await fetch(`/api/users/${editingUser.id}/printer-operator`, {
                    method: 'POST', headers: authHeaders(),
                    body: JSON.stringify({ enabled: formData.is_printer_operator ? 1 : 0 }),
                });
            }
            if (Number(editingUser.is_logistics_manager) === 1 !== !!formData.is_logistics_manager) {
                await fetch(`/api/users/${editingUser.id}/logistics-manager`, {
                    method: 'POST', headers: authHeaders(),
                    body: JSON.stringify({ enabled: formData.is_logistics_manager ? 1 : 0 }),
                });
            }
            // Apply location change if different.
            if (String(editingUser.location_id || '') !== String(formData.location_id || '')) {
                await fetch(`/api/users/${editingUser.id}/location`, {
                    method: 'POST', headers: authHeaders(),
                    body: JSON.stringify({ location_id: formData.location_id || null }),
                });
            }

            // Receiver comes AFTER the location change on purpose: the server refuses the
            // flag for someone with no location, and an admin may be setting both at once.
            let receiverError = '';
            if (Number(editingUser.is_logistics_receiver) === 1 !== !!formData.is_logistics_receiver) {
                const r = await fetch(`/api/users/${editingUser.id}/logistics-receiver`, {
                    method: 'POST', headers: authHeaders(),
                    body: JSON.stringify({ enabled: formData.is_logistics_receiver ? 1 : 0 }),
                });
                if (!r.ok) receiverError = (await r.json().catch(() => ({}))).error || 'Could not change the Logistics Receiver setting.';
            }

            // Approver / auditor / requester. Also after the location change (a requester needs one).
            const before = String(editingUser.logistics_roles || '').split(',').map((r) => r.trim()).filter(Boolean).sort().join(',');
            const after = [...(formData.logistics_roles || [])].sort().join(',');
            if (before !== after) {
                const r = await fetch(`/api/users/${editingUser.id}/logistics-roles`, {
                    method: 'POST', headers: authHeaders(),
                    body: JSON.stringify({ roles: formData.logistics_roles || [] }),
                });
                if (!r.ok) receiverError = receiverError || (await r.json().catch(() => ({}))).error || 'Could not change the logistics roles.';
            }

            setSuccess('User updated successfully!');
            if (receiverError) { setError(`Saved, but: ${receiverError}`); setSuccess(''); }
            setShowEditModal(false);
            setEditingUser(null);
            setFormData({
                ps_number: '',
                name: '',
                email: '',
                password: '',
                role: 'initiator',
                manager_id: '',
                account_limit: 1
            });
            fetchUsers();
        } catch (error) {
            setError(error.message);
        }
    };

    const handleDelete = async (user) => {
        const id = user.id;
        const answer = await dialog.ask({
            tone: 'danger',
            icon: 'trash',
            title: 'Delete user',
            message: 'This person will no longer be able to sign in.',
            summary: { title: user.name || 'Unnamed user', subtitle: user.email, meta: user.ps_number },
            bullets: ['Their device binding and sessions are cleared.', 'This cannot be undone.'],
            confirmLabel: 'Delete user',
        });
        const confirmed = !!answer;
        if (!confirmed) {
            return;
        }

        try {
            const response = await fetch(`/api/users/${id}`, {
                method: 'DELETE',
                headers: authHeaders()
            });

            if (!response.ok) {
                const data = await response.json();
                throw new Error(data.error || 'Failed to delete user');
            }

            setSuccess('User deleted successfully');
            fetchUsers();
        } catch (error) {
            setError(error.message);
        }
    };

    // ===== DEVICE MANAGEMENT FUNCTIONS =====

    const handleUnbindDevice = async (userId) => {
        const target = users.find((u) => u.id === userId) || {};
        const answer = await dialog.ask({
            tone: 'warning',
            icon: 'unplug',
            title: 'Unbind device',
            message: 'Release this person\'s device.',
            summary: { title: target.name || 'This user', subtitle: target.email, meta: target.ps_number },
            bullets: ['The device is released from their account.', 'They must sign in again from a device.'],
            confirmLabel: 'Unbind device',
        });
        if (!answer) return;
        try {
            const response = await fetch(`/api/users/${userId}/unbind-device`, {
                method: 'POST',
                headers: authHeaders()
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error);
            setSuccess(data.message);
            fetchUsers();
            if (selectedDeviceUser?.id === userId) {
                setShowDeviceModal(false);
                setSelectedDeviceUser(null);
            }
        } catch (error) {
            setError(error.message);
        }
    };

    const handleEndSession = async (userId) => {
        const target = users.find((u) => u.id === userId) || {};
        const answer = await dialog.ask({
            tone: 'warning',
            icon: 'logout',
            title: 'End session',
            message: 'Sign this person out now.',
            summary: { title: target.name || 'This user', subtitle: target.email, meta: target.ps_number },
            bullets: ['They are logged out immediately.', 'Anything unsaved in their browser may be lost.'],
            confirmLabel: 'End session',
        });
        if (!answer) return;
        try {
            const response = await fetch(`/api/users/${userId}/end-session`, {
                method: 'POST',
                headers: authHeaders()
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error);
            setSuccess(data.message);
            fetchUsers();
        } catch (error) {
            setError(error.message);
        }
    };

    const handleClearDeviceData = async (userId) => {
        const target = users.find((u) => u.id === userId) || {};
        const answer = await dialog.ask({
            tone: 'danger',
            icon: 'trash',
            title: 'Clear all device data',
            message: 'Wipe every device record for this person.',
            summary: { title: target.name || 'This user', subtitle: target.email, meta: target.ps_number },
            bullets: ['Their device binding is removed.', 'Their sessions are ended.', 'Their device audit history is erased. This cannot be undone.'],
            typeToConfirm: 'CLEAR',
            confirmLabel: 'Clear device data',
        });
        if (!answer) return;
        try {
            const response = await fetch(`/api/users/${userId}/clear-device-data`, {
                method: 'POST',
                headers: authHeaders()
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error);
            setSuccess(data.message);
            fetchUsers();
            if (selectedDeviceUser?.id === userId) {
                setShowDeviceModal(false);
                setSelectedDeviceUser(null);
            }
        } catch (error) {
            setError(error.message);
        }
    };

    const handleSetAccountLimit = async (user, limit) => {
        const userId = user.id;
        try {
            const response = await fetch(`/api/users/${userId}/account-limit`, {
                method: 'POST',
                headers: authHeaders(),
                body: JSON.stringify({ account_limit: limit })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error);
            dialog.toast(`${user.name || 'User'} can now use ${limit} device${limit === 1 ? '' : 's'}.`, { variant: 'success', title: 'Saved' });
            fetchUsers();
        } catch (error) {
            setError(error.message);
        }
    };

    const handleTogglePrinterOperator = async (user) => {
        try {
            const response = await fetch(`/api/users/${user.id}/printer-operator`, {
                method: 'POST',
                headers: authHeaders(),
                body: JSON.stringify({ enabled: Number(user.is_printer_operator) === 1 ? 0 : 1 })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error);
            setSuccess(data.message);
            fetchUsers();
        } catch (error) {
            setError(error.message);
        }
    };

    const handleTogglePrinterCoordinator = async (user) => {
        try {
            const response = await fetch(`/api/users/${user.id}/printer-coordinator`, {
                method: 'POST',
                headers: authHeaders(),
                body: JSON.stringify({ enabled: Number(user.is_printer_coordinator) === 1 ? 0 : 1 })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error);
            setSuccess(data.message);
            fetchUsers();
        } catch (error) {
            setError(error.message);
        }
    };

    const openDeviceModal = (user) => {
        setSelectedDeviceUser(user);
        setShowDeviceModal(true);
    };

    return (
        <div className="fade-in" style={{ padding: '2rem', maxWidth: '1400px', margin: '0 auto' }}>
            {/* Header */}
            <div style={{
                background: 'var(--surface)',
                color: 'white',
                padding: '1.75rem 2rem',
                borderRadius: '10px',
                marginBottom: '2rem',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                boxShadow: '0 2px 8px rgba(0, 102, 204, 0.15)'
            }}>
                <div>
                    <h1 style={{ margin: 0, fontSize: '1.75rem', color: 'var(--text-strong)' }}>User Management</h1>
                    <p style={{ margin: '0.5rem 0 0 0', opacity: 0.9, color: 'var(--text-strong)' }}>
                        Manage users, device bindings, and session security
                    </p>
                </div>
                <button type="button" className="btn btn-success dx-fx dx-fx-plus" onClick={() => setShowAddModal(true)}>
                    <IconPlus /> Add New User
                </button>
            </div>

            {/* Tab Navigation: one glass lozenge that glides between the tabs. */}
            <div style={{ marginBottom: '1.25rem' }}>
                <GlassTabs
                    label="User management sections"
                    value={activeTab}
                    onChange={(key) => { setActiveTab(key); if (key === 'audit') fetchAuditLogs(); }}
                    tabs={[
                        { key: 'users', label: 'Users & Devices' },
                        { key: 'audit', label: 'Device Audit Log' },
                        { key: 'teams', label: 'Teams' },
                    ]}
                />
            </div>

            {/* Messages */}
            {error && (
                <div style={{
                    padding: '1rem 1.25rem',
                    background: '#FEE2E2',
                    color: '#991B1B',
                    borderRadius: '6px',
                    marginBottom: '1rem',
                    fontSize: '0.95rem'
                }}>
                    {error}
                    <button onClick={() => setError('')} style={{ float: 'right', background: 'none', border: 'none', color: '#991B1B', cursor: 'pointer', fontWeight: 700 }}>x</button>
                </div>
            )}

            {success && (
                <div style={{
                    padding: '1rem 1.25rem',
                    background: '#D1FAE5',
                    color: '#065F46',
                    borderRadius: '6px',
                    marginBottom: '1rem',
                    fontSize: '0.95rem'
                }}>
                    {success}
                    <button onClick={() => setSuccess('')} style={{ float: 'right', background: 'none', border: 'none', color: '#065F46', cursor: 'pointer', fontWeight: 700 }}>x</button>
                </div>
            )}

            {SHOW_APP_SECURITY_SETTINGS && (
                <div style={{
                    background: 'var(--surface)',
                    border: '1px solid var(--border)',
                    borderRadius: '10px',
                    padding: '1rem',
                    marginBottom: '1.25rem'
                }}>
                    <h3 style={{ margin: '0 0 0.75rem 0', color: 'var(--text-strong)' }}>App Security & Return Workflow Settings</h3>
                    {appSettingsLoading ? (
                        <p style={{ margin: 0, color: 'var(--text-muted)' }}>Loading settings...</p>
                    ) : (
                        <div style={{ display: 'grid', gap: '0.9rem' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr auto', gap: '0.75rem', alignItems: 'end' }}>
                            <div className="input-group" style={{ marginBottom: 0 }}>
                                <label className="input-label">Session Timeout (hours)</label>
                                <input
                                    type="number"
                                    min="1"
                                    max="72"
                                    className="input-field"
                                    value={appSettings.session_timeout_hours}
                                    onChange={(e) => setAppSettings((prev) => ({ ...prev, session_timeout_hours: Number(e.target.value || 8) }))}
                                />
                            </div>

                            <div className="input-group" style={{ marginBottom: 0 }}>
                                <label className="input-label">Return Reminder (days before due)</label>
                                <input
                                    type="number"
                                    min="0"
                                    max="30"
                                    className="input-field"
                                    value={appSettings.return_reminder_advance_days}
                                    onChange={(e) => setAppSettings((prev) => ({ ...prev, return_reminder_advance_days: Number(e.target.value || 0) }))}
                                />
                            </div>

                            <div className="input-group" style={{ marginBottom: 0 }}>
                                <label className="input-label" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                    <input
                                        type="checkbox"
                                        checked={appSettings.return_maker_checker_enabled}
                                        onChange={(e) => setAppSettings((prev) => ({ ...prev, return_maker_checker_enabled: e.target.checked }))}
                                    />
                                    Enable Maker-Checker for Returns
                                </label>
                            </div>

                            <button className="btn btn-primary" onClick={saveAppSettings}>Save Settings</button>
                            </div>

                            <div style={{ borderTop: '1px solid var(--border)', paddingTop: '0.9rem' }}>
                                <h4 style={{ margin: '0 0 0.6rem 0', color: 'var(--text-strong)', fontSize: '0.95rem' }}>Notification Settings Panel</h4>
                                <p style={{ margin: '0 0 0.75rem 0', color: 'var(--text-muted)', fontSize: '0.86rem' }}>
                                    Enable or disable which roles receive reminder notifications and reminder emails.
                                </p>

                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.9rem' }}>
                                    <div style={{ border: '1px solid var(--border)', borderRadius: '8px', padding: '0.8rem' }}>
                                        <div style={{ fontWeight: 600, marginBottom: '0.5rem', color: 'var(--text-strong)' }}>In-app reminder notifications</div>
                                        <div style={{ display: 'grid', gap: '0.4rem' }}>
                                            {REMINDER_ROLE_OPTIONS.map((role) => (
                                                <label key={`notify-${role.value}`} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.88rem', color: 'var(--text-body)' }}>
                                                    <input
                                                        type="checkbox"
                                                        checked={appSettings.reminder_notification_roles.includes(role.value)}
                                                        onChange={() => toggleReminderRole('reminder_notification_roles', role.value)}
                                                    />
                                                    {role.label}
                                                </label>
                                            ))}
                                        </div>
                                    </div>

                                    <div style={{ border: '1px solid var(--border)', borderRadius: '8px', padding: '0.8rem' }}>
                                        <div style={{ fontWeight: 600, marginBottom: '0.5rem', color: 'var(--text-strong)' }}>Reminder emails by role</div>
                                        <div style={{ display: 'grid', gap: '0.4rem' }}>
                                            {REMINDER_ROLE_OPTIONS.map((role) => (
                                                <label key={`email-${role.value}`} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.88rem', color: 'var(--text-body)' }}>
                                                    <input
                                                        type="checkbox"
                                                        checked={appSettings.reminder_email_roles.includes(role.value)}
                                                        onChange={() => toggleReminderRole('reminder_email_roles', role.value)}
                                                    />
                                                    {role.label}
                                                </label>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* ===== USERS TAB ===== */}
            {activeTab === 'users' && (() => {
                const total = users.length;
                const activeNow = users.filter((u) => sessionOf(u) === 'active').length;
                const bound = users.filter((u) => deviceOf(u) === 'bound').length;
                const unbound = total - bound;
                const pages = Math.max(1, Math.ceil(userSort.rows.length / PAGE_SIZE));
                const current = Math.min(userPage, pages);
                const shown = userSort.rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
                const filtering = userQuery.trim() !== '' || roleFilter !== 'all' || statusFilter !== 'all';
                const roles = [...new Set(users.map((u) => u.role).filter(Boolean))].sort();
                const tiles = [
                    { key: 'all', label: 'Total users', value: total, hint: 'Show everyone', tone: 'blue' },
                    { key: 'active', label: 'Active sessions', value: activeNow, hint: 'Signed in now', tone: 'green' },
                    { key: 'bound', label: 'Bound devices', value: bound, hint: 'Tied to a device', tone: 'indigo' },
                    { key: 'unbound', label: 'Unbound devices', value: unbound, hint: 'No device yet', tone: 'amber' },
                ];
                const setFilter = (next) => { setStatusFilter(next); setUserPage(1); };
                return (
                    <>
                        <div className="um-stats">
                            {tiles.map((t, i) => (
                                <button
                                    key={t.key}
                                    type="button"
                                    className={`um-stat is-${t.tone}${statusFilter === t.key || (t.key === 'all' && statusFilter === 'all') ? ' is-on' : ''}`}
                                    style={{ '--i': i }}
                                    onClick={() => setFilter(t.key)}
                                    aria-pressed={statusFilter === t.key}
                                >
                                    <span className="um-stat-label">{t.label}</span>
                                    <CountUp className="um-stat-num" value={t.value} />
                                    <span className="um-stat-hint">{t.hint}</span>
                                </button>
                            ))}
                        </div>

                        <section className="glass-card vm-card um-card" aria-label="Users">
                            <div className="vm-toolbar">
                                <label className="vm-search">
                                    <Search size={16} aria-hidden="true" />
                                    <input
                                        type="text"
                                        value={userQuery}
                                        onChange={(e) => { setUserQuery(e.target.value); setUserPage(1); }}
                                        placeholder="Search by name, PS number or email"
                                        aria-label="Search users"
                                    />
                                </label>
                                <Select className="input-field um-filter" value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value); setUserPage(1); }}>
                                    <option value="all">All roles</option>
                                    {roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
                                </Select>
                                <Select className="input-field um-filter" value={statusFilter} onChange={(e) => setFilter(e.target.value)}>
                                    {STATUS_FILTERS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                                </Select>
                                <span className="vm-count">{filtering ? `${userSort.rows.length} of ${total} users` : `${total} users`}</span>
                            </div>

                            {loading ? (
                                <TableSkeleton rows={8} columns={5} />
                            ) : (
                                <div className="vm-table-wrap">
                                    <table className="table vm-table um-table">
                                        <thead>
                                            <tr>
                                                <SortTh k="name" sort={userSort.sort} onSort={userSort.requestSort}>User</SortTh>
                                                <SortTh k="ps" sort={userSort.sort} onSort={userSort.requestSort}>PS Number</SortTh>
                                                <SortTh k="role" sort={userSort.sort} onSort={userSort.requestSort}>Role</SortTh>
                                                <SortTh k="access" sort={userSort.sort} onSort={userSort.requestSort}>Device &amp; session</SortTh>
                                                <SortTh k="limit" sort={userSort.sort} onSort={userSort.requestSort}>Devices allowed</SortTh>
                                                <th className="vm-th-actions">Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody key={`${statusFilter}-${roleFilter}-${current}`}>
                                            {shown.length === 0 ? (
                                                <tr>
                                                    <td colSpan="6" style={{ padding: 0 }}>
                                                        <EmptyState icon={filtering ? 'search' : 'inbox'} title={filtering ? 'No users match these filters' : 'No users found'} compact />
                                                    </td>
                                                </tr>
                                            ) : shown.map((user, index) => {
                                                const device = deviceOf(user);
                                                const session = sessionOf(user);
                                                const menu = [
                                                    { key: 'device', label: 'Device details', icon: <MonitorSmartphone size={15} />, onClick: () => openDeviceModal(user) },
                                                    ...(user.registered_device_id
                                                        ? [{ key: 'unbind', label: 'Unbind device', icon: <Unplug size={15} />, tone: 'warn', onClick: () => handleUnbindDevice(user.id) }]
                                                        : []),
                                                    { key: 'delete', label: 'Delete user', icon: <Trash2 size={15} />, tone: 'danger', onClick: () => handleDelete(user) },
                                                ];
                                                return (
                                                    <tr key={user.id} className="dx-row" style={{ '--i': Math.min(index, 14) }}>
                                                        <td>
                                                            <div className="um-user">
                                                                <span className="um-avatar" aria-hidden="true">{(user.name || user.email || '?').trim().charAt(0).toUpperCase()}</span>
                                                                <span className="um-user-text">
                                                                    <span className="um-name"><Highlight text={user.name || '—'} query={userQuery} /></span>
                                                                    <span className="um-email"><Highlight text={user.email} query={userQuery} /></span>
                                                                </span>
                                                            </div>
                                                        </td>
                                                        <td className="um-ps dx-mono"><Highlight text={user.ps_number || '—'} query={userQuery} /></td>
                                                        <td><span className={`um-role${user.role === 'admin' ? ' is-admin' : ''}`}>{roleLabel(user.role)}</span></td>
                                                        <td>
                                                            <button type="button" className="um-access" onClick={() => openDeviceModal(user)} title="Click for device details">
                                                                <span className={`um-dot is-${session}`} aria-hidden="true" />
                                                                <span className={`um-device is-${device}`}>{device === 'bound' ? 'Bound' : 'Unbound'}</span>
                                                                <span className="um-sep" aria-hidden="true">·</span>
                                                                <span className={`um-session is-${session}`}>{SESSION_LABEL[session]}</span>
                                                            </button>
                                                        </td>
                                                        <td>
                                                            <Select
                                                                className="um-limit"
                                                                value={user.account_limit || 1}
                                                                onChange={(e) => handleSetAccountLimit(user, parseInt(e.target.value, 10))}
                                                                title="How many devices this person may sign in from"
                                                            >
                                                                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
                                                            </Select>
                                                        </td>
                                                        <td className="vm-actions">
                                                            <div className="vm-actions-row">
                                                                <button type="button" className="vh-icon vh-icon--edit" onClick={() => handleEdit(user)} title="Edit user, role & printing access" aria-label={`Edit ${user.name}`}>
                                                                    <Pencil size={16} aria-hidden="true" />
                                                                </button>
                                                                <RowMenu label={`More actions for ${user.name}`} items={menu} />
                                                            </div>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            )}

                            {!loading && userSort.rows.length > PAGE_SIZE && (
                                <nav className="vm-pager" aria-label="User pages">
                                    <span className="vm-pager-info">{(current - 1) * PAGE_SIZE + 1}–{Math.min(current * PAGE_SIZE, userSort.rows.length)} of {userSort.rows.length}</span>
                                    <button type="button" className="vm-pager-btn" onClick={() => setUserPage(current - 1)} disabled={current <= 1} aria-label="Previous page"><ChevronLeft size={16} aria-hidden="true" /></button>
                                    <span className="vm-pager-page">Page {current} of {pages}</span>
                                    <button type="button" className="vm-pager-btn" onClick={() => setUserPage(current + 1)} disabled={current >= pages} aria-label="Next page"><ChevronRight size={16} aria-hidden="true" /></button>
                                </nav>
                            )}
                        </section>
                    </>
                );
            })()}

            {/* ===== AUDIT LOG TAB ===== */}
            {activeTab === 'audit' && (() => {
                const pages = Math.max(1, Math.ceil(auditSort.rows.length / PAGE_SIZE));
                const current = Math.min(auditPage, pages);
                const shown = auditSort.rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
                const codes = [...new Set(auditLogs.map((l) => l.action).filter(Boolean))].sort();
                const filtering = auditQuery.trim() !== '' || auditFilter !== 'all';
                return (
                    <section className="glass-card vm-card um-card" aria-label="Device audit log">
                        <PanelHead icon={ShieldCheck} title="Device binding audit log" sub="Every bind, unbind, refused sign-in and limit change">
                            <button type="button" className="btn btn-sm btn-outline dx-fx dx-fx-reset" onClick={(e) => { playFx(e.currentTarget); fetchAuditLogs(); }}>
                                <IconReset /> Refresh
                            </button>
                        </PanelHead>

                        <div className="vm-toolbar">
                            <label className="vm-search">
                                <Search size={16} aria-hidden="true" />
                                <input
                                    type="text"
                                    value={auditQuery}
                                    onChange={(e) => { setAuditQuery(e.target.value); setAuditPage(1); }}
                                    placeholder="Search user, device, action or details"
                                    aria-label="Search the audit log"
                                />
                            </label>
                            <Select className="input-field um-filter" value={auditFilter} onChange={(e) => { setAuditFilter(e.target.value); setAuditPage(1); }}>
                                <option value="all">All actions</option>
                                {codes.map((c) => <option key={c} value={c}>{auditAction(c).label}</option>)}
                            </Select>
                            <span className="vm-count">{filtering ? `${auditSort.rows.length} of ${auditLogs.length} entries` : `${auditLogs.length} entries`}</span>
                        </div>

                        {auditLoading ? (
                            <TableSkeleton rows={8} columns={5} />
                        ) : (
                            <div className="vm-table-wrap">
                                <table className="table vm-table um-table">
                                    <thead>
                                        <tr>
                                            <SortTh k="date" sort={auditSort.sort} onSort={auditSort.requestSort}>When</SortTh>
                                            <SortTh k="user" sort={auditSort.sort} onSort={auditSort.requestSort}>User</SortTh>
                                            <SortTh k="action" sort={auditSort.sort} onSort={auditSort.requestSort}>Action</SortTh>
                                            <th>Device</th>
                                            <SortTh k="by" sort={auditSort.sort} onSort={auditSort.requestSort}>By</SortTh>
                                            <th>Details</th>
                                        </tr>
                                    </thead>
                                    <tbody key={`${auditFilter}-${current}`}>
                                        {shown.length === 0 ? (
                                            <tr><td colSpan="6" style={{ padding: 0 }}><EmptyState icon={filtering ? 'search' : 'inbox'} title={filtering ? 'No entries match' : 'No audit logs found'} compact /></td></tr>
                                        ) : shown.map((log, index) => {
                                            const act = auditAction(log.action);
                                            return (
                                                <tr key={log.id} className="dx-row" style={{ '--i': Math.min(index, 14) }}>
                                                    <td className="au-when">
                                                        <div className="au-ago">{ago(log.created_at) || formatDateTime(log.created_at)}</div>
                                                        <div className="au-date">{formatDateTime(log.created_at)}</div>
                                                    </td>
                                                    <td>
                                                        <div className="um-name"><Highlight text={log.user_name || '—'} query={auditQuery} /></div>
                                                        {log.user_ps_number && <div className="um-email dx-mono"><Highlight text={String(log.user_ps_number)} query={auditQuery} /></div>}
                                                    </td>
                                                    <td><span className={`au-chip is-${act.tone}`} title={log.action}>{act.label}</span></td>
                                                    <td className="au-device dx-mono" title={log.device_id || undefined}>{log.device_id ? `${log.device_id.substring(0, 10)}…` : '—'}</td>
                                                    <td className="au-by">{log.performed_by_name || 'System'}</td>
                                                    <td><div className="au-details" title={log.details || undefined}>{log.details || '—'}</div></td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}

                        {!auditLoading && auditSort.rows.length > PAGE_SIZE && (
                            <nav className="vm-pager" aria-label="Audit log pages">
                                <span className="vm-pager-info">{(current - 1) * PAGE_SIZE + 1}–{Math.min(current * PAGE_SIZE, auditSort.rows.length)} of {auditSort.rows.length}</span>
                                <button type="button" className="vm-pager-btn" onClick={() => setAuditPage(current - 1)} disabled={current <= 1} aria-label="Previous page"><ChevronLeft size={16} aria-hidden="true" /></button>
                                <span className="vm-pager-page">Page {current} of {pages}</span>
                                <button type="button" className="vm-pager-btn" onClick={() => setAuditPage(current + 1)} disabled={current >= pages} aria-label="Next page"><ChevronRight size={16} aria-hidden="true" /></button>
                            </nav>
                        )}
                    </section>
                );
            })()}

            {activeTab === 'teams' && (() => {
                const manager = managers.find((m) => String(m.id) === String(teamManagerId));
                const allTicked = teamSelectableUsers.length > 0 && teamSelectableUsers.every((u) => teamSelected.has(u.id));
                return (
                    <section className="glass-card vm-card um-card tm-card" aria-label="Assign a team to a manager">
                        <PanelHead icon={Users} title="Assign a team to a manager" sub="Pick a manager, tick everyone who reports to them, and assign the whole team in one go." />

                        <div className="tm-controls">
                            <div className="input-group" style={{ marginBottom: 0 }}>
                                <label className="input-label">Manager</label>
                                <Select
                                    className="input-field tm-manager"
                                    value={teamManagerId}
                                    onChange={(e) => { setTeamManagerId(e.target.value); setTeamSelected(new Set()); }}
                                >
                                    <option value="">Select a manager…</option>
                                    {managers.map(m => (
                                        <option key={m.id} value={m.id}>{m.name} ({m.ps_number})</option>
                                    ))}
                                </Select>
                            </div>

                            <label className="tm-switch">
                                <input type="checkbox" checked={teamShowUnassignedOnly} onChange={(e) => setTeamShowUnassignedOnly(e.target.checked)} />
                                <span>Only people with no manager yet</span>
                            </label>
                        </div>

                        {!teamManagerId ? (
                            <p className="tm-hint">Pick a manager above to see who can be assigned.</p>
                        ) : teamSelectableUsers.length === 0 ? (
                            <p className="tm-hint">
                                {teamShowUnassignedOnly
                                    ? 'Everyone already has a manager assigned. Turn off “only people with no manager yet” to reassign someone.'
                                    : 'No other users to assign.'}
                            </p>
                        ) : (
                            <>
                                <div className="tm-pick-head">
                                    <label className="tm-check">
                                        <input type="checkbox" checked={allTicked} onChange={selectAllTeamVisible} />
                                        <span>{allTicked ? 'Clear selection' : 'Select all'} · {teamSelectableUsers.length} {teamSelectableUsers.length === 1 ? 'person' : 'people'}</span>
                                    </label>
                                </div>
                                <ul className="tm-picks">
                                    {teamSelectableUsers.map((u, i) => (
                                        <li key={u.id} style={{ '--i': Math.min(i, 12) }}>
                                            <label className={`tm-pick${teamSelected.has(u.id) ? ' is-on' : ''}`}>
                                                <input type="checkbox" checked={teamSelected.has(u.id)} onChange={() => toggleTeamUser(u.id)} />
                                                <span className="um-avatar" aria-hidden="true">{(u.name || '?').trim().charAt(0).toUpperCase()}</span>
                                                <span className="um-user-text">
                                                    <span className="um-name">{u.name}</span>
                                                    <span className="um-email dx-mono">{u.ps_number}</span>
                                                </span>
                                                <span className="um-role">{roleLabel(u.role)}</span>
                                                <span className="tm-current">{u.manager_name ? `Reports to ${u.manager_name}` : 'No manager yet'}</span>
                                            </label>
                                        </li>
                                    ))}
                                </ul>
                            </>
                        )}

                        <div className={`tm-bar${teamSelected.size > 0 ? ' is-on' : ''}`}>
                            <span className="tm-bar-text">
                                {teamSelected.size > 0
                                    ? <><b>{teamSelected.size}</b> selected{manager ? <> · will report to <b>{manager.name}</b></> : null}</>
                                    : 'Nothing selected yet'}
                            </span>
                            <button type="button" className="btn btn-primary" onClick={assignTeam} disabled={!teamManagerId || teamSelected.size === 0 || teamBusy}>
                                {teamBusy ? 'Assigning…' : `Assign ${teamSelected.size || ''} to this manager`.replace('  ', ' ').trim()}
                            </button>
                        </div>
                    </section>
                );
            })()}

            {activeTab === 'teams' && (() => {
                // Everyone who currently has a manager, grouped by that manager so it
                // reads as an org chart rather than a flat list — and each row's Manager
                // field is itself the edit control: change it to transfer them, clear it
                // to unassign. No separate "edit" step needed.
                const assignedByManager = users
                    .filter(u => u.manager_id)
                    .reduce((acc, u) => {
                        const key = u.manager_name || 'Unknown manager';
                        (acc[key] = acc[key] || []).push(u);
                        return acc;
                    }, {});
                const managerGroups = Object.entries(assignedByManager);

                return (
                    <section className="glass-card vm-card um-card tm-card" style={{ marginTop: '1.25rem' }} aria-label="Current team assignments">
                        <PanelHead icon={Users} title="Current teams" sub="Who reports to whom today. Change a person's manager to transfer them, or choose Unassign — it takes effect immediately." />
                        {managerGroups.length === 0 ? (
                            <EmptyState icon="inbox" title="No one has a manager assigned yet" compact />
                        ) : (
                            <div className="tm-groups">
                                {managerGroups.map(([managerLabel, rows]) => (
                                    <div key={managerLabel} className="tm-group">
                                        <div className="tm-group-head">
                                            <span className="um-avatar" aria-hidden="true">{managerLabel.trim().charAt(0).toUpperCase()}</span>
                                            <span className="tm-group-name">{managerLabel}</span>
                                            <span className="tm-group-count">{rows.length} {rows.length === 1 ? 'person' : 'people'}</span>
                                        </div>
                                        <ul className="tm-members">
                                            {rows.map(u => (
                                                <li key={u.id} className="tm-member">
                                                    <span className="um-avatar" aria-hidden="true">{(u.name || '?').trim().charAt(0).toUpperCase()}</span>
                                                    <span className="um-user-text">
                                                        <span className="um-name">{u.name}</span>
                                                        <span className="um-email dx-mono">{u.ps_number}</span>
                                                    </span>
                                                    <span className="um-role">{roleLabel(u.role)}</span>
                                                    <Select
                                                        className="input-field tm-member-select"
                                                        value={u.manager_id || ''}
                                                        disabled={reassigningUserId === u.id}
                                                        onChange={(e) => changeUserManager(u.id, e.target.value)}
                                                    >
                                                        <option value="">— Unassign —</option>
                                                        {managers.filter(m => m.id !== u.id).map(m => (
                                                            <option key={m.id} value={m.id}>{m.name} ({m.ps_number})</option>
                                                        ))}
                                                    </Select>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>
                );
            })()}

            {/* ===== DEVICE DETAILS MODAL ===== */}
            {showDeviceModal && selectedDeviceUser && (
                <div className="app-modal-backdrop">
                    <div className="app-modal app-modal-md" style={{ maxWidth: '600px', maxHeight: '85vh' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                            <h2 style={{ margin: 0 }}>Device Info — {selectedDeviceUser.name}</h2>
                            <button onClick={() => { setShowDeviceModal(false); setSelectedDeviceUser(null); }}
                                style={{ background: 'none', border: 'none', fontSize: '1.5rem', cursor: 'pointer', color: 'var(--text-muted)' }}>x</button>
                        </div>

                        {/* Device Binding Info */}
                        <div style={{ background: 'var(--surface-2)', borderRadius: '8px', padding: '1.25rem', marginBottom: '1rem' }}>
                            <h4 style={{ margin: '0 0 0.75rem 0', color: 'var(--text-body)', fontSize: '1rem' }}>Device Binding</h4>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', fontSize: '0.9rem' }}>
                                <div><strong>Status:</strong></div>
                                <div>
                                    <span style={{
                                        padding: '2px 8px', borderRadius: '4px', fontWeight: 600,
                                        background: selectedDeviceUser.registered_device_id ? '#D1FAE5' : '#FEF3C7',
                                        color: selectedDeviceUser.registered_device_id ? '#065F46' : '#92400E'
                                    }}>
                                        {selectedDeviceUser.registered_device_id ? 'Bound' : 'Unbound'}
                                    </span>
                                </div>

                                <div><strong>Device ID:</strong></div>
                                <div style={{ fontFamily: 'monospace', fontSize: '0.85rem', wordBreak: 'break-all' }}>
                                    {selectedDeviceUser.registered_device_id || 'None'}
                                </div>

                                <div><strong>Bound At:</strong></div>
                                <div>{formatDateTime(selectedDeviceUser.device_bound_at)}</div>

                                <div><strong>Browser (UA):</strong></div>
                                <div style={{ fontSize: '0.8rem', wordBreak: 'break-all' }}>{selectedDeviceUser.device_user_agent || '-'}</div>

                                <div><strong>Bound IP:</strong></div>
                                <div>{selectedDeviceUser.device_bound_ip || '-'}</div>

                                <div><strong>Account Limit:</strong></div>
                                <div style={{ fontWeight: 700 }}>{selectedDeviceUser.account_limit || 1} account(s) per device</div>

                                {selectedDeviceUser.device_unbound_at && (
                                    <>
                                        <div><strong>Last Unbound:</strong></div>
                                        <div>{formatDateTime(selectedDeviceUser.device_unbound_at)}</div>
                                    </>
                                )}
                            </div>
                        </div>

                        {/* Active Session Info */}
                        <div style={{ background: 'var(--surface-2)', borderRadius: '8px', padding: '1.25rem', marginBottom: '1.5rem' }}>
                            <h4 style={{ margin: '0 0 0.75rem 0', color: 'var(--text-body)', fontSize: '1rem' }}>Active Session</h4>
                            {selectedDeviceUser.active_session ? (
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', fontSize: '0.9rem' }}>
                                    <div><strong>Session Started:</strong></div>
                                    <div>{formatDateTime(selectedDeviceUser.active_session.created_at)}</div>

                                    <div><strong>Last Active:</strong></div>
                                    <div>{formatDateTime(selectedDeviceUser.active_session.last_seen)}</div>

                                    <div><strong>Expires At:</strong></div>
                                    <div>{formatDateTime(selectedDeviceUser.active_session.expires_at)}</div>

                                    <div><strong>Session IP:</strong></div>
                                    <div>{selectedDeviceUser.active_session.ip_address || '-'}</div>
                                </div>
                            ) : (
                                <p style={{ color: 'var(--text-muted)', margin: 0 }}>No active session</p>
                            )}
                        </div>

                        {/* Actions */}
                        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                            {selectedDeviceUser.registered_device_id && (
                                <button type="button" className="btn btn-warning" onClick={() => handleUnbindDevice(selectedDeviceUser.id)}>Unbind Device</button>
                            )}
                            {selectedDeviceUser.active_session && (
                                <button type="button" className="btn btn-secondary" onClick={() => handleEndSession(selectedDeviceUser.id)}>End Session</button>
                            )}
                            <button type="button" className="btn btn-danger" onClick={() => handleClearDeviceData(selectedDeviceUser.id)}>Clear All Device Data</button>
                        </div>
                    </div>
                </div>
            )}

            {/* Add User Modal */}
            {showAddModal && (
                <div className="app-modal-backdrop">
                    <div className="app-modal app-modal-sm" style={{ maxWidth: '500px' }}>
                        <h2 className="app-modal-title">Add New User</h2>

                        <form onSubmit={handleSubmit}>
                            <div className="input-group">
                                <label className="input-label">PS Number *</label>
                                <input
                                    type="text"
                                    className="input-field"
                                    value={formData.ps_number}
                                    onChange={(e) => setFormData({ ...formData, ps_number: e.target.value })}
                                    placeholder="e.g., PS2037582"
                                    required
                                />
                            </div>

                            <div className="input-group">
                                <label className="input-label">Name *</label>
                                <input
                                    type="text"
                                    className="input-field"
                                    value={formData.name}
                                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                    placeholder="Full Name"
                                    required
                                />
                            </div>

                            <div className="input-group">
                                <label className="input-label">Email *</label>
                                <div style={{ display: 'flex', alignItems: 'stretch' }}>
                                    <input
                                        type="text"
                                        className="input-field"
                                        value={formData.email.replace('@larsentoubro.com', '')}
                                        onChange={(e) => {
                                            const username = e.target.value.replace(/@.*/, '').toLowerCase();
                                            setFormData({ ...formData, email: username ? `${username}@larsentoubro.com` : '' });
                                        }}
                                        placeholder="gautam.boricha"
                                        required
                                        style={{ borderRadius: '6px 0 0 6px', flex: 1 }}
                                    />
                                    <span style={{
                                        padding: '0 12px',
                                        background: 'var(--border)',
                                        border: '1px solid var(--border)',
                                        borderLeft: 'none',
                                        borderRadius: '0 6px 6px 0',
                                        color: 'var(--text-body)',
                                        fontWeight: 500,
                                        fontSize: '0.88rem',
                                        display: 'flex',
                                        alignItems: 'center',
                                        whiteSpace: 'nowrap'
                                    }}>
                                        @larsentoubro.com
                                    </span>
                                </div>
                            </div>

                            <div className="input-group">
                                <label className="input-label">Temporary Password *</label>
                                <div style={{ position: 'relative' }}>
                                    <input
                                        type={showAddPw ? 'text' : 'password'}
                                        className="input-field"
                                        value={formData.password}
                                        onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                                        placeholder="User will be asked to change this"
                                        required
                                        minLength={6}
                                        style={{ paddingRight: '2.5rem', boxSizing: 'border-box', width: '100%' }}
                                    />
                                    <EyeBtn show={showAddPw} onToggle={() => setShowAddPw(!showAddPw)} />
                                </div>
                                <small style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                                    User must change this password on first login
                                </small>
                            </div>

                            <div className="input-group">
                                <label className="input-label">Role *</label>
                                <Select
                                    className="input-field"
                                    value={formData.role}
                                    onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                                    required
                                >
                                    <option value="initiator">Initiator / User</option>
                                    <option value="coordinator">Coordinator</option>
                                    <option value="manager">Manager</option>
                                    <option value="final_approver">Final Approver</option>
                                    {/* A buyer sees only the POs they are named on, and the
                                        claims booked against them. No approval rights. */}
                                    <option value="buyer">Buyer</option>
                                    <option value="admin">Admin</option>
                                </Select>
                            </div>

                            <div className="input-group">
                                <label className="input-label">Account Limit per Device</label>
                                <Select
                                    className="input-field"
                                    value={formData.account_limit}
                                    onChange={(e) => setFormData({ ...formData, account_limit: parseInt(e.target.value) })}
                                >
                                    <option value={1}>1 (Strict — default)</option>
                                    <option value={2}>2</option>
                                    <option value={3}>3</option>
                                    <option value={4}>4</option>
                                    <option value={5}>5</option>
                                </Select>
                                <small style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                                    How many accounts can share one browser/device. Default is 1 (strict one-to-one).
                                </small>
                            </div>

                            <div className="app-modal-actions">
                                <button
                                    type="submit"
                                    className="btn btn-primary"
                                    style={{ flex: 1, fontSize: '0.95rem' }}
                                >
                                    Create User
                                </button>
                                <button
                                    type="button"
                                    className="btn"
                                    onClick={() => {
                                        setShowAddModal(false);
                                        setFormData({
                                            ps_number: '',
                                            name: '',
                                            email: '',
                                            password: '',
                                            role: 'initiator',
                                            account_limit: 1
                                        });
                                    }}
                                    style={{
                                        flex: 1,
                                        background: 'var(--border)',
                                        color: 'var(--text-body)'
                                    }}
                                >
                                    Cancel
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Edit User Modal */}
            {showEditModal && (
                <div className="app-modal-backdrop">
                    <div className="app-modal app-modal-sm" style={{ maxWidth: '500px' }}>
                        <h2 className="app-modal-title">Edit User - {editingUser?.name}</h2>

                        <div className="input-group">
                            <label className="input-label">PS Number (Read-only)</label>
                            <input
                                type="text"
                                className="input-field"
                                value={formData.ps_number}
                                disabled
                                style={{ background: 'var(--surface-3)', cursor: 'not-allowed' }}
                            />
                        </div>

                        <div className="input-group">
                            <label className="input-label">Name *</label>
                            <input
                                type="text"
                                className="input-field"
                                value={formData.name}
                                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                required
                            />
                        </div>

                        <div className="input-group">
                            <label className="input-label">Email *</label>
                            <div style={{ display: 'flex', alignItems: 'stretch' }}>
                                <input
                                    type="text"
                                    className="input-field"
                                    value={formData.email.replace('@larsentoubro.com', '')}
                                    onChange={(e) => {
                                        const username = e.target.value.replace(/@.*/, '').toLowerCase();
                                        setFormData({ ...formData, email: username ? `${username}@larsentoubro.com` : '' });
                                    }}
                                    placeholder="gautam.boricha"
                                    required
                                    style={{ borderRadius: '6px 0 0 6px', flex: 1 }}
                                />
                                <span style={{
                                    padding: '0 12px',
                                    background: 'var(--border)',
                                    border: '1px solid var(--border)',
                                    borderLeft: 'none',
                                    borderRadius: '0 6px 6px 0',
                                    color: 'var(--text-body)',
                                    fontWeight: 500,
                                    fontSize: '0.88rem',
                                    display: 'flex',
                                    alignItems: 'center',
                                    whiteSpace: 'nowrap'
                                }}>
                                    @larsentoubro.com
                                </span>
                            </div>
                        </div>

                        <div className="input-group">
                            <label className="input-label">New Password (leave blank to keep current)</label>
                            <div style={{ position: 'relative' }}>
                                <input
                                    type={showEditPw ? 'text' : 'password'}
                                    className="input-field"
                                    value={formData.password}
                                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                                    placeholder="Enter new password or leave blank"
                                    style={{ paddingRight: '2.5rem', boxSizing: 'border-box', width: '100%' }}
                                />
                                <EyeBtn show={showEditPw} onToggle={() => setShowEditPw(!showEditPw)} />
                            </div>
                        </div>

                        <div className="input-group">
                            <label className="input-label">Role *</label>
                            <Select
                                className="input-field"
                                value={formData.role}
                                onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                                required
                            >
                                <option value="initiator">Initiator / User</option>
                                <option value="coordinator">Coordinator</option>
                                <option value="manager">Manager</option>
                                <option value="final_approver">Final Approver</option>
                                    {/* A buyer sees only the POs they are named on, and the
                                        claims booked against them. No approval rights. */}
                                    <option value="buyer">Buyer</option>
                                <option value="admin">Admin</option>
                            </Select>
                        </div>

                        <div className="input-group">
                            <label className="input-label">Location / Site</label>
                            <Select
                                className="input-field"
                                value={formData.location_id || ''}
                                onChange={(e) => setFormData({ ...formData, location_id: e.target.value })}
                            >
                                <option value="">— none —</option>
                                {locations.map((l) => (
                                    <option key={l.id} value={l.id}>{l.name}</option>
                                ))}
                            </Select>
                            <small style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                                Used to route print jobs to the right site.
                            </small>
                        </div>

                        <div className="input-group">
                            <label className="input-label">Account Limit per Device</label>
                            <Select
                                className="input-field"
                                value={formData.account_limit}
                                onChange={(e) => setFormData({ ...formData, account_limit: parseInt(e.target.value) })}
                            >
                                <option value={1}>1 (Strict — default)</option>
                                <option value={2}>2</option>
                                <option value={3}>3</option>
                                <option value={4}>4</option>
                                <option value={5}>5</option>
                            </Select>
                            <small style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                                How many accounts can share one browser/device.
                            </small>
                        </div>

                        <div className="input-group">
                            <label className="input-label">Printing Module Access</label>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', border: '1px solid var(--border)', borderRadius: '8px', padding: '0.75rem 0.9rem', background: 'var(--surface-2)' }}>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer', fontSize: '0.9rem', color: 'var(--text-body)' }}>
                                    <input
                                        type="checkbox"
                                        checked={!!formData.is_printer_coordinator}
                                        onChange={(e) => setFormData({ ...formData, is_printer_coordinator: e.target.checked })}
                                    />
                                    <span><strong>Printing Coordinator</strong> — verifies, queues and assigns jobs at their location</span>
                                </label>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer', fontSize: '0.9rem', color: 'var(--text-body)' }}>
                                    <input
                                        type="checkbox"
                                        checked={!!formData.is_printer_operator}
                                        onChange={(e) => setFormData({ ...formData, is_printer_operator: e.target.checked })}
                                    />
                                    <span><strong>Printer Operator</strong> — prints and finishes assigned jobs</span>
                                </label>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer', fontSize: '0.9rem', color: 'var(--text-body)' }}>
                                    <input
                                        type="checkbox"
                                        checked={!!formData.is_rate_approver}
                                        onChange={(e) => setFormData({ ...formData, is_rate_approver: e.target.checked })}
                                    />
                                    <span><strong>Rate Approver</strong> — puts rate cards in force; cannot approve a card they prepared</span>
                                </label>
                                {formData.is_rate_approver && formData.is_printer_coordinator && (
                                    <small style={{ color: 'var(--stat-amber)', fontSize: '0.82rem' }}>
                                        This person can also import and edit rate cards. They still cannot approve a
                                        card they touched, but keeping the two duties on separate people is stronger.
                                    </small>
                                )}
                            </div>
                            <small style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                                Independent of the JCC role above.
                            </small>
                        </div>

                        <div className="input-group">
                            <label className="input-label">Logistics Module Access</label>
                            <div style={{ border: '1px solid var(--border)', borderRadius: '8px', padding: '0.75rem 0.9rem', background: 'var(--surface-2)' }}>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer', fontSize: '0.9rem', color: 'var(--text-body)' }}>
                                    <input
                                        type="checkbox"
                                        checked={!!formData.is_logistics_manager}
                                        onChange={(e) => setFormData({ ...formData, is_logistics_manager: e.target.checked })}
                                    />
                                    <span><strong>Logistics Manager</strong> — manages stock, dispatches and receipts</span>
                                </label>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer', fontSize: '0.9rem', color: 'var(--text-body)', marginTop: '0.5rem' }}>
                                    <input
                                        type="checkbox"
                                        checked={!!formData.is_logistics_receiver}
                                        onChange={(e) => setFormData({ ...formData, is_logistics_receiver: e.target.checked })}
                                    />
                                    <span><strong>Logistics Receiver</strong> — confirms deliveries and sends returns for <em>their own location only</em> (set the location above)</span>
                                </label>
                                {[
                                    ['approver', 'Approver', 'approves material requests and returns (never their own)'],
                                    ['requester', 'Requester', 'raises and tracks material requests for their own location (set the location above)'],
                                    ['auditor', 'Auditor', 'read-only view of stock, ledger, reports and the audit trail'],
                                ].map(([key, label, text]) => (
                                    <label key={key} style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer', fontSize: '0.9rem', color: 'var(--text-body)', marginTop: '0.5rem' }}>
                                        <input
                                            type="checkbox"
                                            checked={(formData.logistics_roles || []).includes(key)}
                                            onChange={(e) => setFormData({
                                                ...formData,
                                                logistics_roles: e.target.checked
                                                    ? [...new Set([...(formData.logistics_roles || []), key])]
                                                    : (formData.logistics_roles || []).filter((r) => r !== key),
                                            })}
                                        />
                                        <span><strong>{label}</strong> — {text}</span>
                                    </label>
                                ))}
                            </div>
                        </div>

                        <div className="app-modal-actions">
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={handleUpdateUser}
                                style={{ flex: 1, fontSize: '0.95rem' }}
                            >
                                Update User
                            </button>
                            <button
                                type="button"
                                className="btn"
                                onClick={() => {
                                    setShowEditModal(false);
                                    setEditingUser(null);
                                    setFormData({
                                        ps_number: '',
                                        name: '',
                                        email: '',
                                        password: '',
                                        role: 'initiator',
                                        manager_id: '',
                                        account_limit: 1
                                    });
                                }}
                                style={{
                                    flex: 1,
                                    background: 'var(--border)',
                                    color: 'var(--text-body)'
                                }}
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default UserManagementPage;



