import React, { createContext, useState, useContext, useEffect } from 'react';
import { setAuthNotice } from '../utils/authNotice';

const AuthContext = createContext(null);

const parseResponseSafely = async (response) => {
    const raw = await response.text();
    if (!raw) return null;

    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
};

// Session duration: 8 hours in milliseconds
const SESSION_DURATION_MS = 8 * 60 * 60 * 1000;
const getSessionDurationMs = (sessionTimeoutHours) => {
    const hours = Number.parseInt(String(sessionTimeoutHours || ''), 10);
    if (!Number.isFinite(hours) || hours < 1) return SESSION_DURATION_MS;
    return hours * 60 * 60 * 1000;
};

// ===== DEVICE BINDING: Persistent Device ID =====
const DEVICE_ID_KEY = 'c2c_device_id';

// Fallback UUID generator for non-secure contexts (HTTP without localhost)
const generateUUID = () => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    // Fallback: manual UUID v4 using crypto.getRandomValues or Math.random
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        const bytes = new Uint8Array(16);
        crypto.getRandomValues(bytes);
        bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
        bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 1
        const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
    }
    // Last resort: Math.random based
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = Math.random() * 16 | 0;
        return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
};

const getOrCreateDeviceId = () => {
    let deviceId = localStorage.getItem(DEVICE_ID_KEY);
    // Guard against corrupted values (e.g. "undefined", "null", empty string)
    if (!deviceId || deviceId === 'undefined' || deviceId === 'null' || deviceId.length < 10) {
        deviceId = generateUUID();
        localStorage.setItem(DEVICE_ID_KEY, deviceId);
    }
    return deviceId;
};

export const getDeviceId = () => {
    return localStorage.getItem(DEVICE_ID_KEY) || getOrCreateDeviceId();
};

// Helper: build headers with Device-ID for any authenticated request
export const buildAuthHeaders = (token, extra = {}) => {
    return {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        'X-Device-ID': getDeviceId(),
        ...extra,
    };
};

// Helper: build headers for multipart (no Content-Type)
export const buildAuthHeadersMultipart = (token) => {
    return {
        'Authorization': `Bearer ${token}`,
        'X-Device-ID': getDeviceId(),
    };
};

export const useAuth = () => {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth must be used within AuthProvider');
    }
    return context;
};

