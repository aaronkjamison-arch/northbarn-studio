import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  MissingComfyProxyTokenError,
  resolveComfyProxyConfig,
  startComfyAuthProxy,
} from './comfyAuthProxy';

async function startMockUpstream(): Promise<{
  server: http.Server;
  port: number;
  receivedRequests: Array<{
    method: string;
    url: string;
    headers: http.IncomingHttpHeaders;
    body: Buffer;
  }>;
}> {
  const receivedRequests: Array<{
    method: string;
    url: string;
    headers: http.IncomingHttpHeaders;
    body: Buffer;
  }> = [];

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      receivedRequests.push({
        method: req.method || 'GET',
        url: req.url || '/',
        headers: req.headers,
        body,
      });

      if ((req.url || '').startsWith('/upload/image')) {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'X-Upstream-Content-Type': String(req.headers['content-type'] ?? ''),
          'X-Upstream-Bytes': String(body.length),
        });
        res.end(
          JSON.stringify({
            name: 'uploaded.png',
            bytes: body.length,
            hasAuthHeader: Boolean(req.headers.authorization),
          })
        );
        return;
      }

      if ((req.url || '').startsWith('/view')) {
        const binaryPayload = Buffer.from([
          0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00, 0xde, 0xad, 0xbe,
          0xef,
        ]);
        res.writeHead(200, {
          'Content-Type': 'model/gltf-binary',
          'Content-Length': String(binaryPayload.length),
          'X-Comfy-Stream': 'pass-through',
        });
        res.write(binaryPayload.subarray(0, 4));
        res.end(binaryPayload.subarray(4));
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'application/json',
        'X-Comfy-Test': 'ok',
      });
      res.end(JSON.stringify({ system: { comfyui_version: '0.3.18' } }));
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Could not bind mock upstream server');
  }

  return { server, port: addr.port, receivedRequests };
}

async function closeServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

test('resolveComfyProxyConfig uses CLOUD_GPU_AUTH_TOKEN, falls back to NORTHBARN_API_TOKEN, and fails closed when neither is set', () => {
  assert.throws(() => resolveComfyProxyConfig({}), MissingComfyProxyTokenError);
  assert.throws(
    () =>
      resolveComfyProxyConfig({
        CLOUD_GPU_AUTH_TOKEN: '   ',
        NORTHBARN_API_TOKEN: '',
      }),
    MissingComfyProxyTokenError
  );

  const primary = resolveComfyProxyConfig({
    CLOUD_GPU_AUTH_TOKEN: 'cloud-gpu-secret',
    NORTHBARN_API_TOKEN: 'hub-secret',
  });
  assert.equal(primary.token, 'cloud-gpu-secret');
  assert.equal(primary.tokenSource, 'CLOUD_GPU_AUTH_TOKEN');
  assert.equal(primary.listenHost, '0.0.0.0');
  assert.equal(primary.listenPort, 8188);
  assert.equal(primary.upstreamHost, '127.0.0.1');
  assert.equal(primary.upstreamPort, 8189);

  const fallback = resolveComfyProxyConfig({
    NORTHBARN_API_TOKEN: 'hub-fallback-secret',
  });
  assert.equal(fallback.token, 'hub-fallback-secret');
  assert.equal(fallback.tokenSource, 'NORTHBARN_API_TOKEN');
});

