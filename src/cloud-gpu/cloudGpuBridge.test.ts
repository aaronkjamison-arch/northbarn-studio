import test from 'node:test';
import assert from 'node:assert/strict';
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


