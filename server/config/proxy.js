// How many reverse proxies sit between the internet and this server.
//
// Behind nginx every connection arrives from 127.0.0.1. Unless Express is told to trust the
// proxy's X-Forwarded-For, req.ip is 127.0.0.1 for EVERYONE, so every IP-keyed rate limit (login,
// external acknowledgement links) becomes one bucket shared by all users — and one client can use
// it up for everybody. Production runs behind exactly one proxy (nginx.conf), so the default there
// is 1. Anywhere else the default is 0: with no proxy, trusting the header would let a client
// choose its own "IP". Override with TRUST_PROXY_HOPS.
export const trustProxyHops = (env = process.env) => {
    const raw = String(env.TRUST_PROXY_HOPS ?? '').trim();
    if (raw !== '') {
        const n = Number.parseInt(raw, 10);
        return Number.isInteger(n) && n >= 0 && n <= 5 ? n : 0;
    }
    return env.NODE_ENV === 'production' ? 1 : 0;
};