test('ComfyUI Bearer proxy enforces 401 without/wrong token and streams headers + multipart/binary bodies with CLOUD_GPU_AUTH_TOKEN', async () => {
  const upstream = await startMockUpstream();
  const secretToken = 'cloud-gpu-stream-token-778899';
  const proxy = await startComfyAuthProxy({
    CLOUD_GPU_AUTH_TOKEN: secretToken,
    COMFY_PROXY_HOST: '127.0.0.1',
    COMFY_PROXY_PORT: '0',
    COMFY_UPSTREAM_HOST: '127.0.0.1',
    COMFY_UPSTREAM_PORT: String(upstream.port),
  });

  try {
    const addr = proxy.server.address();
    assert.ok(addr && typeof addr !== 'string');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // Missing token -> 401
    const noTokenRes = await fetch(`${baseUrl}/system_stats`);
    assert.equal(noTokenRes.status, 401);
    assert.match(noTokenRes.headers.get('www-authenticate') ?? '', /Bearer/i);
    const noTokenBody = await noTokenRes.text();
    assert.equal(noTokenBody.includes(secretToken), false);

    // Wrong token -> 401
    const wrongTokenRes = await fetch(`${baseUrl}/system_stats`, {
      headers: { Authorization: 'Bearer wrong-token' },
    });
    assert.equal(wrongTokenRes.status, 401);
    const wrongTokenBody = await wrongTokenRes.text();
    assert.equal(wrongTokenBody.includes(secretToken), false);
    assert.equal(upstream.receivedRequests.length, 0);

    // Valid Bearer token -> 200 streamed binary download with headers preserved
    const viewRes = await fetch(`${baseUrl}/view?filename=hero.glb`, {
      headers: { Authorization: `Bearer ${secretToken}` },
    });
    assert.equal(viewRes.status, 200);
    assert.equal(viewRes.headers.get('content-type'), 'model/gltf-binary');
    assert.equal(viewRes.headers.get('x-comfy-stream'), 'pass-through');
    const viewBuf = Buffer.from(await viewRes.arrayBuffer());
    assert.deepEqual(
      viewBuf,
      Buffer.from([
        0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00, 0xde, 0xad, 0xbe, 0xef,
      ])
    );

    // Valid Bearer token -> 200 streamed multipart/form-data upload untouched
    const boundary = '----NorthBarnTestBoundary1234';
    const multipartBody = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="image"; filename="frame.png"',
      'Content-Type: image/png',
      '',
      'PNG_RAW_STREAM_PAYLOAD_BYTES',
      `--${boundary}--`,
      '',
    ].join('\r\n');

    const uploadRes = await fetch(`${baseUrl}/upload/image`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretToken}`,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      },
      body: multipartBody,
    });
    assert.equal(uploadRes.status, 200);
    assert.equal(
      uploadRes.headers.get('x-upstream-content-type'),
      `multipart/form-data; boundary=${boundary}`
    );
    const uploadJson = (await uploadRes.json()) as {
      name: string;
      bytes: number;
      hasAuthHeader: boolean;
    };
    assert.equal(uploadJson.bytes, Buffer.byteLength(multipartBody));
    assert.equal(uploadJson.hasAuthHeader, false);
    assert.equal(
      upstream.receivedRequests[1].body.toString('utf8'),
      multipartBody
    );
  } finally {
    await closeServer(proxy.server);
    await closeServer(upstream.server);
  }
});

test('ComfyUI Bearer proxy falls back to NORTHBARN_API_TOKEN when CLOUD_GPU_AUTH_TOKEN is unset', async () => {
  const upstream = await startMockUpstream();
  const fallbackToken = 'northbarn-hub-fallback-token-445566';
  const proxy = await startComfyAuthProxy({
    NORTHBARN_API_TOKEN: fallbackToken,
    COMFY_PROXY_HOST: '127.0.0.1',
    COMFY_PROXY_PORT: '0',
    COMFY_UPSTREAM_HOST: '127.0.0.1',
    COMFY_UPSTREAM_PORT: String(upstream.port),
  });

  try {
    const addr = proxy.server.address();
    assert.ok(addr && typeof addr !== 'string');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const unauth = await fetch(`${baseUrl}/system_stats`);
    assert.equal(unauth.status, 401);

    const authed = await fetch(`${baseUrl}/system_stats`, {
      headers: { Authorization: `Bearer ${fallbackToken}` },
    });
    assert.equal(authed.status, 200);
    assert.equal(authed.headers.get('x-comfy-test'), 'ok');
    assert.deepEqual(await authed.json(), {
      system: { comfyui_version: '0.3.18' },
    });
  } finally {
    await closeServer(proxy.server);
    await closeServer(upstream.server);
  }
});