export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);

    // Ensure Device ID exists on app load
    useEffect(() => {
        getOrCreateDeviceId();
    }, []);

    useEffect(() => {
        // Check if user is logged in on mount
        const token = localStorage.getItem('token');
        const userData = localStorage.getItem('user');
        const sessionExpiry = localStorage.getItem('sessionExpiry');
        const now = Date.now();

        // Check if session has expired
        if (sessionExpiry && now > parseInt(sessionExpiry, 10)) {
            // Session expired - clear auth data (but KEEP device_id!)
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            localStorage.removeItem('sessionExpiry');
            setAuthNotice('expired', 'Your session expired. Please sign in again.');
            setUser(null);
        } else if (token && userData) {
            // Session still valid - restore user
            setUser(JSON.parse(userData));
        }

        setLoading(false);
    }, []);

    // `options.deferCommit`: authenticate, but do NOT store the session or set the user yet — hand
    // back `{ user, commit }` instead. Setting the user is what makes the router swap /login for
    // the hub on the spot, which would cut off the sign-in screen's success state and fade-out.
    // The sign-in screen calls commit() itself once that choreography has played. Without the
    // option the behaviour is exactly as before.
    const login = async (identifier, password, options = {}) => {
        try {
            const deviceId = getOrCreateDeviceId();

            const response = await fetch('/api/auth/login', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Device-ID': deviceId,
                },
                body: JSON.stringify({
                    identifier,
                    psNumber: identifier,
                    password,
                }),
            });

            const data = await parseResponseSafely(response);

            if (!response.ok) {
                const fallbackMessage = response.status >= 500
                    ? 'Server error while logging in. Please try again in a moment.'
                    : 'Login failed';
                // The sign-in screen words each case itself, so the error carries what the server said
                // (device-binding, locked, rate limited, directory down) alongside the message.
                const failure = new Error(data?.error || (data?.code === 'DEVICE_MISMATCH' || data?.code === 'DEVICE_TAKEN' ? 'Device binding error' : fallbackMessage));
                failure.code = data?.code;
                failure.status = response.status;
                failure.lockUntil = data?.lockUntil;
                throw failure;
            }

            if (!data || !data.token || !data.user) {
                throw new Error('Invalid login response from server. Please contact administrator.');
            }

            const commit = () => {
                localStorage.setItem('token', data.token);
                localStorage.setItem('user', JSON.stringify(data.user));
                // Set session expiry based on backend configuration
                localStorage.setItem('sessionExpiry', String(Date.now() + getSessionDurationMs(data.sessionTimeoutHours)));
                setUser(data.user);
            };

            const result = Number(data.user.profile_completed ?? 0) !== 1
                ? { ...data.user, requiresProfileCompletion: true }
                : data.user;

            if (options.deferCommit) return { user: result, commit };
            commit();
            return result;
        } catch (error) {
            throw error;
        }
    };

    const register = async (userData) => {
        try {
            const response = await fetch('/api/auth/register', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Device-ID': getDeviceId(),
                },
                body: JSON.stringify(userData),
            });

            const data = await parseResponseSafely(response);

            if (!response.ok) {
                throw new Error(data?.error || 'Registration failed');
            }

            if (!data || !data.token || !data.user) {
                throw new Error('Invalid registration response from server. Please contact administrator.');
            }

            localStorage.setItem('token', data.token);
            localStorage.setItem('user', JSON.stringify(data.user));
            // Set session expiry based on backend configuration
            localStorage.setItem('sessionExpiry', String(Date.now() + getSessionDurationMs(data.sessionTimeoutHours)));
            setUser(data.user);

            return data.user;
        } catch (error) {
            throw error;
        }
    };

    const logout = async () => {
        // Notify backend to clear server-side session
        try {
            const token = localStorage.getItem('token');
            if (token) {
                await fetch('/api/auth/logout', {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'X-Device-ID': getDeviceId(),
                    },
                });
            }
        } catch (e) {
            // Ignore errors — clear local storage regardless
            console.error('Logout API error (non-critical):', e);
        }
        // Clear auth data but KEEP device_id — it is permanent
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('sessionExpiry');
        setAuthNotice('signedout', "You've been signed out.");
        setUser(null);
    };

    const getToken = () => localStorage.getItem('token');
    const updateUser = (nextUser) => {
        setUser(nextUser);
        localStorage.setItem('user', JSON.stringify(nextUser));
    };

    // ===== Global Fetch Interceptor for session invalidation =====
    useEffect(() => {
        const originalFetch = window.fetch;

        window.fetch = async (...args) => {
            const response = await originalFetch(...args);

            // Only intercept 401/403 for authenticated routes (skip login/register)
            if ((response.status === 401 || response.status === 403) && user) {
                try {
                    const cloned = response.clone();
                    const body = await parseResponseSafely(cloned);
                    const sessionErrors = [
                        'SESSION_INVALIDATED',
                        'SESSION_EXPIRED',
                        'DEVICE_SESSION_MISMATCH',
                        'TOKEN_EXPIRED',
                        'INVALID_TOKEN',
                    ];
                    const isSessionFailure = body?.code && sessionErrors.includes(body.code);
                    const isGenericInvalidToken = response.status === 403 && String(body?.error || '').toLowerCase().includes('invalid token');

                    if (body?.code === 'PROFILE_INCOMPLETE') {
                        window.location.href = '/complete-profile';
                    }

                    if (isSessionFailure || isGenericInvalidToken) {
                        console.warn(`[DeviceBind] Session terminated: ${body.code}`);
                        // Auto-logout without calling backend (session already dead)
                        localStorage.removeItem('token');
                        localStorage.removeItem('user');
                        localStorage.removeItem('sessionExpiry');
                        // The page reloads straight away, so a popup would vanish unread: the reason is
                        // handed to the sign-in screen, which shows it above the form.
                        setAuthNotice('terminated', body?.error || 'Your session has ended. Please sign in again.');
                        setUser(null);
                        window.location.href = '/login';
                    }
                } catch (e) {
                    // Ignore JSON parse errors — some 401s may not have JSON body
                }
            }

            return response;
        };

        return () => {
            window.fetch = originalFetch;
        };
    }, [user]);

    return (
        <AuthContext.Provider value={{ user, login, register, logout, loading, getToken, updateUser, getDeviceId: getDeviceId }}>
            {children}
        </AuthContext.Provider>
    );
};
