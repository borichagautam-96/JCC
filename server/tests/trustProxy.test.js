import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { trustProxyHops } from '../config/proxy.js';

test('production trusts exactly one proxy hop; elsewhere none, unless configured', () => {
  assert.equal(trustProxyHops({ NODE_ENV: 'production' }), 1);
  assert.equal(trustProxyHops({ NODE_ENV: 'development' }), 0);
  assert.equal(trustProxyHops({}), 0);
  assert.equal(trustProxyHops({ NODE_ENV: 'production', TRUST_PROXY_HOPS: '2' }), 2);
  assert.equal(trustProxyHops({ NODE_ENV: 'production', TRUST_PROXY_HOPS: '0' }), 0);
  assert.equal(trustProxyHops({ NODE_ENV: 'production', TRUST_PROXY_HOPS: '-1' }), 0, 'nonsense falls back to the safe value');
  assert.equal(trustProxyHops({ TRUST_PROXY_HOPS: '99' }), 0);
});

test('behind one proxy the client address comes from X-Forwarded-For, so limits are per client', async () => {
  const build = (hops) => {
    const app = express();
    app.set('trust proxy', hops);
    app.get('/ip', (req, res) => res.json({ ip: req.ip }));
    return app;
  };
  // nginx appends the real client address; an attacker's own header value sits to its LEFT.
  const withProxy = await request(build(1)).get('/ip').set('X-Forwarded-For', '203.0.113.9');
  assert.equal(withProxy.body.ip, '203.0.113.9');
  const spoofed = await request(build(1)).get('/ip').set('X-Forwarded-For', '1.2.3.4, 203.0.113.9');
  assert.equal(spoofed.body.ip, '203.0.113.9', 'only the proxy-added hop is trusted');
  // Without trust, every client looks the same — the bug this fixes.
  const untrusted = await request(build(0)).get('/ip').set('X-Forwarded-For', '203.0.113.9');
  assert.notEqual(untrusted.body.ip, '203.0.113.9');
});
