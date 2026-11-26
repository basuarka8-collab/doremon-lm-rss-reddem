const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

const API_BASE = (process.env.SUPPLIER_API_BASE || 'https://oldcat.tech/api/seller/v1').replace(/\/+$/, '');
const API_KEY = (process.env.API_KEY || process.env.OLDCAT_API_KEY || '').trim();
const SITE_TITLE = process.env.SITE_TITLE || 'Doremon LM RSS';
const SITE_BADGE = process.env.SITE_BADGE || 'RSS Redeem';

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function ensureApiKey(res) {
  if (!API_KEY) {
    res.status(500).json({
      ok: false,
      success: false,
      error: 'Server API_KEY is not configured yet. Please add API_KEY in Render Environment Variables.'
    });
    return false;
  }
  return true;
}

async function forwardToSupplier(endpoint, options = {}) {
  const url = `${API_BASE}${endpoint}`;
  const headers = {
    'X-API-Key': API_KEY,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {})
  };

  const response = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  });

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { ok: response.ok, message: text || response.statusText };
  }

  return { status: response.status, data };
}

app.get('/api/config', (_req, res) => {
  res.json({
    siteTitle: SITE_TITLE,
    siteBadge: SITE_BADGE,
    configured: Boolean(API_KEY)
  });
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, configured: Boolean(API_KEY) });
});

app.post('/api/redeem', async (req, res) => {
  if (!ensureApiKey(res)) return;

  const voucher_code = String(req.body?.voucher_code || '').trim();
  const player_name = String(req.body?.player_name || '').trim();
  const kingdom = Number(req.body?.kingdom);
  const x = Number(req.body?.x);
  const y = Number(req.body?.y);

  if (!voucher_code || !player_name || !Number.isFinite(kingdom) || !Number.isFinite(x) || !Number.isFinite(y)) {
    return res.status(400).json({
      success: false,
      error: 'Please fill in Voucher Code, Player Name, Kingdom, X, and Y with valid values.'
    });
  }

  try {
    const result = await forwardToSupplier('/redeem', {
      method: 'POST',
      body: { voucher_code, player_name, kingdom, x, y }
    });
    return res.status(result.status).json(result.data);
  } catch (err) {
    return res.status(502).json({
      success: false,
      error: 'Could not reach supplier API. Please try again.',
      details: err.message
    });
  }
});

app.get('/api/orders/:orderCode', async (req, res) => {
  if (!ensureApiKey(res)) return;

  const orderCode = String(req.params.orderCode || '').trim();
  if (!orderCode) {
    return res.status(400).json({ ok: false, error: 'Order code is required.' });
  }

  try {
    const result = await forwardToSupplier(`/orders/${encodeURIComponent(orderCode)}`);
    return res.status(result.status).json(result.data);
  } catch (err) {
    return res.status(502).json({
      ok: false,
      error: 'Could not reach supplier API. Please try again.',
      details: err.message
    });
  }
});

app.get('/api/vouchers/:voucherCode', async (req, res) => {
  if (!ensureApiKey(res)) return;

  const voucherCode = String(req.params.voucherCode || '').trim();
  if (!voucherCode) {
    return res.status(400).json({ ok: false, error: 'Voucher code is required.' });
  }

  try {
    const result = await forwardToSupplier(`/vouchers/${encodeURIComponent(voucherCode)}`);
    return res.status(result.status).json(result.data);
  } catch (err) {
    return res.status(502).json({
      ok: false,
      error: 'Could not reach supplier API. Please try again.',
      details: err.message
    });
  }
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
