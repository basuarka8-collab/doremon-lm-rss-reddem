require('dotenv').config();
const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

const SUPPLIER_API_BASE = (process.env.SUPPLIER_API_BASE || 'https://jualanrss.com').replace(/\/+$/, '');
let cachedToken = (process.env.SUPPLIER_API_TOKEN || '').trim();
const SUPPLIER_USERNAME = (process.env.SUPPLIER_USERNAME || '').trim();
const SUPPLIER_PASSWORD = (process.env.SUPPLIER_PASSWORD || '').trim();

const SITE_TITLE = process.env.SITE_TITLE || 'Doremon LM RSS';
const SITE_BADGE = process.env.SITE_BADGE || 'RSS Redeem';

app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Strip internal/reseller-only fields (like wholesale prices or balances) before sending to customers
const SENSITIVE_KEYS = new Set([
  'price',
  'cost',
  'coin',
  'coins',
  'balance',
  'totalcost',
  'totalprice',
  'unitprice',
  'resellerid',
  'userid',
  'createdby',
  'token',
  'password',
  '__v'
]);

function sanitizeForCustomer(value) {
  if (Array.isArray(value)) {
    return value.map(sanitizeForCustomer);
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEYS.has(k.toLowerCase())) continue;
      out[k] = sanitizeForCustomer(v);
    }
    return out;
  }
  return value;
}

async function refreshTokenIfConfigured() {
  if (!SUPPLIER_USERNAME || !SUPPLIER_PASSWORD) return null;
  const res = await fetch(`${SUPPLIER_API_BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: SUPPLIER_USERNAME,
      password: SUPPLIER_PASSWORD
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return null;
  const nextToken = data.token || data.accessToken || data.access_token || data.data?.token;
  if (nextToken) {
    cachedToken = String(nextToken).trim();
    return cachedToken;
  }
  return null;
}

async function getToken() {
  if (cachedToken) return cachedToken;
  return await refreshTokenIfConfigured();
}

async function supplierFetch(endpoint, { method = 'GET', body } = {}, allowRetry = true) {
  const token = await getToken();
  if (!token) {
    return {
      status: 500,
      data: { error: 'Server is missing SUPPLIER_API_TOKEN configuration.' }
    };
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json'
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${SUPPLIER_API_BASE}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || `Unexpected response (${res.status})` };
  }

  if (res.status === 401 && allowRetry && SUPPLIER_USERNAME && SUPPLIER_PASSWORD) {
    const refreshed = await refreshTokenIfConfigured();
    if (refreshed) {
      return supplierFetch(endpoint, { method, body }, false);
    }
  }

  return { status: res.status, data };
}

function parseCoords(body) {
  const kingdom = Number(body?.kingdom);
  const x = Number(body?.x);
  const y = Number(body?.y);
  if (!Number.isInteger(kingdom) || kingdom < 1 || !Number.isInteger(x) || x < 0 || !Number.isInteger(y) || y < 0) {
    return null;
  }
  return { kingdom, x, y };
}

// Public config for header title/badge
app.get('/api/config', (_req, res) => {
  res.json({
    siteTitle: SITE_TITLE,
    siteBadge: SITE_BADGE
  });
});

// Simple Render health check
app.get('/healthz', (_req, res) => {
  res.json({ ok: true });
});

// 1. Automatic castle lookup before redeeming
app.post('/api/lookup-coordinate', async (req, res) => {
  const coords = parseCoords(req.body);
  if (!coords) {
    return res.status(400).json({ error: 'Please enter valid numeric Kingdom, X, and Y coordinates.' });
  }

  try {
    const result = await supplierFetch('/api/v1/lookup-coordinate', {
      method: 'POST',
      body: coords
    });
    return res.status(result.status).json(sanitizeForCustomer(result.data));
  } catch (err) {
    return res.status(502).json({ error: 'Could not reach supplier server. Please try again.' });
  }
});

// 2. Redeem a voucher code into an order
app.post('/api/redeem', async (req, res) => {
  const code = String(req.body?.code || req.body?.voucher_code || '').trim();
  const coords = parseCoords(req.body);

  if (!code) {
    return res.status(400).json({ error: 'Please enter a valid redeem code.' });
  }
  if (!coords) {
    return res.status(400).json({ error: 'Please enter valid numeric Kingdom, X, and Y coordinates.' });
  }

  try {
    const result = await supplierFetch('/api/v1/redeem', {
      method: 'POST',
      body: {
        code,
        kingdom: coords.kingdom,
        x: coords.x,
        y: coords.y
      }
    });
    return res.status(result.status).json(sanitizeForCustomer(result.data));
  } catch (err) {
    return res.status(502).json({ error: 'Could not reach supplier server. Please try again.' });
  }
});

// 3. Check order status & delivery progress
app.get('/api/orders/:id', async (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!id) {
    return res.status(400).json({ error: 'Please enter an order ID.' });
  }

  try {
    const result = await supplierFetch(`/api/v1/orders/${encodeURIComponent(id)}`, {
      method: 'GET'
    });
    return res.status(result.status).json(sanitizeForCustomer(result.data));
  } catch (err) {
    return res.status(502).json({ error: 'Could not reach supplier server. Please try again.' });
  }
});

// 4. Check redeem code status & redemptions
app.get('/api/vouchers/:code', async (req, res) => {
  const code = String(req.params.code || '').trim();
  if (!code) {
    return res.status(400).json({ error: 'Please enter a voucher code.' });
  }

  try {
    const result = await supplierFetch(`/api/v1/redeem-codes/${encodeURIComponent(code)}`, {
      method: 'GET'
    });
    return res.status(result.status).json(sanitizeForCustomer(result.data));
  } catch (err) {
    return res.status(502).json({ error: 'Could not reach supplier server. Please try again.' });
  }
});

// Fallback to frontend
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, async () => {
  console.log(`Doremon LM RSS server listening on port ${PORT}`);

  // Optionally report running URL to supplier /api/v1/health if configured on Render
  const publicUrl = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim();
  if (publicUrl && cachedToken) {
    try {
      await supplierFetch('/api/v1/health', {
        method: 'POST',
        body: { url: publicUrl }
      });
    } catch {
      // Non-fatal
    }
  }
});
