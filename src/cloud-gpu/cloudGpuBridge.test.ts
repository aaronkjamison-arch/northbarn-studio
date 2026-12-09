import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  build48GbComfyWorkflow,
  build48GbPodBootstrapScript,
  buildAutoStyleSwitchWorkflow,
  clampVaceStrength,
  estimate48GbJobRun,
  isPrivateOrReservedIp,
  parseComfySystemStats,
  validateCloudGpuEndpoint,
} from './cloudGpuBridge';
import {
  createPinnedLookup,
  fetchPinnedCloudGpu,
  resolveSafeCloudGpuOriginWithLookup,
} from './pinnedCloudGpuClient';

test('validateCloudGpuEndpoint enforces HTTPS allowlist and blocks private/metadata IPs', () => {
  const runpod = validateCloudGpuEndpoint('https://pod98abc-8188.proxy.runpod.net/system_stats');
  assert.equal(runpod.ok, true);
  assert.equal(runpod.normalizedOrigin, 'https://pod98abc-8188.proxy.runpod.net');

  const vastTunnel = validateCloudGpuEndpoint('https://northbarn-worker.trycloudflare.com');
  assert.equal(vastTunnel.ok, true);

  const customConfigured = validateCloudGpuEndpoint(
    '',
    'https://gpu48.northbarn.studio'
  );
  assert.equal(customConfigured.ok, true);
  assert.equal(customConfigured.normalizedOrigin, 'https://gpu48.northbarn.studio');

  // Block insecure HTTP, loopback, AWS/GCP metadata, LAN IPs, credentials, and unapproved domains
  assert.equal(validateCloudGpuEndpoint('http://pod98abc-8188.proxy.runpod.net').ok, false);
  assert.equal(validateCloudGpuEndpoint('https://localhost:8188').ok, false);
  assert.equal(validateCloudGpuEndpoint('https://127.0.0.1:8188').ok, false);
  assert.equal(validateCloudGpuEndpoint('https://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validateCloudGpuEndpoint('https://192.168.1.55:8188').ok, false);
  assert.equal(validateCloudGpuEndpoint('https://user:pass@pod-8188.proxy.runpod.net').ok, false);
  assert.equal(validateCloudGpuEndpoint('https://evil.example.com').ok, false);

  assert.equal(isPrivateOrReservedIp('10.0.0.5'), true);
  assert.equal(isPrivateOrReservedIp('172.20.4.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
});

test('build48GbComfyWorkflow enforces VACE [0.55..0.85] clamp, 3D TorchCompile guard, and 17-frame 4K chunks', () => {
  assert.equal(clampVaceStrength(0.96), 0.85);
  assert.equal(clampVaceStrength(0.25), 0.55);
  assert.equal(clampVaceStrength(0.72), 0.72);

  const vace = build48GbComfyWorkflow({
    pipelineId: 'wan22_vace_48gb',
    prompt: 'Hockey breakaway crane sweep under arena lights',
    vaceStrengthOverride: 0.96,
    enableTorchCompile: true,
    slug: 'hbhl_breakaway',
  });
  assert.equal(vace.clampedVaceStrength, 0.85);
  assert.equal(vace.torchCompileApplied, true);
  assert.equal(vace.promptGraph['8'].class_type, 'WanVaceToVideo');
  assert.equal(vace.promptGraph['8'].inputs.strength, 0.85);
  assert.equal(vace.promptGraph['11'].inputs.end_at_step, 12);
  assert.equal(vace.promptGraph['12'].inputs.start_at_step, 12);
  assert.equal(vace.promptGraph['90'].class_type, 'TorchCompileModel');

  // TRELLIS.2 3D Forge must NEVER include TorchCompileModel even if requested
  const trellis = build48GbComfyWorkflow({
    pipelineId: 'trellis2_glb_48gb',
    prompt: 'Armored hockey goalie mask',
    enableTorchCompile: true,
    slug: 'goalie_mask',
  });
  assert.equal(trellis.torchCompileApplied, false);
  assert.equal(
    Object.values(trellis.promptGraph).some((n) => n.class_type === 'TorchCompileModel'),
    false
  );
  assert.equal(trellis.promptGraph[trellis.outputNodeId].class_type, 'SaveGLB');

  // SeedVR2 4K Master uses 17-frame temporal chunks for 48 GB VRAM safety
  const master4k = build48GbComfyWorkflow({
    pipelineId: 'seedvr2_4k_48gb',
    prompt: '4K cinema master',
  });
  assert.equal(master4k.promptGraph['7'].class_type, 'SeedVR2TemporalChunk');
  assert.equal(master4k.promptGraph['7'].inputs.chunk_size, 17);
  assert.equal(master4k.promptGraph['5'].inputs.target_width, 3840);
});

test('parseComfySystemStats and estimate48GbJobRun classify T4 vs 48 GB Sweet Spot accurately', () => {
  const t4Stats = parseComfySystemStats({
    system: { comfyui_version: '0.3.18' },
    devices: [{ name: 'cuda:0 Tesla T4 : cudaMallocAsync', vram_total: 15 * 1024 ** 3, vram_free: 14 * 1024 ** 3 }],
  });
  assert.equal(t4Stats.tierVerdict, 'under_48gb_warning');

  const l40sStats = parseComfySystemStats(
    {
      system: { comfyui_version: '0.3.18' },
      devices: [{ name: 'cuda:0 NVIDIA L40S : cudaMallocAsync', vram_total: 48 * 1024 ** 3, vram_free: 45.2 * 1024 ** 3 }],
    },
    { queue_running: [[1]], queue_pending: [[2], [3]] }
  );
  assert.equal(l40sStats.tierVerdict, 'sweet_spot_48gb');
  assert.equal(l40sStats.gpuName, 'NVIDIA L40S');
  assert.equal(l40sStats.queueRunning, 1);
  assert.equal(l40sStats.queuePending, 2);

  const a40Est = estimate48GbJobRun('a40_48gb', 'wan22_vace_48gb');
  const l40sEst = estimate48GbJobRun('l40s_48gb', 'wan22_vace_48gb');
  assert.equal(a40Est.fitsIn48Gb, true);
  assert.ok(l40sEst.estimatedSeconds < a40Est.estimatedSeconds);

  const bootScript = build48GbPodBootstrapScript();
  assert.equal(bootScript.includes('44000'), true);
  assert.equal(bootScript.includes('main.py" \\\n  --listen 0.0.0.0'), true);
  assert.equal(bootScript.includes('--highvram \\\n'), false);
});

test('Zero-API ComfyUI Automatic Style Switch compiles Qwen-Image-Edit 2511 and FLUX.1 Kontext Dev within 48 GB', () => {
  const qwenEst = estimate48GbJobRun('l40s_48gb', 'qwen_image_edit_style_48gb');
  const kontextEst = estimate48GbJobRun('a40_48gb', 'flux_kontext_style_48gb');
  assert.equal(qwenEst.fitsIn48Gb, true);
  assert.equal(kontextEst.fitsIn48Gb, true);
  assert.equal(qwenEst.pipeline.outputKind, 'image_png');
  assert.equal(kontextEst.pipeline.outputKind, 'image_png');

  const qwenGraph = buildAutoStyleSwitchWorkflow({
    engineId: 'qwen_image_edit_style_48gb',
    styleTitle: 'Painterly 3D Feature',
    styleLockPrompt: 'hand-crafted sculptural brushwork, warm subsurface light',
    subjectDescription: 'Elven Queen with twin front braids',
    sourceImageName: 'elven_queen_front.png',
    referenceImageNames: ['elven_queen_side.png', 'elven_queen_back.png'],
  });
  assert.equal(qwenGraph.pipelineId, 'qwen_image_edit_style_48gb');
  assert.equal(
    qwenGraph.promptGraph['7'].class_type,
    'TextEncodeQwenImageEditPlus'
  );
  assert.equal(
    qwenGraph.promptGraph[qwenGraph.outputNodeId].class_type,
    'SaveImage'
  );

  const kontextGraph = buildAutoStyleSwitchWorkflow({
    engineId: 'flux_kontext_style_48gb',
    styleTitle: 'Anamorphic Dark Fantasy',
    styleLockPrompt: '35mm anamorphic cinema lens, twilight forest mist',
    sourceImageName: 'tearide_beat1_stage.png',
  });
  assert.equal(kontextGraph.pipelineId, 'flux_kontext_style_48gb');
  assert.equal(kontextGraph.promptGraph['10'].class_type, 'ReferenceLatent');
  assert.equal(
    kontextGraph.promptGraph[kontextGraph.outputNodeId].class_type,
    'SaveImage'
  );
});

test('validateCloudGpuEndpoint allows trusted same-pod loopback ComfyUI only when explicitly configured and keeps SSRF blocks intact', () => {
  const trustedFromEnv = validateCloudGpuEndpoint('', 'http://127.0.0.1:8188');
  assert.equal(trustedFromEnv.ok, true);
  assert.equal(trustedFromEnv.normalizedOrigin, 'http://127.0.0.1:8188');
  assert.equal(trustedFromEnv.isTrustedLoopbackComfy, true);

  const trustedExplicitMatch = validateCloudGpuEndpoint(
    'http://127.0.0.1:8188/system_stats',
    'http://127.0.0.1:8188'
  );
  assert.equal(trustedExplicitMatch.ok, true);
  assert.equal(trustedExplicitMatch.normalizedOrigin, 'http://127.0.0.1:8188');
  assert.equal(trustedExplicitMatch.isTrustedLoopbackComfy, true);

  const trusted8189FromEnv = validateCloudGpuEndpoint('', 'http://127.0.0.1:8189');
  assert.equal(trusted8189FromEnv.ok, true);
  assert.equal(trusted8189FromEnv.normalizedOrigin, 'http://127.0.0.1:8189');
  assert.equal(trusted8189FromEnv.isTrustedLoopbackComfy, true);

  // Cross-port mismatch between :8188 and :8189 must stay blocked
  assert.equal(
    validateCloudGpuEndpoint('http://127.0.0.1:8188', 'http://127.0.0.1:8189').ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint('http://127.0.0.1:8189', 'http://127.0.0.1:8188').ok,
    false
  );
  assert.equal(validateCloudGpuEndpoint('http://127.0.0.1:8189').ok, false);

  // Without CLOUD_GPU_COMFY_URL=http://127.0.0.1:8188, loopback HTTP must remain blocked
  assert.equal(validateCloudGpuEndpoint('http://127.0.0.1:8188').ok, false);
  assert.equal(
    validateCloudGpuEndpoint(
      'http://127.0.0.1:8188',
      'https://pod98abc-8188.proxy.runpod.net'
    ).ok,
    false
  );

  // Even when CLOUD_GPU_COMFY_URL=http://127.0.0.1:8188, all other local/private/metadata targets stay blocked
  assert.equal(
    validateCloudGpuEndpoint('http://127.0.0.1:3000', 'http://127.0.0.1:8188').ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint('http://127.0.0.1:11434', 'http://127.0.0.1:8188').ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint('http://localhost:8188', 'http://127.0.0.1:8188').ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint(
      'http://169.254.169.254/latest/meta-data',
      'http://127.0.0.1:8188'
    ).ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint('http://192.168.1.55:8188', 'http://127.0.0.1:8188').ok,
    false
  );
});

test('isPrivateOrReservedIp parses 128-bit IPv6 structurally, unwraps embedded IPv4, and fails closed on malformed inputs', () => {
  const blockedIpv6Cases = [
    // Hex IPv4-mapped IPv6 (::ffff:0:0/96)
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe',
    '0:0:0:0:0:ffff:7f00:1',
    '0000:0000:0000:0000:0000:ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:172.16.0.1',
    '::ffff:192.168.1.1',
    '::ffff:100.64.0.1',
    // IPv4-translated (::ffff:0:0:0/96)
    '::ffff:0:7f00:1',
    '::ffff:0:127.0.0.1',
    '::ffff:0:169.254.169.254',
    // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
    '64:ff9b::7f00:1',
    '64:ff9b::a9fe:a9fe',
    '64:ff9b::169.254.169.254',
    '64:ff9b:0:0:0:0:0a00:0001',
    '64:ff9b:1::7f00:1',
    '64:ff9b:1::8.8.8.8',
    // IPv4-compatible (::/96)
    '::127.0.0.1',
    '::7f00:1',
    '::a9fe:a9fe',
    // Expanded and compressed loopback / unspecified
    '::1',
    '0:0:0:0:0:0:0:1',
    '0000:0000:0000:0000:0000:0000:0000:0001',
    '::',
    '0:0:0:0:0:0:0:0',
    // Unique-local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
    'fc00::1',
    'fd12:3456:789a::1',
    'fe80::1',
    'febf::ffff',
    'ff02::1',
    // Discard-only (100::/64) and documentation (2001:db8::/32)
    '100::1',
    '100:0:0:0::abcd',
    '2001:db8::1',
    '2001:0db8:85a3::8a2e:370:7334',
    // Bracketed private IPv6
    '[::1]',
    '[::ffff:7f00:1]',
  ];

  for (const ip of blockedIpv6Cases) {
    assert.equal(
      isPrivateOrReservedIp(ip),
      true,
      `Expected ${ip} to be blocked as private/reserved`
    );
  }

  // Public IPv4, IPv6, and public embedded IPv4 must be allowed
  const publicIpCases = [
    '8.8.8.8',
    '1.1.1.1',
    '2606:4700:4700::1111',
    '2001:4860:4860::8888',
    '::ffff:8.8.8.8',
    '::ffff:0808:0808',
    '64:ff9b::8.8.8.8',
    '::8.8.8.8',
  ];

  for (const ip of publicIpCases) {
    assert.equal(
      isPrivateOrReservedIp(ip),
      false,
      `Expected public IP ${ip} to be allowed`
    );
  }

  // Fail closed on unparseable or malformed IP inputs
  const malformedCases = [
    '',
    '   ',
    'not-an-ip',
    'pod-8188.proxy.runpod.net',
    ':::1',
    '1::2::3',
    '1:2:3:4:5:6:7:8:9',
    '1:2:3:4:5:6:7',
    '256.0.0.1',
    '0127.0.0.1',
    '127.0.0.01',
    'fe80::1%eth0',
    '[::1',
    '::1]',
    'gggg::1',
  ];

  for (const bad of malformedCases) {
    assert.equal(
      isPrivateOrReservedIp(bad),
      true,
      `Expected malformed IP "${bad}" to fail closed`
    );
  }
});

test('validateCloudGpuEndpoint normalizes bracketed IPv6 hostnames and blocks raw IP literals', () => {
  const v6LoopbackCheck = validateCloudGpuEndpoint(
    'https://[::ffff:127.0.0.1]:8188',
    'https://[::ffff:127.0.0.1]:8188'
  );
  assert.equal(v6LoopbackCheck.ok, false);

  assert.equal(
    validateCloudGpuEndpoint('https://[::1]:8188', 'https://[::1]:8188').ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint('https://[0:0:0:0:0:0:0:1]:8188').ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint(
      'https://[64:ff9b::a9fe:a9fe]:8188',
      'https://[64:ff9b::a9fe:a9fe]:8188'
    ).ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint(
      'https://[2606:4700:4700::1111]:8188',
      'https://[2606:4700:4700::1111]:8188'
    ).ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint('https://8.8.8.8:8188', 'https://8.8.8.8:8188').ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint('https://localhost.:8188', 'https://localhost.:8188').ok,
    false
  );
});

test('resolveSafeCloudGpuOriginWithLookup validates all DNS records and pins a public IP', async () => {
  // Dual-stack public host: validates all records and pins IPv4
  const resolved = await resolveSafeCloudGpuOriginWithLookup(
    'https://pod98abc-8188.proxy.runpod.net/system_stats',
    undefined,
    async () => [
      { address: '2606:4700:4700::1111', family: 6 },
      { address: '1.1.1.1', family: 4 },
    ]
  );
  assert.equal(resolved.normalizedOrigin, 'https://pod98abc-8188.proxy.runpod.net');
  assert.equal(resolved.hostname, 'pod98abc-8188.proxy.runpod.net');
  assert.deepEqual(resolved.pinnedIp, { address: '1.1.1.1', family: 4 });
  assert.equal(resolved.isTrustedLoopbackComfy, false);

  // Mixed public + private IPv6 record must be rejected
  await assert.rejects(
    resolveSafeCloudGpuOriginWithLookup(
      'https://pod98abc-8188.proxy.runpod.net',
      undefined,
      async () => [
        { address: '1.1.1.1', family: 4 },
        { address: '::ffff:a9fe:a9fe', family: 6 },
      ]
    ),
    /blocked private or local network/i
  );

  // NAT64 metadata record must be rejected
  await assert.rejects(
    resolveSafeCloudGpuOriginWithLookup(
      'https://pod98abc-8188.proxy.runpod.net',
      undefined,
      async () => [{ address: '64:ff9b::a9fe:a9fe', family: 6 }]
    ),
    /blocked private or local network/i
  );

  // Empty DNS response must be rejected
  await assert.rejects(
    resolveSafeCloudGpuOriginWithLookup(
      'https://pod98abc-8188.proxy.runpod.net',
      undefined,
      async () => []
    ),
    /Could not resolve/i
  );

  // Trusted same-pod loopback pins 127.0.0.1 without invoking external DNS
  let lookupCalled = false;
  const loopback = await resolveSafeCloudGpuOriginWithLookup(
    'http://127.0.0.1:8188/system_stats',
    'http://127.0.0.1:8188',
    async () => {
      lookupCalled = true;
      return [];
    }
  );
  assert.equal(lookupCalled, false);
  assert.equal(loopback.isTrustedLoopbackComfy, true);
  assert.deepEqual(loopback.pinnedIp, { address: '127.0.0.1', family: 4 });
});

test('createPinnedLookup and fetchPinnedCloudGpu enforce pinned IP, reject mismatched hostnames, and block redirects', async () => {
  const lookup = createPinnedLookup('pod98abc-8188.proxy.runpod.net', {
    address: '1.1.1.1',
    family: 4,
  });

  // Single-record callback mode
  const single = await new Promise<{ address: string; family: number | undefined }>(
    (resolve, reject) => {
      lookup('pod98abc-8188.proxy.runpod.net', {}, (err, address, family) => {
        if (err) reject(err);
        else resolve({ address: String(address), family });
      });
    }
  );
  assert.deepEqual(single, { address: '1.1.1.1', family: 4 });

  // Multi-record (all: true) callback mode used by Node 20+ autoSelectFamily
  const allMode = await new Promise<Array<{ address: string; family: number }>>(
    (resolve, reject) => {
      lookup('pod98abc-8188.proxy.runpod.net', { all: true }, (err, addresses) => {
        if (err) reject(err);
        else resolve(addresses as unknown as Array<{ address: string; family: number }>);
      });
    }
  );
  assert.deepEqual(allMode, [{ address: '1.1.1.1', family: 4 }]);

  // Unexpected hostname must fail closed
  await assert.rejects(
    new Promise<void>((resolve, reject) => {
      lookup('evil.example.com', {}, (err) => {
        if (err) reject(err);
        else resolve();
      });
    }),
    /rejected unexpected hostname/i
  );

  // End-to-end pinned HTTP request against local ephemeral server (Windows-safe 127.0.0.1:0)
  const server = http.createServer((req, res) => {
    if (req.url === '/system_stats') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, hostHeader: req.headers.host }));
      return;
    }
    if (req.url === '/upload/image' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            name: 'guide.png',
            contentType: req.headers['content-type'] ?? '',
            hasOverwrite: raw.includes('overwrite'),
          })
        );
      });
      return;
    }
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data' });
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  try {
    const target = {
      normalizedOrigin: `http://127.0.0.1:${addr.port}`,
      hostname: '127.0.0.1',
      pinnedIp: { address: '127.0.0.1', family: 4 as const },
      isTrustedLoopbackComfy: true,
    };

    const okRes = await fetchPinnedCloudGpu(target, '/system_stats', {
      method: 'GET',
      timeoutMs: 5000,
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.status, 200);
    const body = await okRes.json<{ ok: boolean }>();
    assert.equal(body.ok, true);

    // Multipart FormData upload through pinned client
    const form = new FormData();
    form.append('image', new Blob([Buffer.from('pngbytes')], { type: 'image/png' }), 'guide.png');
    form.append('overwrite', 'true');
    const upRes = await fetchPinnedCloudGpu(target, '/upload/image', {
      method: 'POST',
      body: form,
      timeoutMs: 5000,
    });
    assert.equal(upRes.ok, true);
    const upBody = await upRes.json<{
      name: string;
      contentType: string;
      hasOverwrite: boolean;
    }>();
    assert.equal(upBody.name, 'guide.png');
    assert.equal(upBody.contentType.includes('multipart/form-data'), true);
    assert.equal(upBody.hasOverwrite, true);

    // Redirects must be blocked
    await assert.rejects(
      fetchPinnedCloudGpu(target, '/redirect', {
        method: 'GET',
        timeoutMs: 5000,
      }),
      /Redirect responses/i
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});


