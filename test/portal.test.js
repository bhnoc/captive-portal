const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { request } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createInterface } = require('node:readline');
const { test } = require('node:test');
const mongoose = require('mongoose');

const portalModule = require.resolve('../index.js');
const configKeys = [
  'PORTAL_REDIRECT', 'PORTAL_ORIGIN', 'PORTAL_MESSAGE', 'PORTAL_LOGO', 'PORTAL_LOGO_ALT', 'TRUSTED_PROXIES',
  'MONGO_URI', 'MONGO_DB', 'MONGO_COLLECTION', 'NODE_ENV'
];
const apiPath = '/.well-known/captive-portal';

function loadPortal(config = {}) {
  const originalConfig = new Map(configKeys.map((key) => [key, process.env[key]]));
  try {
    for (const key of configKeys) {
      if (config[key] === undefined) delete process.env[key];
      else process.env[key] = config[key];
    }
    delete require.cache[portalModule];
    return require(portalModule);
  } finally {
    for (const [key, value] of originalConfig) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function listen(t, config) {
  const app = loadPortal(config);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

function accept(origin, body = {}, headers = {}) {
  return fetch(`${origin}/accept`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });
}

async function captive(origin) {
  const response = await fetch(origin + apiPath);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^application\/captive\+json/);
  return response.json();
}

function events(spy, event) {
  return spy.mock.calls.map((call) => call.arguments[0])
    .filter((line) => typeof line === 'string' && line.startsWith('{'))
    .map(JSON.parse)
    .filter((entry) => entry.event === event);
}

test('shows the Black Hat NOC notice and in-person instructions by default', async (t) => {
  t.mock.method(console, 'log', () => {});
  const origin = await listen(t, { PORTAL_MESSAGE: '  ' });
  const response = await fetch(`${origin}/portal`);
  assert.equal(response.status, 200);
  const page = await response.text();
  assert.match(page, /<title>Network security notice \| Black Hat<\/title>/);
  assert.match(page, /potentially harmful activity associated with this device/);
  assert.match(page, /<h2>Visit the Black Hat NOC<\/h2>/);
  assert.match(page, /Please come as soon as possible so we can review the activity with you\. Ask event staff for directions if you need directions\./);
  assert.match(page, /Acknowledge notice<\/button>/);
  assert.doesNotMatch(page, /guest wi-fi|wi-fi agreement|terms and conditions|<details/i);
  assert.doesNotMatch(page, /id="handoff"|records your IP address|opens a search page/i);
  assert.match(page, /src="\/imgs\/blackhat-logo-white\.png" alt="Black Hat"/);
  const logo = await fetch(`${origin}/imgs/blackhat-logo-white.png`);
  assert.equal(logo.status, 200);
  assert.equal(logo.headers.get('content-type'), 'image/png');
  await logo.arrayBuffer();
});

test('serves the BHNOC theme and its fonts before acknowledgment', async (t) => {
  t.mock.method(console, 'log', () => {});
  const origin = await listen(t);
  const page = await (await fetch(`${origin}/portal`)).text();
  assert.match(page, /<html lang="en" class="dark">/);
  assert.match(page, /href="\/portal-assets\/bhnoc\.css"/);
  assert.match(page, /href="\/portal-assets\/portal\.css"/);

  const theme = await fetch(`${origin}/portal-assets/bhnoc.css`);
  assert.equal(theme.status, 200);
  assert.match(theme.headers.get('content-type'), /^text\/css/);
  const css = await theme.text();
  assert.doesNotMatch(css, /@import|url\(["']?(?:https?:)?\/\//i);
  const fontPaths = [...css.matchAll(/url\("(fonts\/[^"\n]+\.woff2)"\)/g)];
  assert.ok(fontPaths.length > 0);
  await Promise.all(fontPaths.map(async ([, asset]) => {
    const font = await fetch(`${origin}/portal-assets/${asset}`);
    assert.equal(font.status, 200);
    assert.equal(font.headers.get('content-type'), 'font/woff2');
    assert.equal(Buffer.from(await font.arrayBuffer()).toString('ascii', 0, 4), 'wOF2');
  }));

  const styles = await fetch(`${origin}/portal-assets/portal.css`);
  assert.equal(styles.status, 200);
  assert.match(styles.headers.get('content-type'), /^text\/css/);
  await styles.text();
});

test('renders a custom notice as plain text with line breaks', async (t) => {
  t.mock.method(console, 'log', () => {});
  const origin = await listen(t, {
    PORTAL_MESSAGE: 'Notice for <attendees> & volunteers.\nReview $& with event staff.'
  });
  const response = await fetch(`${origin}/portal`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const page = await response.text();
  assert.ok(page.includes('Notice for &lt;attendees&gt; &amp; volunteers.\nReview $&amp; with event staff.'));
  assert.doesNotMatch(page, /Visit the Black Hat NOC/);
});

test('startup reads the notice and logo from .env and gives the process environment precedence', { timeout: 5000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'captive-portal-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, '.env'), [
    'PORTAL_MESSAGE="We need to review network activity.\nPlease visit the NOC."',
    'PORTAL_LOGO="GovWare 2025 Mobile Logo.png"',
    `PORTAL_LOGO_ALT='Venue "Guest" & Visitor'`,
    'PORTAL_REDIRECT=google',
    ''
  ].join('\n'));

  const server = spawn(process.execPath, [portalModule], {
    cwd: directory,
    env: { PORT: '0', PORTAL_REDIRECT: 'duckduckgo' },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  const exited = once(server, 'exit');
  t.after(async () => {
    server.kill();
    await exited;
  });

  const output = createInterface({ input: server.stdout });
  let port;
  for await (const line of output) {
    const match = line.match(/running on http:\/\/0\.0\.0\.0:(\d+)/);
    if (match) {
      port = match[1];
      break;
    }
  }
  assert.ok(port, 'the portal should report its listener port');
  const origin = `http://127.0.0.1:${port}`;
  const response = await fetch(`${origin}/portal`);
  assert.equal(response.status, 200);
  const page = await response.text();
  const logoUrl = '/imgs/GovWare%202025%20Mobile%20Logo.png';
  assert.match(page, /We need to review network activity\.\nPlease visit the NOC\./);
  assert.ok(page.includes(`src="${logoUrl}" alt="Venue &quot;Guest&quot; &amp; Visitor"`));
  assert.match(page, /<title>Network security notice<\/title>/);
  const logo = await fetch(origin + logoUrl);
  assert.equal(logo.status, 200);
  assert.equal(logo.headers.get('content-type'), 'image/png');
  await logo.arrayBuffer();
  assert.equal((await accept(origin)).headers.get('portal-redirect'), 'https://duckduckgo.com/');
});

test('acceptance selects DuckDuckGo and updates captive status', async (t) => {
  t.mock.method(console, 'log', () => {});
  const origin = await listen(t);
  assert.equal((await captive(origin)).captive, true);

  const response = await accept(origin);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('portal-redirect'), 'https://duckduckgo.com/');
  assert.equal((await captive(origin)).captive, false);
});

test('acceptance selects Google when configured', async (t) => {
  t.mock.method(console, 'log', () => {});
  const origin = await listen(t, { PORTAL_REDIRECT: 'google' });
  const response = await accept(origin);
  assert.equal(response.headers.get('portal-redirect'), 'https://www.google.com/');
});

test('logs redirects, static files, HEAD, acceptance and fallthrough responses once per request', async (t) => {
  const stdout = t.mock.method(console, 'log', () => {});
  const stderr = t.mock.method(console, 'error', () => {});
  const origin = await listen(t);
  const asset = '/imgs/GovWare%202025%20Mobile%20Logo.png';
  const requests = [
    ['GET', '/', 302],
    ['GET', '/portal', 200],
    ['GET', `${asset}?version=1`, 200],
    ['HEAD', asset, 200],
    ['POST', '/accept', 204],
    ['GET', '/missing-page', 404]
  ];

  const startedAt = Date.now();
  for (const [method, path, status] of requests) {
    const response = await fetch(origin + path, { method, redirect: 'manual' });
    assert.equal(response.status, status);
    await response.arrayBuffer();
  }

  const entries = [...events(stdout, 'request'), ...events(stderr, 'request')];
  assert.equal(entries.length, requests.length);
  for (const [method, path, status] of requests) {
    const entry = entries.find(record => record.method === method && record.path === path);
    assert.ok(entry, `missing request record for ${method} ${path}`);
    assert.equal(entry.status, status);
    assert.equal(entry.clientIP, '127.0.0.1');
    assert.equal(new Date(entry.ts).toISOString(), entry.ts);
    assert.ok(Date.parse(entry.ts) >= startedAt && Date.parse(entry.ts) <= Date.now());
    assert.ok(Number.isInteger(entry.ms) && entry.ms >= 0);
  }
  assert.equal(entries.find(entry => entry.path === '/').location, '/portal');
  assert.equal(events(stdout, 'accept').length, 1);
});

test('logs the CAPPORT state and legacy probe redirect destination', async (t) => {
  const stdout = t.mock.method(console, 'log', () => {});
  const origin = await listen(t, { PORTAL_ORIGIN: 'https://portal.example.org' });
  assert.equal((await captive(origin)).captive, true);

  const probe = await fetch(`${origin}/hotspot-detect.html`, { redirect: 'manual' });
  assert.equal(probe.status, 302);
  await probe.arrayBuffer();

  assert.equal((await accept(origin)).status, 204);
  assert.equal((await captive(origin)).captive, false);
  const acceptedProbe = await fetch(`${origin}/hotspot-detect.html`);
  assert.equal(acceptedProbe.status, 200);
  await acceptedProbe.arrayBuffer();

  const entries = events(stdout, 'request');
  assert.deepEqual(entries.filter(entry => entry.path === apiPath).map(entry => entry.captive), [true, false]);
  const probes = entries.filter(entry => entry.path === '/hotspot-detect.html');
  assert.deepEqual(probes.map(entry => entry.status), [302, 200]);
  assert.equal(probes[0].location, 'https://portal.example.org/portal');
});

test('logs errors from the body parser before the route runs', async (t) => {
  const stdout = t.mock.method(console, 'log', () => {});
  const stderr = t.mock.method(console, 'error', () => {});
  const origin = await listen(t, { NODE_ENV: 'test' });
  const response = await fetch(`${origin}/accept`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{'
  });
  assert.equal(response.status, 400);
  await response.arrayBuffer();
  const [entry] = events(stderr, 'request');
  assert.equal(entry?.status, 400);
  assert.equal(entry.clientIP, '127.0.0.1');
  assert.equal(entry.path, '/accept');
  assert.equal(events(stdout, 'accept').length, 0);
});

test('logs a client disconnect before response headers without inventing a status code', async (t) => {
  const stderr = t.mock.method(console, 'error', () => {});
  const server = loadPortal({ NODE_ENV: 'test' }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');

  const received = once(server, 'request');
  const client = request(`http://127.0.0.1:${server.address().port}/accept`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': '32' }
  });
  client.on('error', () => {});
  client.write('{');
  const [, response] = await received;
  const closed = once(response, 'close');
  client.destroy();
  await closed;

  const [entry] = events(stderr, 'request');
  assert.equal(entry?.outcome, 'aborted');
  assert.equal(entry.status, null);
  assert.equal(entry.clientIP, '127.0.0.1');
  assert.equal(new Date(entry.ts).toISOString(), entry.ts);
});

test('retains committed redirect metadata when a response is interrupted', async (t) => {
  const stderr = t.mock.method(console, 'error', () => {});
  const app = loadPortal({ NODE_ENV: 'test' });
  app.get('/interrupted-redirect', (_req, res) => {
    res.status(302).set('Location', '/portal').flushHeaders();
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');

  const received = once(server, 'request');
  const client = request(`http://127.0.0.1:${server.address().port}/interrupted-redirect`);
  const responseReceived = once(client, 'response');
  client.end();
  const [, serverResponse] = await received;
  const closed = once(serverResponse, 'close');
  const [response] = await responseReceived;
  assert.equal(response.headers.location, '/portal');
  response.destroy();
  await closed;

  const [entry] = events(stderr, 'request');
  assert.equal(entry.outcome, 'aborted');
  assert.equal(entry.status, null);
  assert.equal(entry.location, '/portal');
});

test('invalid portal settings fail on startup', () => {
  assert.throws(() => loadPortal({ PORTAL_REDIRECT: 'other' }), /PORTAL_REDIRECT/);
  assert.throws(() => loadPortal({ PORTAL_ORIGIN: 'http://portal.example.org' }), /PORTAL_ORIGIN/);
  assert.throws(() => loadPortal({ PORTAL_LOGO: 'missing-logo.png' }), /PORTAL_LOGO/);
});

test('CAPPORT and legacy probes use the configured HTTPS portal origin', async (t) => {
  t.mock.method(console, 'log', () => {});
  const origin = await listen(t, { PORTAL_ORIGIN: 'https://portal.example.org/' });
  const payload = await captive(origin);
  assert.equal(payload['user-portal-url'], 'https://portal.example.org/portal');

  const probe = await fetch(`${origin}/generate_204`, { redirect: 'manual' });
  assert.equal(probe.status, 302);
  assert.equal(probe.headers.get('location'), 'https://portal.example.org/portal');

  assert.equal((await accept(origin)).status, 204);
  assert.equal((await fetch(`${origin}/generate_204`, { redirect: 'manual' })).status, 204);
});

test('redirects current Windows and NetworkManager probes and returns their expected success responses', async (t) => {
  t.mock.method(console, 'log', () => {});
  const origin = await listen(t, { PORTAL_ORIGIN: 'https://portal.example.org' });
  const windowsProbes = [
    ['www.msftconnecttest.com', '/connecttest.txt', 'Microsoft Connect Test'],
    ['ipv6.msftconnecttest.com', '/connecttest.txt', 'Microsoft Connect Test'],
    ['www.msftncsi.com', '/ncsi.txt', 'Microsoft NCSI']
  ];
  const networkManagerProbes = [
    ['connectivity-check.ubuntu.com', '/'],
    ['network-test.debian.org', '/nm'],
    ['fedoraproject.org', '/static/hotspot.txt'],
    ['ping.archlinux.org', '/nm-check.txt']
  ];
  // Fetch can substitute its own Host header, which would hide Ubuntu's root-path probe.
  const probe = (host, path) => new Promise((resolve, reject) => {
    const client = request(origin + path, { headers: { Host: host } }, (response) => {
      let body = '';
      response.setEncoding('utf8').on('data', (chunk) => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
      response.on('error', reject);
    });
    client.on('error', reject);
    client.end();
  });

  for (const [host, path] of [...windowsProbes, ...networkManagerProbes]) {
    const response = await probe(host, path);
    assert.equal(response.status, 302, host + path);
    assert.equal(response.headers.location, 'https://portal.example.org/portal');
  }

  assert.equal((await accept(origin)).status, 204);
  for (const [host, path, body] of windowsProbes) {
    const response = await probe(host, path);
    assert.equal(response.status, 200, host + path);
    assert.match(response.headers['content-type'], /^text\/plain/);
    assert.equal(response.body, body);
  }
  for (const [host, path] of networkManagerProbes) {
    const response = await probe(host, path);
    assert.equal(response.status, 204, host + path);
    assert.equal(response.headers['x-networkmanager-status'], 'online');
  }

  const portalRoot = await probe('portal.example.org', '/');
  assert.equal(portalRoot.status, 302);
  assert.equal(portalRoot.headers.location, '/portal');
});

test('uses the socket address by default', () => {
  assert.equal(loadPortal().get('trust proxy'), false);
});

test('logs the address from a configured reverse proxy', async (t) => {
  const log = t.mock.method(console, 'log', () => {});
  const origin = await listen(t, { TRUSTED_PROXIES: '127.0.0.1' });
  const visitorId = '89abcdef0123456789abcdef01234567';
  const response = await accept(origin, { visitorId }, { 'X-Forwarded-For': '192.0.2.45' });
  assert.equal(response.status, 204);

  const [entry] = events(log, 'accept');
  assert.equal(entry.ip, '192.0.2.45');
  assert.equal(entry.xff_ip, '192.0.2.45');
  assert.equal(entry.fingerprint, visitorId);
});

test('keeps the IP and timestamp in stdout and MongoDB without a fingerprint', async (t) => {
  const log = t.mock.method(console, 'log', () => {});
  const inserted = [];
  t.mock.method(mongoose, 'connect', async () => {});
  t.mock.method(mongoose, 'model', () => ({
    create: async (doc) => { inserted.push(doc); }
  }));

  const origin = await listen(t, { MONGO_URI: 'mongodb://localhost/test' });
  assert.equal((await accept(origin)).status, 204);

  const [entry] = events(log, 'accept');
  assert.equal(entry.ip, '127.0.0.1');
  assert.equal(entry.fingerprint, null);
  assert.equal(new Date(entry.ts).toISOString(), entry.ts);
  assert.equal(inserted[0].ip, entry.ip);
  assert.equal(inserted[0].ts.toISOString(), entry.ts);
  assert.equal(inserted[0].fingerprint, null);
});

test('reports failed MongoDB writes and still accepts the guest', async (t) => {
  const log = t.mock.method(console, 'log', () => {});
  const errors = t.mock.method(console, 'error', () => {});
  t.mock.method(mongoose, 'connect', async () => {});
  t.mock.method(mongoose, 'model', () => ({
    create: async () => { throw new Error('Storage unavailable'); }
  }));

  const origin = await listen(t, { MONGO_URI: 'mongodb://localhost/test' });
  assert.equal((await accept(origin)).status, 204);

  const [entry] = events(log, 'accept');
  const [failure] = events(errors, 'accept_write_failed');
  assert.equal(failure.ip, entry.ip);
  assert.equal(failure.ts, entry.ts);
  assert.equal(failure.reason, 'insert failed');
});

test('reports acceptance records missed while MongoDB is connecting', async (t) => {
  t.mock.method(console, 'log', () => {});
  const errors = t.mock.method(console, 'error', () => {});
  t.mock.method(mongoose, 'connect', () => new Promise(() => {}));

  const origin = await listen(t, { MONGO_URI: 'mongodb://localhost/test' });
  assert.equal((await accept(origin)).status, 204);

  const [failure] = events(errors, 'accept_write_failed');
  assert.equal(failure.ip, '127.0.0.1');
  assert.equal(failure.reason, 'connection unavailable');
});
