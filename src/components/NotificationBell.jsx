import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Bell, ClipboardCheck, X } from 'lucide-react';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import { formatDateTime } from '../utils/datetime';
import { approvalRequests } from '../utils/approvalNotice';

const NOTE_COLOURS = {
    success: '#10B981',
    error: '#EF4444',
    warning: '#F59E0B',
    info: '#3B82F6',
};
const colourOf = (type) => NOTE_COLOURS[type] || NOTE_COLOURS.info;

const APPROVER_ROLES = ['manager', 'admin', 'final_approver'];   // who can open /coordinator
const PEEK_MS = 7000;

// Glass bell with a red count badge and a dropdown.
//
// When a notification ARRIVES (one newer than anything seen so far) the bell swings and the count
// pops. For an approval request it swings harder, rings ripple off it, and a small card peeks out
// underneath with what is waiting and a way straight to it. Nothing animates for what was already
// there when the page loaded, and an arrival while the tab is in the background is played when the
// person comes back to it.
const NotificationBell = () => {
    const [notifications, setNotifications] = useState([]);
    const [showDropdown, setShowDropdown] = useState(false);
    const [unreadCount, setUnreadCount] = useState(0);
    const [swing, setSwing] = useState(null);            // null | 'note' | 'approval'
    const [ringKey, setRingKey] = useState(0);           // bumps on every arrival, so the motion replays
    const [peek, setPeek] = useState(null);              // { note, more } for a new approval request
    const [peekHeld, setPeekHeld] = useState(false);     // pointer or focus is on the card
    const [announcement, setAnnouncement] = useState('');
    const { getToken, user } = useAuth();
    const navigate = useNavigate();
    const wrapRef = useRef(null);
    const buttonRef = useRef(null);
    const popRef = useRef(null);
    const [popPos, setPopPos] = useState(null);
    const baselineRef = useRef(null);                    // highest notification id seen so far
    const heldBackRef = useRef([]);                      // arrivals while the tab was hidden
    const swingTimerRef = useRef(null);
    const roleRef = useRef(user?.role);                  // read by the poller, which is set up once
    roleRef.current = user?.role;

    const ring = useCallback((fresh) => {
        if (!fresh.length) return;
        if (document.hidden) { heldBackRef.current = [...fresh, ...heldBackRef.current]; return; }
        const asks = approvalRequests(fresh, roleRef.current);
        setSwing(asks.length ? 'approval' : 'note');
        setRingKey((k) => k + 1);
        clearTimeout(swingTimerRef.current);
        swingTimerRef.current = setTimeout(() => setSwing(null), 1800);
        if (asks.length) {
            setPeekHeld(false);
            setPeek({ note: asks[0], more: asks.length - 1 });
            setAnnouncement(asks.length === 1 ? `New approval request: ${asks[0].message}` : `${asks.length} new approval requests`);
        } else {
            setAnnouncement(`New notification: ${fresh[0].title}`);
        }
    }, []);

    useEffect(() => {
        const onVisible = () => {
            if (document.hidden || !heldBackRef.current.length) return;
            const waiting = heldBackRef.current;
            heldBackRef.current = [];
            ring(waiting);
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => { document.removeEventListener('visibilitychange', onVisible); clearTimeout(swingTimerRef.current); };
    }, [ring]);

    useEffect(() => {
        if (!peek || peekHeld) return undefined;
        const timer = setTimeout(() => setPeek(null), PEEK_MS);
        return () => clearTimeout(timer);
    }, [peek, peekHeld]);

    const headers = () => ({
        Authorization: `Bearer ${getToken()}`,
        'X-Device-ID': getDeviceId(),
    });

    const fetchNotifications = async () => {
        try {
            const response = await fetch('/api/jcc/notifications', { headers: headers() });
            const data = await response.json();
            if (Array.isArray(data)) {
                setNotifications(data);
                setUnreadCount(data.filter((n) => n.read === 0).length);
                // Anything with a higher id than we have seen is new. The first load only sets the mark.
                const top = data.reduce((max, n) => Math.max(max, Number(n.id) || 0), 0);
                if (baselineRef.current === null) {
                    baselineRef.current = top;
                } else {
                    const fresh = data.filter((n) => Number(n.id) > baselineRef.current && !n.read);
                    baselineRef.current = Math.max(baselineRef.current, top);
                    ring(fresh);
                }
            } else {
                console.warn('Expected array for notifications, got:', data);
                setNotifications([]);
                setUnreadCount(0);
            }
        } catch (error) {
            console.error('Error fetching notifications:', error);
        }
    };

    useEffect(() => {
        fetchNotifications();
        const interval = setInterval(fetchNotifications, 10000); // Poll every 10 seconds
        return () => clearInterval(interval);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // The panel lives in a portal (see .nav-pop in shell.css), so it is positioned from the
    // bell's own rectangle and re-placed if the window is resized while it is open.
    const placePanel = useCallback(() => {
        const r = buttonRef.current?.getBoundingClientRect();
        if (r) setPopPos({ top: r.bottom + 12, right: Math.max(12, window.innerWidth - r.right) });
    }, []);
    useLayoutEffect(() => { if (showDropdown || peek) placePanel(); }, [showDropdown, peek, placePanel]);
    useEffect(() => {
        if (!showDropdown && !peek) return undefined;
        window.addEventListener('resize', placePanel);
        return () => window.removeEventListener('resize', placePanel);
    }, [showDropdown, peek, placePanel]);
    useEffect(() => { if (showDropdown) setPeek(null); }, [showDropdown]);

    useEffect(() => {
        const onDown = (event) => {
            const inside = (el) => el && el.contains(event.target);
            if (!inside(wrapRef.current) && !inside(popRef.current)) setShowDropdown(false);
        };
        const onKey = (event) => { if (event.key === 'Escape') setShowDropdown(false); };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onDown);
            document.removeEventListener('keydown', onKey);
        };
    }, []);

    const markAsRead = async (notificationId) => {
        try {
            await fetch(`/api/jcc/notifications/${notificationId}/read`, { method: 'POST', headers: headers() });
            fetchNotifications();
        } catch (error) {
            console.error('Error marking notification as read:', error);
        }
    };

    const markAllAsRead = async () => {
        try {
            await fetch('/api/jcc/notifications/read-all', { method: 'POST', headers: headers() });
            fetchNotifications();
        } catch (error) {
            console.error('Error marking all as read:', error);
        }
    };

    return (
        <div className="nav-bell-wrap" ref={wrapRef}>
            <button
                ref={buttonRef}
                type="button"
                onClick={() => setShowDropdown((v) => !v)}
                className={`nav-glass-btn nav-bell${swing ? ' is-swing' : ''}${swing === 'approval' ? ' is-urgent' : ''}`}
                aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
                aria-haspopup="true"
                aria-expanded={showDropdown}
            >
                <Bell key={ringKey} size={18} className="nav-bell-icon" aria-hidden="true" />
                {unreadCount > 0 && (
                    <span key={`${ringKey}-${unreadCount}`} className={`nav-badge${ringKey > 0 ? ' is-bump' : ''}`} aria-hidden="true">
                        <span className="nav-badge-num">{unreadCount > 9 ? '9+' : unreadCount}</span>
                    </span>
                )}
            </button>
            {swing === 'approval' && (
                <span key={`ripple-${ringKey}`} aria-hidden="true">
                    <i className="nav-bell-ripple" />
                    <i className="nav-bell-ripple" />
                </span>
            )}
            <span className="dx-sr-only" role="status">{announcement}</span>

            {peek && !showDropdown && popPos && createPortal(
                <div
                    key={peek.note.id}
                    className="nav-peek"
                    style={{ top: popPos.top, right: popPos.right }}
                    onMouseEnter={() => setPeekHeld(true)}
                    onMouseLeave={() => setPeekHeld(false)}
                    onFocus={() => setPeekHeld(true)}
                    onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setPeekHeld(false); }}
                >
                    <span className="nav-peek-icon" aria-hidden="true"><ClipboardCheck size={19} /></span>
                    <div className="nav-peek-body">
                        <p className="nav-peek-kicker">{peek.more ? `${peek.more + 1} new approval requests` : 'New approval request'}</p>
                        <p className="nav-peek-title">{peek.note.title}</p>
                        <p className="nav-peek-text">{peek.note.message}</p>
                        <div className="nav-peek-actions">
                            {APPROVER_ROLES.includes(user?.role) && (
                                <button type="button" className="nav-peek-go" onClick={() => { setPeek(null); navigate('/coordinator'); }}>Open approvals</button>
                            )}
                            <button type="button" className="nav-peek-all" onClick={() => setShowDropdown(true)}>See all</button>
                        </div>
                    </div>
                    <button type="button" className="nav-peek-x" onClick={() => setPeek(null)} aria-label="Dismiss"><X size={15} aria-hidden="true" /></button>
                    {/* Time left; it starts over once the pointer leaves, like the timer itself. */}
                    {!peekHeld && <span className="nav-peek-timer" aria-hidden="true"><i style={{ animationDuration: `${PEEK_MS}ms` }} /></span>}
                </div>,
                document.body,
            )}

            {showDropdown && popPos && createPortal(
                <div
                    ref={popRef}
                    className="nav-pop"
                    role="region"
                    aria-label="Notifications"
                    style={{ top: popPos.top, right: popPos.right }}
                >
                    <div className="nav-pop-head">
                        <h3 className="nav-pop-title">Notifications</h3>
                        {unreadCount > 0 && (
                            <button type="button" className="nav-pop-link" onClick={markAllAsRead}>
                                Mark all read
                            </button>
                        )}
                    </div>

                    <div className="nav-pop-list custom-scrollbar">
                        {notifications.length === 0 ? (
                            <div className="nav-pop-empty">
                                <Bell size={40} strokeWidth={1.4} style={{ margin: '0 auto 12px', opacity: 0.5 }} aria-hidden="true" />
                                <p style={{ margin: 0, fontWeight: 500 }}>No new notifications</p>
                            </div>
                        ) : (
                            notifications.map((n) => {
                                const unread = !n.read;
                                return (
                                    <button
                                        key={n.id}
                                        type="button"
                                        className={`nav-note${unread ? ' is-unread' : ''}`}
                                        onClick={() => unread && markAsRead(n.id)}
                                        disabled={!unread}
                                        style={{ cursor: unread ? 'pointer' : 'default' }}
                                    >
                                        <span
                                            className="nav-note-dot"
                                            style={{ background: colourOf(n.type), boxShadow: `0 0 0 4px ${colourOf(n.type)}26` }}
                                        />
                                        <span className="nav-note-body">
                                            <p className="nav-note-title">{n.title}</p>
                                            <p className="nav-note-text">{n.message}</p>
                                            <p className="nav-note-time">
                                                {formatDateTime(n.created_at, {
                                                    dateStyle: undefined,
                                                    timeStyle: undefined,
                                                    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
                                                })}
                                            </p>
                                        </span>
                                        {unread && <span className="nav-note-unread-dot" aria-label="Unread" />}
                                    </button>
                                );
                            })
                        )}
                    </div>
                </div>,
                document.body,
            )}
        </div>
    );
};

export default NotificationBell;
