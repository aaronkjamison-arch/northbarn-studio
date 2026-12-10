import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  StudioAuthGate,
  parseAuthStatusResponse,
  parseLoginResponse,
} from './StudioAuthGate';

test('parseAuthStatusResponse accepts valid boolean auth status payloads', () => {
  assert.deepEqual(
    parseAuthStatusResponse({ authEnabled: false, authenticated: true }),
    { authEnabled: false, authenticated: true }
  );

  assert.deepEqual(
    parseAuthStatusResponse({ authEnabled: true, authenticated: false }),
    { authEnabled: true, authenticated: false }
  );

  assert.deepEqual(
    parseAuthStatusResponse({ authEnabled: true, authenticated: true }),
    { authEnabled: true, authenticated: true }
  );
});

test('parseAuthStatusResponse throws on missing or non-boolean fields so auth gate fails closed', () => {
  const invalidPayloads: unknown[] = [
    null,
    undefined,
    'ok',
    42,
    [],
    {},
    { authenticated: false },
    { authEnabled: true },
    { authEnabled: 'false', authenticated: true },
    { authEnabled: false, authenticated: 'true' },
    { authEnabled: 0, authenticated: 1 },
    { authEnabled: null, authenticated: false },
  ];

  for (const payload of invalidPayloads) {
    assert.throws(
      () => parseAuthStatusResponse(payload),
      /Malformed auth status response/i,
      `expected payload ${JSON.stringify(payload)} to be rejected`
    );
  }
});

test('parseLoginResponse succeeds on HTTP 200 JSON with authenticated: true', async () => {
  const res = new Response(
    JSON.stringify({ ok: true, authEnabled: true, authenticated: true }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }
  );

  const result = await parseLoginResponse(res);
  assert.deepEqual(result, { authenticated: true });
});

test('parseLoginResponse surfaces JSON error message on HTTP 401', async () => {
  const res = new Response(
    JSON.stringify({ error: 'Invalid access token.' }),
    {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    }
  );

  const result = await parseLoginResponse(res);
  assert.equal(result.authenticated, false);
  assert.equal(result.error, 'Invalid access token.');
});

test('parseLoginResponse reports HTTP status on non-JSON 502 HTML responses instead of Invalid access token', async () => {
  const res = new Response(
    '<!doctype html><html><body><h1>502 Bad Gateway</h1></body></html>',
    {
      status: 502,
      headers: { 'Content-Type': 'text/html' },
    }
  );

  const result = await parseLoginResponse(res);
  assert.equal(result.authenticated, false);
  assert.ok(result.error?.includes('502'), `expected HTTP 502 in error: ${result.error}`);
  assert.notEqual(result.error, 'Invalid access token.');
});

test('parseLoginResponse fails closed on HTTP 200 non-JSON or malformed JSON payloads', async () => {
  const html200 = new Response('<html><body>Unexpected proxy page</body></html>', {
    status: 200,
    headers: { 'Content-Type': 'text/html' },
  });
  const htmlResult = await parseLoginResponse(html200);
  assert.equal(htmlResult.authenticated, false);
  assert.ok(htmlResult.error?.includes('200'));

  const malformed200 = new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  const malformedResult = await parseLoginResponse(malformed200);
  assert.equal(malformedResult.authenticated, false);
  assert.ok(malformedResult.error?.includes('200'));
});

test('StudioAuthGate keeps a single outer main landmark with pre-mounted status and alert StatusRegions', () => {
  const html = renderToStaticMarkup(
    React.createElement(StudioAuthGate, null, React.createElement('div', null, 'Hub'))
  );
  assert.match(html, /<main[^>]*id="studio-main"[^>]*tabindex="-1"/i);
  assert.match(html, /role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);
  assert.match(html, /Connecting to North Barn Studio Hub/);
  assert.match(html, /role="alert"[^>]*aria-live="assertive"[^>]*aria-atomic="true"/);
});
