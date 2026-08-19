import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

const baseOptions = {
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
        res.status(429).json({
            error: 'Too many requests. Please try again later.',
        });
    },
};

// The general API ceiling, per signed-in user per 15 minutes.
//
// Keyed on the user, NOT on the IP. Everyone in one office arrives from a single NAT
// address, so an IP-keyed counter is shared by the whole site: a handful of people with
// the dashboard and operator queue open — both of which poll every 30 seconds — can
// exhaust it between them and lock each other out of an app that is behaving normally.
// That failure looks like "the page is broken", not like a rate limit.
//
// Falls back to the IP for unauthenticated traffic, which is what /auth/login and the
// public acknowledgement pages are, and those have their own tighter limiters.
const API_RATE_MAX = Number.parseInt(process.env.API_RATE_LIMIT_MAX ?? '', 10);

// The token is read WITHOUT verifying it — this only picks a bucket, and a forged or
// expired token still has to clear authenticateToken on the route itself. Verifying
// here would mean doing the signature check twice on every request.
const bucketFor = (req) => {
    const header = String(req.headers.authorization || '');
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (token) {
        try {
            const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
            if (payload?.id) return `u:${payload.id}`;
        } catch {
            // Malformed token — fall through to the IP bucket.
        }
    }
    // ipKeyGenerator normalises IPv6 to its /64 prefix. Using req.ip raw would give
    // every address in a user's IPv6 range its own bucket, so the limit could be
    // sidestepped simply by rotating within that range.
    return `ip:${ipKeyGenerator(req.ip)}`;
};

export const apiLimiter = rateLimit({
    ...baseOptions,
    windowMs: 15 * 60 * 1000,
    max: Number.isFinite(API_RATE_MAX) && API_RATE_MAX > 0 ? API_RATE_MAX : 1200,
    keyGenerator: bucketFor,
    // A rate limit must never block someone from signing in — that turns a transient
    // burst into a lockout.
    skip: (req) => req.path === '/auth/login' || req.originalUrl.startsWith('/api/auth/login'),
});

export const authLimiter = rateLimit({
    ...baseOptions,
    windowMs: 15 * 60 * 1000,
    max: 12,
});

export const loginLimiter = rateLimit({
    ...baseOptions,
    windowMs: 15 * 60 * 1000,
    max: 8,
});

export const uploadLimiter = rateLimit({
    ...baseOptions,
    windowMs: 15 * 60 * 1000,
    max: 40,
});
