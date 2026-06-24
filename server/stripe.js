'use strict';
/**
 * Minimal Stripe REST client (no SDK dependency) using built-in https.
 * Requires STRIPE_SECRET_KEY in environment. Falls back to a "mock mode"
 * if no key is configured, so the app is fully testable without real keys.
 */
const https = require('https');
const crypto = require('crypto');
const querystring = require('querystring');

const SECRET_KEY = process.env.STRIPE_SECRET_KEY || '';
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const MOCK_MODE = !SECRET_KEY;
const WEBHOOK_TOLERANCE_SECONDS = 5 * 60; // reject events whose timestamp has drifted more than 5 min

function request(method, urlPath, params) {
  return new Promise((resolve, reject) => {
    const body = params ? querystring.stringify(flatten(params)) : '';
    const options = {
      hostname: 'api.stripe.com',
      path: urlPath,
      method,
      headers: {
        Authorization: `Bearer ${SECRET_KEY}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
      },
    };
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          if (res.statusCode >= 400) return reject(new Error(json.error ? json.error.message : 'Stripe error'));
          resolve(json);
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// Stripe expects nested objects like line_items[0][price_data][currency]
function flatten(obj, prefix = '') {
  const out = {};
  for (const key in obj) {
    const value = obj[key];
    const newKey = prefix ? `${prefix}[${key}]` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(out, flatten(value, newKey));
    } else if (Array.isArray(value)) {
      value.forEach((item, i) => {
        const arrKey = `${newKey}[${i}]`;
        if (item && typeof item === 'object') Object.assign(out, flatten(item, arrKey));
        else out[arrKey] = item;
      });
    } else {
      out[newKey] = value;
    }
  }
  return out;
}

async function createCheckoutSession({ amountCents, productName, successUrl, cancelUrl, metadata }) {
  if (MOCK_MODE) {
    // Mock checkout: returns a local URL that immediately "succeeds" for dev/testing.
    const id = `mock_cs_${Math.random().toString(36).slice(2)}`;
    const url = successUrl.includes('{CHECKOUT_SESSION_ID}')
      ? successUrl.replace('{CHECKOUT_SESSION_ID}', id)
      : `${successUrl}${successUrl.includes('?') ? '&' : '?'}session_id=${id}`;
    return { id, url, mock: true };
  }
  return request('POST', '/v1/checkout/sessions', {
    mode: 'payment',
    payment_method_types: ['card'],
    line_items: [
      {
        price_data: {
          currency: 'usd',
          product_data: { name: productName },
          unit_amount: amountCents,
        },
        quantity: 1,
      },
    ],
    success_url: successUrl,
    cancel_url: cancelUrl,
    metadata,
  });
}

async function retrieveCheckoutSession(sessionId) {
  if (MOCK_MODE || sessionId.startsWith('mock_cs_')) {
    return { id: sessionId, payment_status: 'paid', mock: true };
  }
  return request('GET', `/v1/checkout/sessions/${sessionId}`);
}

// Verifies a Stripe webhook signature and returns the parsed event.
// Mirrors the official SDK's `stripe.webhooks.constructEvent` (HMAC-SHA256 over "<timestamp>.<rawBody>").
// Throws on missing/invalid signature, unparseable JSON, or a timestamp outside the tolerance window.
function constructEvent(rawBody, signatureHeader) {
  if (!WEBHOOK_SECRET) {
    // No webhook secret configured at all — nothing to verify a signature against.
    // Only acceptable while STRIPE_SECRET_KEY is also unset (full mock mode, local dev).
    // If a real secret key is configured but the webhook secret isn't, refuse to skip
    // verification — that would accept forged events against a live-payments server.
    if (!MOCK_MODE) throw new Error('STRIPE_WEBHOOK_SECRET is not configured; refusing to accept unverified webhook in live mode');
    return JSON.parse(rawBody.toString('utf8'));
  }
  if (!signatureHeader) throw new Error('Missing Stripe-Signature header');

  const parts = signatureHeader.split(',').reduce((acc, part) => {
    const [k, v] = part.split('=');
    if (k === 't') acc.t = v;
    else if (k === 'v1') (acc.v1 = acc.v1 || []).push(v);
    return acc;
  }, {});
  if (!parts.t || !parts.v1 || !parts.v1.length) throw new Error('Malformed Stripe-Signature header');

  const payloadString = `${parts.t}.${rawBody.toString('utf8')}`;
  const expected = crypto.createHmac('sha256', WEBHOOK_SECRET).update(payloadString, 'utf8').digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');

  const matched = parts.v1.some((sig) => {
    const sigBuf = Buffer.from(sig, 'utf8');
    return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
  });
  if (!matched) throw new Error('Webhook signature verification failed');

  const ageSeconds = Math.abs(Math.floor(Date.now() / 1000) - parseInt(parts.t, 10));
  if (!Number.isFinite(ageSeconds) || ageSeconds > WEBHOOK_TOLERANCE_SECONDS) {
    throw new Error('Webhook timestamp outside tolerance — possible replay');
  }

  return JSON.parse(rawBody.toString('utf8'));
}

module.exports = { createCheckoutSession, retrieveCheckoutSession, constructEvent, MOCK_MODE, WEBHOOK_SECRET };
