import { encodeEcsWire, sanitizeEcsGenome, type EcsGameGenome } from './ecsWire';
import {
  STANDALONE_ROOM_ENVIRONMENT_SHIM_BASE64,
  STANDALONE_THREE_RUNTIME_BASE64,
  STANDALONE_THREE_VERSION,
} from './generated/standaloneThreeRuntime';
import { STANDALONE_ECS_SIM_RUNTIME_BASE64 } from './generated/standaloneEcsSimRuntime';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeHtmlComment(text: string): string {
  return text
    .replace(/-(?=-)/g, '- ')
    .replace(/^(?=-?>)/, ' ')
    .replace(/<!-$/, '<!- ')
    .replace(/-$/, '- ');
}

export function serializeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Compiles any Loom3D Universal ECS-Wire 3D game genome into a standalone,
 * zero-build-step, single-file HTML5 3D WebGL game ready to host on any domain
 * or open directly in a browser.
 */
export function buildStandalonePlayable3DGameHtml(rawGenome: EcsGameGenome): string {
  const genome = sanitizeEcsGenome(rawGenome);
  const ecsWireComment = escapeHtmlComment(encodeEcsWire(genome));
  const serializedGenome = serializeJsonForScript(genome);
  const safeThreeVersion = escapeHtmlComment(STANDALONE_THREE_VERSION);
  const safeTitle = escapeHtml(genome.name);
  const safeGenre = escapeHtml(genome.genre);
  const safePitch = escapeHtml(genome.pitch);
  const safeControls = escapeHtml(genome.controlsHint);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} — Loom3D Standalone 3D Game</title>
  <!--
  Compiled by Loom3D Universal 3D ECS Engine (Three.js ${safeThreeVersion} offline bundle)
  ECS-Wire v1 Source:
  ${ecsWireComment}
  -->
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: #070b12; color: #f8fafc; font-family: system-ui, -apple-system, sans-serif; user-select: none; }
    #canvas-mount { position: fixed; inset: 0; }
    .hud { position: fixed; inset: 0; pointer-events: none; display: flex; flex-direction: column; justify-content: space-between; padding: 18px 22px; }
    .hud-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
    .stat-cluster { background: rgba(10, 15, 26, 0.86); border: 1px solid rgba(148, 163, 184, 0.28); border-radius: 10px; padding: 10px 14px; font-variant-numeric: tabular-nums; }
    .kicker { font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase; color: #94a3b8; font-weight: 700; }
    .hero-num { font-size: 24px; font-weight: 800; line-height: 1.1; color: #f8fafc; }
    .hp-track { width: 160px; height: 8px; background: rgba(30, 41, 59, 0.9); border-radius: 4px; overflow: hidden; margin-top: 6px; }
    .hp-fill { height: 100%; background: #38bdf8; transition: width 80ms linear; }
    .overlay { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(7, 11, 18, 0.72); z-index: 10; }
    .overlay.hidden { display: none; }
    .card { max-width: 460px; width: 92%; background: rgba(15, 21, 34, 0.96); border: 1px solid rgba(56, 189, 248, 0.45); border-radius: 16px; padding: 28px; text-align: center; box-shadow: 0 24px 60px rgba(0,0,0,0.65); }
    .card h1 { font-size: 28px; font-weight: 800; letter-spacing: -0.02em; margin-bottom: 6px; }
    .genre { font-size: 12px; text-transform: uppercase; letter-spacing: 0.12em; color: #38bdf8; font-weight: 700; margin-bottom: 10px; }
    .pitch { font-size: 14px; color: #cbd5e1; line-height: 1.5; margin-bottom: 20px; }
    .btn { pointer-events: auto; cursor: pointer; border: 0; border-radius: 10px; background: #38bdf8; color: #06131f; font-weight: 800; font-size: 14px; padding: 12px 24px; transition: background 120ms; }
    .btn:hover { background: #7dd3fc; }
    .controls-line { margin-top: 16px; font-size: 12px; color: #94a3b8; }
  </style>
  <script type="importmap">
  {
    "imports": {
      "three": "data:text/javascript;base64,${STANDALONE_THREE_RUNTIME_BASE64}",
      "three/addons/environments/RoomEnvironment.js": "data:text/javascript;base64,${STANDALONE_ROOM_ENVIRONMENT_SHIM_BASE64}",
      "loom3d/ecs-sim-core": "data:text/javascript;base64,${STANDALONE_ECS_SIM_RUNTIME_BASE64}"
    }
  }
  </script>
</head>
<body data-state="title">
  <div id="canvas-mount"></div>

  <div class="hud" id="playing-hud" style="display:none;">
    <div class="hud-top">
      <div class="stat-cluster">
        <div class="kicker">VITALITY</div>
        <div class="hero-num" id="hud-hp">100</div>
        <div class="hp-track"><div class="hp-fill" id="hud-hp-bar" style="width:100%;"></div></div>
      </div>
      <div class="stat-cluster" style="text-align:right;">
        <div class="kicker">SCORE · TIME</div>
        <div class="hero-num"><span id="hud-score">0</span> · <span id="hud-time">90</span>s</div>
      </div>
    </div>
    <div style="text-align:center; font-size:12px; color:rgba(226,232,240,0.8); text-shadow:0 1px 3px #000;">
      ${safeControls} · Esc Pause · R Restart
    </div>
  </div>

  <div class="overlay" id="modal-overlay">
    <div class="card">
      <div class="genre" id="modal-kicker">${safeGenre}</div>
      <h1 id="modal-title">${safeTitle}</h1>
      <p class="pitch" id="modal-desc">${safePitch}</p>
      <button type="button" class="btn" id="start-btn" data-start="true">Launch 3D Game</button>
      <div class="controls-line">${safeControls}</div>
    </div>
  </div>

  <script type="module">
    import * as THREE from 'three';
    import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
    import {
      createEcsSimState,
      stepEcsSim,
      getPlayerEntity,
      IDLE_ECS_INPUT,
    } from 'loom3d/ecs-sim-core';

    const GENOME = ${serializedGenome};

    function boot() {
    const mount = document.getElementById('canvas-mount');

    const showWebgl2Error = (err) => {
      const overlayEl = document.getElementById('modal-overlay');
      const kickerEl = document.getElementById('modal-kicker');
      const titleEl = document.getElementById('modal-title');
      const descEl = document.getElementById('modal-desc');
      const btnEl = document.getElementById('start-btn');
      if (overlayEl) overlayEl.classList.remove('hidden');
      if (kickerEl) kickerEl.textContent = 'WEBGL2 REQUIRED';
      if (titleEl) titleEl.textContent = 'WebGL2 Unavailable';
      if (descEl) {
        descEl.textContent =
          'Unable to create a WebGL2 graphics context. Enable hardware acceleration or open this game in a WebGL2-capable browser.';
      }
      if (btnEl) btnEl.style.display = 'none';
      document.body.dataset.state = 'error';
      console.error('[Loom3D] WebGL2 context creation failed:', err);
    };

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: !isSoftwareGl, powerPreference: 'high-performance' });
    } catch (err) {
      showWebgl2Error(err);
      return;
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(GENOME.world.skyColor || '#080d18');
    scene.fog = new THREE.FogExp2(
      GENOME.world.skyColor || '#080d18',
      GENOME.world.spaceType === 'void_space' ? 0.0042 : GENOME.world.spaceType === 'canyon_corridor' ? 0.0068 : 0.0055
    );

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose?.();
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.9);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
    sun.position.set(24, 42, 18);
    scene.add(sun);

    const camera = new THREE.PerspectiveCamera(68, window.innerWidth / Math.max(1, window.innerHeight), 0.25, 420);
    camera.position.set(0, 14, 24);

    let staticFloor = null;
    let staticGrid = null;
    if (GENOME.world.spaceType !== 'void_space' && GENOME.world.spaceType !== 'sky_islands') {
      staticFloor = new THREE.Mesh(
        new THREE.PlaneGeometry(GENOME.world.boundX * 3, GENOME.world.boundZ * 3),
        new THREE.MeshStandardMaterial({ color: GENOME.world.groundColor || '#162032', roughness: 0.85, metalness: 0.1 })
      );
      staticFloor.rotation.x = -Math.PI / 2;
      scene.add(staticFloor);
      staticGrid = new THREE.GridHelper(Math.max(GENOME.world.boundX, GENOME.world.boundZ) * 2, 28, GENOME.world.accentColor, '#1e293b');
      staticGrid.position.y = 0.03;
      scene.add(staticGrid);
    }

    const archetypeAssetCache = new Map();
    function getArchetypeAssets(arch) {
      let cached = archetypeAssetCache.get(arch.id);
      if (cached) return cached;

      const r = Math.max(0.25, arch.radius);
      const h = Math.max(0.25, arch.height || r * 1.4);
      const geometries = [];
      const materials = [];
      const parts = [];

      const createPrim = () => {
        const mat = new THREE.MeshStandardMaterial({ color: arch.primaryColor, roughness: 0.35, metalness: 0.55 });
        materials.push(mat);
        return mat;
      };
      const createAcc = () => {
        const mat = new THREE.MeshStandardMaterial({ color: arch.accentColor, emissive: arch.accentColor, emissiveIntensity: 0.4, roughness: 0.2, metalness: 0.35 });
        materials.push(mat);
        return mat;
      };
      const createMatte = () => {
        const mat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.78, metalness: 0.2 });
        materials.push(mat);
        return mat;
      };
      const addPart = (geometry, material, x = 0, y = 0, z = 0) => {
        geometries.push(geometry);
        parts.push({ geometry, material, x, y, z });
      };

      if (arch.silhouette === 'floating_pad') {
        const prim = createPrim();
        const acc = createAcc();
        addPart(new THREE.CylinderGeometry(r, r * 0.92, h, 8), prim);
        addPart(new THREE.CylinderGeometry(r * 1.02, r * 1.02, h * 0.16, 8), acc, 0, h * 0.44, 0);
      } else if (arch.silhouette === 'wall_pillar') {
        const prim = createPrim();
        const acc = createAcc();
        addPart(new THREE.BoxGeometry(r * 1.6, h, r * 1.6), prim, 0, h * 0.5, 0);
        addPart(new THREE.BoxGeometry(r * 1.75, h * 0.12, r * 1.75), acc, 0, h, 0);
      } else if (arch.silhouette === 'plasma_bolt') {
        const acc = createAcc();
        addPart(new THREE.SphereGeometry(r, 8, 8), acc);
      } else if (arch.silhouette === 'warp_gate') {
        const acc = createAcc();
        addPart(new THREE.TorusGeometry(r * 0.85, Math.max(0.18, r * 0.12), 8, 20), acc, 0, h * 0.5, 0);
      } else {
        const prim = createPrim();
        const matte = createMatte();
        const acc = createAcc();
        addPart(new THREE.OctahedronGeometry(r, 1), prim, 0, h * 0.5, 0);
        addPart(new THREE.BoxGeometry(r * 2.1, Math.max(0.18, r * 0.24), r * 0.75), matte, 0, h * 0.5, 0);
        addPart(new THREE.BoxGeometry(r * 0.75, Math.max(0.2, r * 0.3), r * 0.85), acc, r * 0.35, h * 0.62, 0);
      }

      cached = { geometries, materials, parts };
      archetypeAssetCache.set(arch.id, cached);
      return cached;
    }

    function buildCompositeActor(arch) {
      const assets = getArchetypeAssets(arch);
      const g = new THREE.Group();
      for (const part of assets.parts) {
        const mesh = new THREE.Mesh(part.geometry, part.material);
        if (part.x !== 0 || part.y !== 0 || part.z !== 0) {
          mesh.position.set(part.x, part.y, part.z);
        }
        g.add(mesh);
      }
      return g;
    }

    // =========================================================================
    // SCENE SYNC, INPUT, HUD & RENDER LOOP
    // =========================================================================
    const entityMeshes = new Map();
    const telegraphLines = [];
    for (let i = 0; i < 4; i++) {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      const mat = new THREE.LineBasicMaterial({ color: '#fb7185', transparent: true, opacity: 0.85 });
      const line = new THREE.Line(geo, mat);
      line.visible = false;
      line.frustumCulled = false;
      scene.add(line);
      telegraphLines.push(line);
    }

    let sim = createEcsSimState(GENOME, 'title', 0);

    function clearMeshes() {
      for (const mesh of entityMeshes.values()) {
        scene.remove(mesh);
      }
      entityMeshes.clear();
    }

    function syncMeshes(nowMs) {
      const liveUids = new Set();
      let telegraphIdx = 0;

      for (const ent of sim.entities) {
        liveUids.add(ent.uid);
        const arch = sim.archetypeMap.get(ent.archetypeId);
        if (!arch) continue;

        let mesh = entityMeshes.get(ent.uid);
        if (!mesh) {
          mesh = buildCompositeActor(arch);
          scene.add(mesh);
          entityMeshes.set(ent.uid, mesh);
        }

        const bobY =
          (arch.silhouette === 'platform_hero' || arch.silhouette === 'mech_walker') && ent.grounded
            ? Math.abs(Math.sin(ent.gaitPhase)) * 0.12
            : arch.team === 'pickup'
              ? Math.sin(nowMs * 0.0035 + ent.uid) * 0.18
              : 0;

        mesh.position.set(ent.x, ent.y + bobY, ent.z);
        mesh.rotation.set(ent.roll, -ent.yaw, ent.pitch, 'YZX');

        const koScale = ent.koTimer > 0 ? Math.max(0.2, ent.koTimer / 0.26) : 1.0;
        const sy = ent.squashY * koScale;
        const sxz = (1 / Math.sqrt(Math.max(0.5, ent.squashY))) * koScale;
        mesh.scale.set(sxz, sy, sxz);

        if (ent.team === 'enemy' && ent.telegraphTimer > 0 && telegraphIdx < telegraphLines.length) {
          const line = telegraphLines[telegraphIdx++];
          const posAttr = line.geometry.getAttribute('position');
          if (posAttr) {
            posAttr.setXYZ(0, ent.x, ent.y + ent.height * 0.65, ent.z);
            posAttr.setXYZ(1, ent.telegraphTargetX, ent.telegraphTargetY, ent.telegraphTargetZ);
            posAttr.needsUpdate = true;
          }
          line.visible = true;
        }
      }

      for (let i = telegraphIdx; i < telegraphLines.length; i++) {
        telegraphLines[i].visible = false;
      }

      for (const [uid, mesh] of entityMeshes.entries()) {
        if (!liveUids.has(uid)) {
          scene.remove(mesh);
          entityMeshes.delete(uid);
        }
      }
    }

    const overlay = document.getElementById('modal-overlay');
    const hud = document.getElementById('playing-hud');
    const startBtn = document.getElementById('start-btn');
    const modalKicker = document.getElementById('modal-kicker');
    const modalTitle = document.getElementById('modal-title');
    const modalDesc = document.getElementById('modal-desc');
    const hudHp = document.getElementById('hud-hp');
    const hudHpBar = document.getElementById('hud-hp-bar');
    const hudScore = document.getElementById('hud-score');
    const hudTime = document.getElementById('hud-time');

    const keys = new Set();
    let jumpJustPressed = false;
    let jumpJustReleased = false;
    let dashJustPressed = false;
    let mouseFireHeld = false;
    let pointerClient = null;
    const pointerWorld = { x: null, z: null };
    const raycaster = new THREE.Raycaster();
    const rayPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.8);
    const rayHit = new THREE.Vector3();
    const ndc = new THREE.Vector2();

    function clearInputs() {
      keys.clear();
      jumpJustPressed = false;
      jumpJustReleased = false;
      dashJustPressed = false;
      mouseFireHeld = false;
    }

    function updateHud() {
      const player = getPlayerEntity(sim);
      const hpNow = player ? player.hp : 0;
      const maxHp = player ? Math.max(1, player.maxHp) : 100;
      if (hudHp) hudHp.textContent = String(Math.round(hpNow));
      if (hudHpBar) hudHpBar.style.width = Math.max(0, (hpNow / maxHp) * 100).toFixed(0) + '%';
      if (hudScore) hudScore.textContent = String(Math.round(sim.score));
      if (hudTime) hudTime.textContent = String(Math.ceil(sim.timeRemaining));
    }

    function syncPhaseUi() {
      const next = sim.phase;
      document.body.dataset.state = next;
      if (next === 'playing') {
        overlay.classList.add('hidden');
        hud.style.display = 'flex';
        startBtn.blur?.();
      } else {
        overlay.classList.remove('hidden');
        if (next === 'paused') {
          modalKicker.textContent = 'PAUSED';
          modalTitle.textContent = 'Game Paused';
          modalDesc.textContent = 'Press Enter or click Resume to continue.';
          startBtn.textContent = 'Resume Game';
        } else if (next === 'gameover') {
          const won = sim.outcome === 'victory';
          modalKicker.textContent = won ? 'STAGE CLEAR' : 'RUN ENDED';
          modalTitle.textContent = won ? 'Victory!' : 'Run Complete';
          modalDesc.textContent = (sim.endSummary?.reason ? sim.endSummary.reason + ' · ' : '') + 'Score: ' + Math.round(sim.score);
          startBtn.textContent = 'Play Again';
        } else {
          modalKicker.textContent = GENOME.genre;
          modalTitle.textContent = GENOME.name;
          modalDesc.textContent = GENOME.pitch;
          startBtn.textContent = 'Launch 3D Game';
        }
      }
      updateHud();
    }

    function spawnWorld(nextPhase = 'playing') {
      clearMeshes();
      clearInputs();
      sim = createEcsSimState(GENOME, nextPhase, sim.bestScore);
      syncMeshes(performance.now());
      syncPhaseUi();
    }

    function setPhase(next) {
      if (next === 'playing' && sim.phase === 'gameover') {
        spawnWorld('playing');
        return;
      }
      sim.phase = next;
      clearInputs();
      syncPhaseUi();
    }

    syncMeshes(performance.now());
    syncPhaseUi();

    startBtn.addEventListener('click', () => {
      if (sim.phase === 'gameover') spawnWorld('playing');
      else setPhase('playing');
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        e.preventDefault();
      }
      if ((sim.phase === 'title' || sim.phase === 'gameover') && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        if (e.repeat) return;
        if (sim.phase === 'gameover') spawnWorld('playing');
        else setPhase('playing');
        return;
      }
      if (sim.phase === 'paused' && e.code === 'Enter') {
        e.preventDefault();
        if (e.repeat) return;
        setPhase('playing');
        return;
      }
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (e.repeat) return;
        if (sim.phase === 'playing') setPhase('paused');
        else if (sim.phase === 'paused') setPhase('playing');
        return;
      }
      if (e.code === 'KeyR' && (sim.phase === 'playing' || sim.phase === 'gameover')) {
        if (e.repeat) return;
        spawnWorld('playing');
        return;
      }
      if (sim.phase !== 'playing') return;
      if (!e.repeat && e.code === 'Space' && !keys.has('Space')) {
        jumpJustPressed = true;
      }
      if (!e.repeat && e.code === 'KeyE' && !keys.has('KeyE')) {
        dashJustPressed = true;
      }
      keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space' && keys.has('Space')) {
        jumpJustReleased = true;
      }
      keys.delete(e.code);
    });
    window.addEventListener('blur', clearInputs);
    document.addEventListener('visibilitychange', clearInputs);
    renderer.domElement.addEventListener('pointermove', (e) => {
      pointerClient = { x: e.clientX, y: e.clientY };
    });
    renderer.domElement.addEventListener('pointerdown', (e) => {
      pointerClient = { x: e.clientX, y: e.clientY };
      if (e.button === 0) mouseFireHeld = true;
      if (e.button === 2) dashJustPressed = true;
    });
    window.addEventListener('pointerup', (e) => {
      if (e.button === 0) mouseFireHeld = false;
    });
    renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('resize', () => {
      camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });

    function updateAimWorldFromPointer() {
      if (!pointerClient) return;
      const rect = renderer.domElement.getBoundingClientRect?.();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      ndc.x = ((pointerClient.x - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((pointerClient.y - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      if (raycaster.ray.intersectPlane(rayPlane, rayHit)) {
        pointerWorld.x = rayHit.x;
        pointerWorld.z = rayHit.z;
      }
    }

    function readLiveInput() {
      const moveX =
        (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
        (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      const moveZ =
        (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
        (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);

      if (GENOME.world.cameraRig === 'top_tactical') {
        updateAimWorldFromPointer();
      } else {
        pointerWorld.x = null;
        pointerWorld.z = null;
      }

      const input = {
        moveX,
        moveZ,
        jumpOrFireHeld: keys.has('Space'),
        jumpOrFireJustPressed: jumpJustPressed,
        jumpOrFireJustReleased: jumpJustReleased,
        fireSecondaryHeld: mouseFireHeld || keys.has('KeyF') || keys.has('KeyJ'),
        boostHeld: keys.has('ShiftLeft') || keys.has('ShiftRight'),
        dashJustPressed,
        aimWorldX: pointerWorld.x,
        aimWorldZ: pointerWorld.z,
      };
      jumpJustPressed = false;
      jumpJustReleased = false;
      dashJustPressed = false;
      return input;
    }

    const camDesired = new THREE.Vector3();
    const lookDesired = new THREE.Vector3();
    const camLookCurrent = new THREE.Vector3(0, 2, 0);
    let titleOrbitAngle = 0.4;
    const clock = new THREE.Clock();

    function advanceFrame(dt, overrideInput) {
      const safeDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.05) : 0;
      const now = performance.now();
      const input = overrideInput ?? readLiveInput() ?? IDLE_ECS_INPUT;
      const prevPhase = sim.phase;
      stepEcsSim(sim, safeDt, input, 1.0);
      if (sim.phase !== prevPhase) {
        if (sim.phase === 'gameover') clearInputs();
        syncPhaseUi();
      } else {
        updateHud();
      }
      syncMeshes(now);

      const player = getPlayerEntity(sim);
      const damp = 1 - Math.exp(-7.5 * safeDt);
      if (sim.phase === 'title') {
        titleOrbitAngle += safeDt * 0.24;
        const focusX = player?.x ?? 0;
        const focusY = (player?.y ?? 2) + 1.5;
        const focusZ = GENOME.world.spaceType === 'canyon_corridor' ? (player?.z ?? 32) - 12 : (player?.z ?? 0);
        const orbitR = GENOME.world.spaceType === 'void_space' ? 24 : 21;
        camDesired.set(focusX + Math.cos(titleOrbitAngle) * orbitR, focusY + 9.5, focusZ + Math.sin(titleOrbitAngle) * orbitR);
        lookDesired.set(focusX, focusY, focusZ);
        camera.position.lerp(camDesired, damp);
        camLookCurrent.lerp(lookDesired, damp);
        camera.lookAt(camLookCurrent);
      } else if (player) {
        const rig = GENOME.world.cameraRig;
        if (rig === 'flight_6dof') {
          const cosP = Math.cos(player.pitch);
          const fx = Math.cos(player.yaw) * cosP;
          const fy = Math.sin(player.pitch);
          const fz = Math.sin(player.yaw) * cosP;
          camDesired.set(player.x - fx * 12.5, player.y - fy * 8.5 + 4.2, player.z - fz * 12.5);
          lookDesired.set(player.x + fx * 18, player.y + fy * 14 + 0.6, player.z + fz * 18);
        } else if (rig === 'top_tactical') {
          camDesired.set(player.x, player.y + 24, player.z + 13.5);
          lookDesired.set(player.x, player.y + 0.8, player.z - 1.2);
        } else if (rig === 'side_platform') {
          camDesired.set(player.x + 1.5, player.y + 6.5, player.z + 18.5);
          lookDesired.set(player.x, player.y + 1.6, player.z);
        } else if (GENOME.world.spaceType === 'canyon_corridor') {
          camDesired.set(player.x * 0.75, player.y + 5.2, player.z + 11.5);
          lookDesired.set(player.x * 0.85, player.y + 1.2, player.z - 18);
        } else {
          camDesired.set(player.x, player.y + 6.8, player.z + 13.8);
          lookDesired.set(player.x, player.y + 1.6, player.z - 3.0);
        }
        camera.position.lerp(camDesired, damp);
        camLookCurrent.lerp(lookDesired, 1 - Math.exp(-11 * safeDt));
        camera.lookAt(camLookCurrent);
      }

      renderer.render(scene, camera);
    }

    let rafId = 0;
    let disposed = false;

    function disposeMaterial(mat) {
      if (!mat) return;
      if (Array.isArray(mat)) {
        for (const item of mat) item?.dispose?.();
      } else {
        mat.dispose?.();
      }
    }

    function disposeRuntimeResources() {
      if (disposed) return;
      disposed = true;
      if (rafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      clearMeshes();
      for (const cached of archetypeAssetCache.values()) {
        for (const geo of cached.geometries) geo?.dispose?.();
        for (const mat of cached.materials) mat?.dispose?.();
      }
      archetypeAssetCache.clear();
      if (staticFloor) {
        scene.remove(staticFloor);
        staticFloor.geometry?.dispose?.();
        disposeMaterial(staticFloor.material);
        staticFloor = null;
      }
      if (staticGrid) {
        scene.remove(staticGrid);
        if (typeof staticGrid.dispose === 'function') {
          staticGrid.dispose();
        } else {
          staticGrid.geometry?.dispose?.();
          disposeMaterial(staticGrid.material);
        }
        staticGrid = null;
      }
      for (const line of telegraphLines) {
        scene.remove(line);
        line.geometry?.dispose?.();
        disposeMaterial(line.material);
      }
      telegraphLines.length = 0;
      scene.environment = null;
      envTarget?.dispose?.();
      renderer.dispose?.();
    }
    window.addEventListener('pagehide', disposeRuntimeResources);

    function tick() {
      if (disposed) return;
      const dt = Math.min(clock.getDelta(), 0.05);
      advanceFrame(dt);
      rafId = requestAnimationFrame(tick);
    }

    window.__LOOM_ECS_RUNTIME__ = {
      getState: () => sim,
      getPlayer: () => getPlayerEntity(sim),
      step: (dt, input, timeScale = 1.0) => {
        const prevPhase = sim.phase;
        stepEcsSim(sim, dt, input ?? readLiveInput() ?? IDLE_ECS_INPUT, timeScale);
        if (sim.phase !== prevPhase) {
          if (sim.phase === 'gameover') clearInputs();
          syncPhaseUi();
        } else updateHud();
        syncMeshes(performance.now());
      },
      advanceFrame,
      reset: (nextPhase = 'playing') => spawnWorld(nextPhase),
      setPhase,
    };

    if (new URLSearchParams(window.location.search).get('autostart') === '1') {
      setPhase('playing');
    }
    rafId = requestAnimationFrame(tick);
    }

    boot();
  </script>
</body>
</html>`;
}
