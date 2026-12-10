import { encodeEcsWire, sanitizeEcsGenome, type EcsGameGenome } from './ecsWire';
import {
  STANDALONE_ROOM_ENVIRONMENT_SHIM_BASE64,
  STANDALONE_THREE_RUNTIME_BASE64,
  STANDALONE_THREE_VERSION,
} from './generated/standaloneThreeRuntime';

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
      "three/addons/environments/RoomEnvironment.js": "data:text/javascript;base64,${STANDALONE_ROOM_ENVIRONMENT_SHIM_BASE64}"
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
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.9);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
    sun.position.set(24, 42, 18);
    scene.add(sun);

    const camera = new THREE.PerspectiveCamera(68, window.innerWidth / Math.max(1, window.innerHeight), 0.25, 420);
    camera.position.set(0, 14, 24);

    if (GENOME.world.spaceType !== 'void_space' && GENOME.world.spaceType !== 'sky_islands') {
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(GENOME.world.boundX * 3, GENOME.world.boundZ * 3),
        new THREE.MeshStandardMaterial({ color: GENOME.world.groundColor || '#162032', roughness: 0.85, metalness: 0.1 })
      );
      floor.rotation.x = -Math.PI / 2;
      scene.add(floor);
      const grid = new THREE.GridHelper(Math.max(GENOME.world.boundX, GENOME.world.boundZ) * 2, 28, GENOME.world.accentColor, '#1e293b');
      grid.position.y = 0.03;
      scene.add(grid);
    }

    function buildCompositeActor(arch) {
      const g = new THREE.Group();
      const prim = new THREE.MeshStandardMaterial({ color: arch.primaryColor, roughness: 0.35, metalness: 0.55 });
      const acc = new THREE.MeshStandardMaterial({ color: arch.accentColor, emissive: arch.accentColor, emissiveIntensity: 0.4, roughness: 0.2, metalness: 0.35 });
      const matte = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.78, metalness: 0.2 });
      const r = Math.max(0.25, arch.radius);
      const h = Math.max(0.25, arch.height || r * 1.4);

      if (arch.silhouette === 'floating_pad') {
        const pad = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.92, h, 8), prim);
        g.add(pad);
        const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.02, r * 1.02, h * 0.16, 8), acc);
        rim.position.y = h * 0.44;
        g.add(rim);
        return g;
      }
      if (arch.silhouette === 'wall_pillar') {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(r * 1.6, h, r * 1.6), prim);
        pillar.position.y = h * 0.5;
        g.add(pillar);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(r * 1.75, h * 0.12, r * 1.75), acc);
        cap.position.y = h;
        g.add(cap);
        return g;
      }
      if (arch.silhouette === 'plasma_bolt') {
        const bolt = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 8), acc);
        g.add(bolt);
        return g;
      }
      if (arch.silhouette === 'warp_gate') {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(r * 0.85, Math.max(0.18, r * 0.12), 8, 20), acc);
        ring.position.y = h * 0.5;
        g.add(ring);
        return g;
      }

      const core = new THREE.Mesh(new THREE.OctahedronGeometry(r, 1), prim);
      core.position.y = h * 0.5;
      g.add(core);

      const wing = new THREE.Mesh(new THREE.BoxGeometry(r * 2.1, Math.max(0.18, r * 0.24), r * 0.75), matte);
      wing.position.set(0, h * 0.5, 0);
      g.add(wing);

      const visor = new THREE.Mesh(new THREE.BoxGeometry(r * 0.75, Math.max(0.2, r * 0.3), r * 0.85), acc);
      visor.position.set(r * 0.35, h * 0.62, 0);
      g.add(visor);
      return g;
    }

    // =========================================================================
    // CANONICAL ECS SIMULATION ENGINE (Full parity with src/ecs-engine/ecsSim.ts)
    // =========================================================================
    const IDLE_INPUT = {
      moveX: 0,
      moveZ: 0,
      jumpOrFireHeld: false,
      jumpOrFireJustPressed: false,
      jumpOrFireJustReleased: false,
      fireSecondaryHeld: false,
      boostHeld: false,
      dashJustPressed: false,
      aimWorldX: null,
      aimWorldZ: null,
    };

    function clamp(v, min, max) {
      return Math.max(min, Math.min(max, v));
    }

    function normalizeAngle(a) {
      let out = a;
      while (out > Math.PI) out -= Math.PI * 2;
      while (out < -Math.PI) out += Math.PI * 2;
      return out;
    }

    function nextRand(state) {
      let t = (state.rngState + 0x6d2b79f5) | 0;
      state.rngState = t;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    function makeEntity(state, arch, x, y, z, yaw = 0) {
      const uid = state.nextUid++;
      return {
        uid,
        archetypeId: arch.id,
        team: arch.team,
        x,
        y,
        z,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw,
        pitch: 0,
        roll: 0,
        radius: arch.radius,
        height: arch.height,
        hp: arch.hp,
        maxHp: arch.hp,
        grounded: false,
        coyoteTimer: 0,
        jumpBufferTimer: 0,
        weaponCooldown: arch.team === 'enemy' ? 0.9 + nextRand(state) * 0.9 : 0,
        dashCooldown: 0,
        invulnTimer: arch.team === 'player' ? 1.0 : 0,
        hitFlashTimer: 0,
        koTimer: 0,
        squashY: 1,
        gaitPhase: nextRand(state) * Math.PI * 2,
        spawnOriginX: x,
        spawnOriginY: y,
        spawnOriginZ: z,
        aiPhase: nextRand(state) * Math.PI * 2,
        telegraphTimer: 0,
        telegraphTargetX: 0,
        telegraphTargetY: 0,
        telegraphTargetZ: 0,
        ttl: arch.team === 'projectile' || arch.team === 'hazard' ? 2.6 : -1,
      };
    }

    function computeStaircasePos(idx, total, spread, baseY) {
      if (idx === 0) {
        return { x: 0, y: baseY, z: 0 };
      }
      const t = idx / Math.max(1, total - 1);
      const angle = idx * 0.68;
      const r = 5.5 + t * spread * 0.72;
      return {
        x: Math.sin(angle) * r * 0.75,
        y: baseY + idx * 0.95,
        z: -Math.cos(angle) * r + 4,
      };
    }

    function spawnFromDirective(state, sp, maxToSpawn) {
      const arch = state.archetypeMap.get(sp.archetypeId);
      if (!arch) return;
      const count = maxToSpawn ?? sp.count;

      for (let i = 0; i < count; i++) {
        let x = 0;
        let y = sp.baseY;
        let z = 0;
        let yaw = 0;

        switch (sp.pattern) {
          case 'origin': {
            x = i === 0 ? 0 : (i - count / 2) * 3.0;
            y = sp.baseY;
            z = state.genome.world.spaceType === 'canyon_corridor' ? 42 : 0;
            yaw = -Math.PI / 2;
            break;
          }
          case 'ring': {
            const ang = (i / Math.max(1, count)) * Math.PI * 2 + 0.35;
            const rad = Math.max(8, sp.spreadRadius);
            x = Math.cos(ang) * rad;
            z = Math.sin(ang) * rad;
            y =
              state.genome.world.spaceType === 'void_space'
                ? sp.baseY + (nextRand(state) - 0.5) * 10
                : sp.baseY;
            yaw = Math.atan2(-z, -x);
            break;
          }
          case 'perimeter_turrets': {
            const ang = (i / Math.max(1, count)) * Math.PI * 2 + Math.PI * 0.25;
            const rad = Math.max(12, sp.spreadRadius);
            x = Math.cos(ang) * rad;
            z = Math.sin(ang) * rad;
            y = sp.baseY;
            yaw = Math.atan2(-z, -x);
            break;
          }
          case 'asteroid_field': {
            const ang = i * 2.39996;
            const rad = 11 + Math.sqrt((i + 1) / Math.max(1, count)) * sp.spreadRadius;
            x = Math.cos(ang) * rad;
            z = Math.sin(ang) * rad;
            y = sp.baseY + Math.sin(i * 1.7) * 9;
            yaw = ang;
            break;
          }
          case 'staircase_islands': {
            const pt = computeStaircasePos(
              arch.team === 'pickup' ? i + 1 : i,
              arch.team === 'pickup' ? count + 1 : count,
              sp.spreadRadius,
              sp.baseY
            );
            x = pt.x;
            y = pt.y;
            z = pt.z;
            break;
          }
          case 'dungeon_rooms': {
            const col = i % 2 === 0 ? -1 : 1;
            const row = Math.floor(i / 2);
            const rowCount = Math.max(1, Math.ceil(count / 2));
            const zSpan = Math.max(10, sp.spreadRadius);
            x = col * Math.max(7.5, sp.spreadRadius * 0.48);
            z = -zSpan * 0.75 + (row / Math.max(1, rowCount - 1)) * (zSpan * 1.5);
            y = sp.baseY;
            break;
          }
          case 'canyon_course': {
            const t = (i + 1) / (count + 1);
            z = 30 - t * Math.max(40, sp.spreadRadius * 1.15);
            const lane = ((i * 7) % 3) - 1;
            x = lane * Math.min(11, state.genome.world.boundX * 0.48) + Math.sin(i * 2.1) * 2.5;
            y = sp.baseY;
            yaw = Math.PI / 2;
            break;
          }
          case 'summit_goal': {
            if (state.genome.world.spaceType === 'sky_islands') {
              const padSpawner = state.genome.spawners.find(
                (s) => s.pattern === 'staircase_islands'
              );
              const padCount = padSpawner?.count ?? 12;
              const topPad = computeStaircasePos(
                padCount - 1,
                padCount,
                sp.spreadRadius,
                0
              );
              x = topPad.x;
              y = topPad.y + 1.1;
              z = topPad.z;
            } else if (state.genome.world.spaceType === 'canyon_corridor') {
              x = 0;
              y = sp.baseY;
              z = -Math.min(state.genome.world.boundZ - 12, sp.spreadRadius);
            } else {
              x = 0;
              y = sp.baseY;
              z = -Math.max(16, sp.spreadRadius);
            }
            break;
          }
        }

        state.entities.push(makeEntity(state, arch, x, y, z, yaw));
      }
    }

    const MAX_ACTIVE_PROJECTILES = 64;
    const SPATIAL_CELL_SIZE = 6;
    const ruleBucketsScratch = [];
    const ruleCandidatesScratch = [];
    const staticSolidsScratch = [];
    const liveArchsScratch = [];
    const spatialGrid = new Map();
    const activeCellKeysScratch = [];
    const seenPairsScratch = new Set();
    const candidatePairsScratch = [];

    function buildRuleIndex(rules) {
      const byTriggerAndTag = {
        ON_COLLIDE: new Map(),
        ON_DESTROY: new Map(),
        ON_TIMER: new Map(),
        ON_LOW_HP: new Map(),
      };
      const onTimerRules = [];

      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        if (!rule.enabled) continue;
        const triggerMap = byTriggerAndTag[rule.trigger];
        if (!triggerMap) continue;
        let bucket = triggerMap.get(rule.subjectTag);
        if (!bucket) {
          bucket = [];
          triggerMap.set(rule.subjectTag, bucket);
        }
        bucket.push({ order: i, rule });
        if (rule.trigger === 'ON_TIMER') {
          onTimerRules.push(rule);
        }
      }

      return { byTriggerAndTag, onTimerRules };
    }

    function createSimState(genome, phase = 'title', prevBestScore = 0) {
      const archetypeMap = new Map();
      for (const a of genome.archetypes) {
        archetypeMap.set(a.id, a);
      }

      const state = {
        genome,
        archetypeMap,
        ruleIndex: buildRuleIndex(genome.rules),
        phase,
        outcome: 'none',
        endSummary: null,
        elapsed: 0,
        timeRemaining: genome.world.timeLimitSec,
        hitstop: 0,
        trauma: 0,
        score: 0,
        bestScore: prevBestScore,
        combo: 1,
        comboTimer: 0,
        hostilesCleared: 0,
        playerEnergy: 100,
        nextUid: 1,
        rngState: 0x3b9a71c5,
        spawnerTimers: {},
        timerRuleAccum: {},
        ruleFireCounts: {},
        totalRuleFires: 0,
        aiDemoMode: false,
        entities: [],
        bursts: [],
        sounds: [],
      };

      for (const r of genome.rules) {
        state.ruleFireCounts[r.id] = 0;
      }

      for (const sp of genome.spawners) {
        spawnFromDirective(state, sp);
        if (sp.respawnSec > 0) {
          state.spawnerTimers[sp.id] = sp.respawnSec;
        }
      }

      return state;
    }

    function getPlayerEntity(state) {
      return state.entities.find((e) => e.team === 'player' && e.koTimer <= 0);
    }

    function matchesTag(entity, tag) {
      if (tag === 'any') return true;
      if (!entity) return false;
      return entity.team === tag || entity.archetypeId === tag;
    }

    function addSound(state, kind, gain = 0.7) {
      if (state.sounds.length < 12) {
        state.sounds.push({
          kind,
          gain,
          pitchJitter: (nextRand(state) - 0.5) * 0.14,
        });
      }
    }

    function addBurst(state, x, y, z, color, count = 10, speed = 7) {
      if (state.bursts.length < 24) {
        state.bursts.push({ x, y, z, color, count, speed });
      }
    }

    function fireWeaponProjectile(state, shooter, arch, dirX, dirY, dirZ) {
      if (arch.weapon === 'dash_strike') {
        shooter.vx += dirX * 15;
        shooter.vz += dirZ * 15;
        shooter.invulnTimer = Math.max(shooter.invulnTimer, 0.28);
        shooter.weaponCooldown = arch.fireCooldown;
        addSound(state, 'boost', 0.65);
        addBurst(state, shooter.x, shooter.y + 0.5, shooter.z, arch.accentColor, 8, 6);
        return;
      }

      const projArch = state.archetypeMap.get(arch.projectileId);
      if (!projArch) return;

      let activeProjectiles = 0;
      for (let i = 0; i < state.entities.length; i++) {
        const e = state.entities[i];
        if (
          e.hp > 0 &&
          e.koTimer <= 0 &&
          (e.team === 'projectile' || e.team === 'hazard')
        ) {
          activeProjectiles += 1;
        }
      }
      if (activeProjectiles >= MAX_ACTIVE_PROJECTILES) return;

      const len = Math.hypot(dirX, dirY, dirZ) || 1;
      const nx = dirX / len;
      const ny = dirY / len;
      const nz = dirZ / len;
      let spawned = 0;

      const spawnBolt = (angleOffset) => {
        if (activeProjectiles >= MAX_ACTIVE_PROJECTILES) return;
        activeProjectiles += 1;
        spawned += 1;
        const cos = Math.cos(angleOffset);
        const sin = Math.sin(angleOffset);
        const bx = nx * cos - nz * sin;
        const bz = nx * sin + nz * cos;
        const muzzleDist = shooter.radius + projArch.radius + 0.45;
        const bolt = makeEntity(
          state,
          projArch,
          shooter.x + bx * muzzleDist,
          shooter.y + shooter.height * 0.45 + ny * muzzleDist,
          shooter.z + bz * muzzleDist,
          Math.atan2(bz, bx)
        );
        bolt.team = shooter.team === 'enemy' ? 'hazard' : 'projectile';
        const spd = Math.max(20, projArch.speed);
        bolt.vx = bx * spd + shooter.vx * 0.25;
        bolt.vy = ny * spd;
        bolt.vz = bz * spd + shooter.vz * 0.25;
        bolt.ttl = 2.4;
        state.entities.push(bolt);
      };

      if (arch.weapon === 'spread_pulse') {
        spawnBolt(-0.18);
        spawnBolt(0);
        spawnBolt(0.18);
      } else {
        spawnBolt(0);
      }

      if (spawned > 0) {
        shooter.weaponCooldown = arch.fireCooldown;
        addSound(state, 'laser', shooter.team === 'player' ? 0.55 : 0.38);
      }
    }

    function finishGame(state, outcome, reason) {
      if (state.phase === 'gameover') return;
      state.phase = 'gameover';
      state.outcome = outcome;
      state.bestScore = Math.max(state.bestScore, Math.round(state.score));
      state.endSummary = {
        outcome,
        reason,
        score: Math.round(state.score),
        bestScore: state.bestScore,
        elapsedSec: Number(state.elapsed.toFixed(1)),
        hostilesCleared: state.hostilesCleared,
        rulesTriggered: state.totalRuleFires,
      };
      addSound(state, outcome === 'victory' ? 'win' : 'lose', 0.85);
    }

    function executeRuleGraphEvent(state, trigger, subject, target) {
      const triggerMap = state.ruleIndex.byTriggerAndTag[trigger];
      if (!triggerMap || triggerMap.size === 0) return;

      ruleBucketsScratch.length = 0;

      const k0 = subject.team;
      const b0 = triggerMap.get(k0);
      if (b0) ruleBucketsScratch.push(b0);

      const k1 = subject.archetypeId;
      if (k1 !== k0) {
        const b1 = triggerMap.get(k1);
        if (b1) ruleBucketsScratch.push(b1);
      }

      if (k0 !== 'any' && k1 !== 'any') {
        const bAny = triggerMap.get('any');
        if (bAny) ruleBucketsScratch.push(bAny);
      }

      if (trigger === 'ON_COLLIDE' && target !== null) {
        const k2 = target.team;
        if (k2 !== k0 && k2 !== k1 && k2 !== 'any') {
          const b2 = triggerMap.get(k2);
          if (b2) ruleBucketsScratch.push(b2);
        }
        const k3 = target.archetypeId;
        if (k3 !== k0 && k3 !== k1 && k3 !== k2 && k3 !== 'any') {
          const b3 = triggerMap.get(k3);
          if (b3) ruleBucketsScratch.push(b3);
        }
      }

      const bucketCount = ruleBucketsScratch.length;
      if (bucketCount === 0) return;

      let candidates;
      if (bucketCount === 1) {
        candidates = ruleBucketsScratch[0];
      } else {
        ruleCandidatesScratch.length = 0;
        for (let bi = 0; bi < bucketCount; bi++) {
          const bucket = ruleBucketsScratch[bi];
          for (let ri = 0; ri < bucket.length; ri++) {
            ruleCandidatesScratch.push(bucket[ri]);
          }
        }
        ruleCandidatesScratch.sort((a, b) => a.order - b.order);
        candidates = ruleCandidatesScratch;
      }

      for (let ci = 0; ci < candidates.length; ci++) {
        const rule = candidates[ci].rule;

        let sub = subject;
        let tar = target;

        const directMatch =
          matchesTag(sub, rule.subjectTag) && matchesTag(tar, rule.targetTag);
        const swappedMatch =
          trigger === 'ON_COLLIDE' &&
          tar !== null &&
          matchesTag(tar, rule.subjectTag) &&
          matchesTag(sub, rule.targetTag);

        if (!directMatch && !swappedMatch) continue;
        if (swappedMatch && tar) {
          sub = tar;
          tar = subject;
        }

        state.ruleFireCounts[rule.id] = (state.ruleFireCounts[rule.id] ?? 0) + 1;
        state.totalRuleFires += 1;

        const victim =
          rule.effect === 'DAMAGE'
            ? sub.team === 'projectile' && tar
              ? tar
              : tar && (tar.team === 'hazard' || tar.team === 'enemy') && sub.team === 'player'
                ? sub
                : tar ?? sub
            : tar ?? sub;

        switch (rule.effect) {
          case 'DAMAGE': {
            if (victim.invulnTimer > 0 || victim.koTimer > 0) break;
            victim.hp = Math.max(0, victim.hp - rule.amount);
            victim.hitFlashTimer = 0.08;
            if (victim.team === 'player') {
              victim.invulnTimer = 0.55;
              state.trauma = Math.min(1, state.trauma + 0.45);
              state.hitstop = Math.max(state.hitstop, 0.035);
            } else {
              state.hitstop = Math.max(state.hitstop, 0.02);
            }
            if (sub.team === 'projectile') sub.hp = 0;
            if (tar?.team === 'hazard') tar.hp = 0;
            const vArch = state.archetypeMap.get(victim.archetypeId);
            addBurst(
              state,
              victim.x,
              victim.y + victim.height * 0.5,
              victim.z,
              vArch?.accentColor ?? '#f8fafc',
              8,
              6
            );
            addSound(state, 'hit', 0.65);
            break;
          }
          case 'SCORE': {
            const gained = Math.round(rule.amount * (1 + (state.combo - 1) * 0.15));
            state.score += gained;
            state.bestScore = Math.max(state.bestScore, state.score);
            state.combo = Math.min(8, state.combo + 1);
            state.comboTimer = 4.0;
            break;
          }
          case 'HEAL': {
            const player = sub.team === 'player' ? sub : tar?.team === 'player' ? tar : getPlayerEntity(state);
            if (player) {
              player.hp = Math.min(player.maxHp, player.hp + rule.amount);
              addSound(state, 'pickup', 0.7);
              addBurst(state, player.x, player.y + 0.8, player.z, '#34d399', 10, 5);
            }
            if (tar?.team === 'pickup') tar.hp = 0;
            else if (sub.team === 'pickup') sub.hp = 0;
            break;
          }
          case 'BOUNCE_IMPULSE': {
            if (tar) {
              const dx = sub.x - tar.x;
              const dz = sub.z - tar.z;
              const d = Math.hypot(dx, dz) || 1;
              sub.vx += (dx / d) * rule.amount;
              sub.vz += (dz / d) * rule.amount;
              sub.vy = Math.max(sub.vy, rule.amount * 0.35);
            }
            break;
          }
          case 'DESTROY_SUBJECT': {
            sub.hp = 0;
            break;
          }
          case 'DESTROY_TARGET': {
            if (tar) {
              tar.hp = 0;
              if (tar.team === 'pickup') {
                const pArch = state.archetypeMap.get(tar.archetypeId);
                addSound(state, 'pickup', 0.65);
                addBurst(state, tar.x, tar.y + 0.6, tar.z, pArch?.primaryColor ?? '#fde047', 10, 5);
              }
            }
            break;
          }
          case 'SPAWN_BURST': {
            addBurst(state, sub.x, sub.y + 0.6, sub.z, state.genome.world.accentColor, 14, 9);
            break;
          }
          case 'WIN_MATCH': {
            state.score += rule.amount;
            finishGame(state, 'victory', 'Reached ' + (tar?.archetypeId ?? 'Objective') + '!');
            break;
          }
        }

        if (rule.spawnArchetypeId !== 'none') {
          const dropArch = state.archetypeMap.get(rule.spawnArchetypeId);
          if (dropArch && state.entities.length < 110) {
            state.entities.push(
              makeEntity(state, dropArch, sub.x, Math.max(0.4, sub.y), sub.z, 0)
            );
          }
        }
      }
    }

    function stepSim(state, rawDt, input = IDLE_INPUT, timeScale = 1.0) {
      state.bursts.length = 0;
      state.sounds.length = 0;

      if (state.phase !== 'playing') return;

      const clampedDt = Math.min(Math.max(rawDt, 0), 0.05);
      state.trauma = Math.max(0, state.trauma - clampedDt * 1.8);

      if (state.hitstop > 0) {
        state.hitstop = Math.max(0, state.hitstop - clampedDt);
        return;
      }

      const dt = clampedDt * clamp(timeScale, 0.2, 2.0);
      if (dt <= 0) return;

      state.elapsed += dt;
      state.timeRemaining = Math.max(0, state.timeRemaining - dt);
      if (state.comboTimer > 0) {
        state.comboTimer -= dt;
        if (state.comboTimer <= 0) state.combo = 1;
      }

      const world = state.genome.world;
      const player = getPlayerEntity(state);

      // Wave respawners
      for (const sp of state.genome.spawners) {
        if (sp.respawnSec <= 0) continue;
        const rem = (state.spawnerTimers[sp.id] ?? sp.respawnSec) - dt;
        if (rem <= 0) {
          let liveOfArch = 0;
          for (let i = 0; i < state.entities.length; i++) {
            const e = state.entities[i];
            if (e.archetypeId === sp.archetypeId && e.koTimer <= 0) {
              liveOfArch += 1;
            }
          }
          if (liveOfArch < sp.count && state.entities.length < 95) {
            spawnFromDirective(state, sp, 1);
          }
          state.spawnerTimers[sp.id] = sp.respawnSec;
        } else {
          state.spawnerTimers[sp.id] = rem;
        }
      }

      // Static platforms scratch (only needed for sky_islands) + crowd attack token count
      const isSkyIslands = world.spaceType === 'sky_islands';
      staticSolidsScratch.length = 0;
      let activeEnemyTelegraphs = 0;
      for (let i = 0; i < state.entities.length; i++) {
        const e = state.entities[i];
        if (e.team === 'enemy' && e.telegraphTimer > 0) {
          activeEnemyTelegraphs += 1;
        }
        if (isSkyIslands && e.koTimer <= 0) {
          const a = state.archetypeMap.get(e.archetypeId);
          if (a?.body === 'static') {
            staticSolidsScratch.push(e);
          }
        }
      }

      // 1. Update controllers, AI brains & integrate kinematics
      for (const entity of state.entities) {
        const arch = state.archetypeMap.get(entity.archetypeId);
        if (!arch) continue;

        if (entity.hitFlashTimer > 0) entity.hitFlashTimer = Math.max(0, entity.hitFlashTimer - dt);
        if (entity.invulnTimer > 0) entity.invulnTimer = Math.max(0, entity.invulnTimer - dt);
        if (entity.weaponCooldown > 0) entity.weaponCooldown = Math.max(0, entity.weaponCooldown - dt);
        if (entity.dashCooldown > 0) entity.dashCooldown = Math.max(0, entity.dashCooldown - dt);
        entity.squashY += (1 - entity.squashY) * Math.min(1, dt * 14);

        // KO transition (0.26s topple before removal)
        if (entity.koTimer > 0) {
          entity.koTimer -= dt;
          entity.roll += dt * 7;
          entity.y -= dt * 1.5;
          continue;
        }

        if (entity.ttl > 0) {
          entity.ttl -= dt;
          if (entity.ttl <= 0) {
            entity.hp = 0;
            continue;
          }
        }

        // Idle crystal / gate spin
        if (arch.team === 'pickup' || arch.team === 'goal') {
          entity.yaw += dt * 1.8;
          continue;
        }

        // PLAYER CONTROLLERS
        if (entity.team === 'player') {
          let mx = input.moveX;
          let mz = input.moveZ;
          let fireNow = input.jumpOrFireHeld || input.fireSecondaryHeld;
          let jumpJust = input.jumpOrFireJustPressed;
          let boost = input.boostHeld;
          let dash = input.dashJustPressed;

          if (state.aiDemoMode) {
            const target =
              state.entities.find((e) => e.team === 'enemy' && e.koTimer <= 0) ??
              state.entities.find((e) => (e.team === 'pickup' || e.team === 'goal') && e.koTimer <= 0);
            if (target) {
              const dx = target.x - entity.x;
              const dz = target.z - entity.z;
              const desiredYaw = Math.atan2(dz, dx);
              const diff = normalizeAngle(desiredYaw - entity.yaw);
              mx = clamp(diff * 1.4, -1, 1);
              mz = 0.85;
              fireNow = arch.controller !== 'platformer_jump' && Math.abs(diff) < 0.55;
              jumpJust = arch.controller === 'platformer_jump' && entity.grounded && Math.hypot(dx, dz) > 3;
            }
          }

          if (boost && state.playerEnergy > 4) {
            state.playerEnergy = Math.max(0, state.playerEnergy - 28 * dt);
          } else {
            state.playerEnergy = Math.min(100, state.playerEnergy + 18 * dt);
            boost = false;
          }

          if (arch.controller === 'flight_3d') {
            entity.yaw = normalizeAngle(entity.yaw + mx * 2.35 * dt);
            entity.pitch = clamp(entity.pitch + mz * 1.55 * dt, -0.72, 0.72);
            entity.pitch *= Math.exp(-1.4 * dt);
            entity.roll += (-mx * 0.68 - entity.roll) * Math.min(1, dt * 8);

            const boostMult = boost ? arch.jumpOrBoost : 1.0;
            const thrust = arch.speed * boostMult;
            const cosP = Math.cos(entity.pitch);
            const dirX = Math.cos(entity.yaw) * cosP;
            const dirY = Math.sin(entity.pitch);
            const dirZ = Math.sin(entity.yaw) * cosP;

            entity.vx += (dirX * thrust - entity.vx) * Math.min(1, dt * 3.8);
            entity.vy += (dirY * thrust - entity.vy) * Math.min(1, dt * 3.8);
            entity.vz += (dirZ * thrust - entity.vz) * Math.min(1, dt * 3.8);

            if (dash && entity.dashCooldown <= 0) {
              const sideX = -Math.sin(entity.yaw);
              const sideZ = Math.cos(entity.yaw);
              const sign = mx >= 0 ? 1 : -1;
              entity.vx += sideX * sign * 18;
              entity.vz += sideZ * sign * 18;
              entity.roll = -sign * 1.25;
              entity.invulnTimer = 0.35;
              entity.dashCooldown = 1.1;
              addSound(state, 'boost', 0.7);
            }

            if (fireNow && entity.weaponCooldown <= 0 && arch.weapon !== 'none') {
              fireWeaponProjectile(state, entity, arch, dirX, dirY, dirZ);
            }
          } else if (arch.controller === 'platformer_jump') {
            if (entity.grounded) {
              entity.coyoteTimer = 0.11;
            } else {
              entity.coyoteTimer = Math.max(0, entity.coyoteTimer - dt);
            }

            if (jumpJust) {
              entity.jumpBufferTimer = 0.13;
            } else {
              entity.jumpBufferTimer = Math.max(0, entity.jumpBufferTimer - dt);
            }

            const wishX = mx;
            const wishZ = -mz;
            const mag = Math.hypot(wishX, wishZ);
            if (mag > 0.08) {
              const nx = wishX / Math.max(1, mag);
              const nz = wishZ / Math.max(1, mag);
              entity.vx += (nx * arch.speed - entity.vx) * Math.min(1, dt * 11);
              entity.vz += (nz * arch.speed - entity.vz) * Math.min(1, dt * 11);
              const targetYaw = Math.atan2(nz, nx);
              entity.yaw = normalizeAngle(
                entity.yaw + normalizeAngle(targetYaw - entity.yaw) * Math.min(1, dt * 14)
              );
            } else {
              entity.vx *= Math.exp(-10 * dt);
              entity.vz *= Math.exp(-10 * dt);
            }

            if (entity.jumpBufferTimer > 0 && entity.coyoteTimer > 0) {
              entity.vy = arch.jumpOrBoost;
              entity.grounded = false;
              entity.coyoteTimer = 0;
              entity.jumpBufferTimer = 0;
              entity.squashY = 1.24;
              addSound(state, 'jump', 0.65);
              addBurst(state, entity.x, entity.y, entity.z, '#e2e8f0', 5, 3.5);
            }

            if (input.jumpOrFireJustReleased && entity.vy > 0) {
              entity.vy *= 0.48;
            }

            if ((dash || boost) && entity.dashCooldown <= 0) {
              const fx = Math.cos(entity.yaw);
              const fz = Math.sin(entity.yaw);
              entity.vx = fx * arch.speed * 1.85;
              entity.vz = fz * arch.speed * 1.85;
              entity.vy = Math.max(entity.vy, 2.2);
              entity.dashCooldown = 0.85;
              entity.squashY = 0.82;
              addSound(state, 'boost', 0.65);
              addBurst(state, entity.x, entity.y + 0.6, entity.z, arch.accentColor, 7, 5);
            }

            if (input.fireSecondaryHeld && entity.weaponCooldown <= 0 && arch.weapon !== 'none') {
              fireWeaponProjectile(
                state,
                entity,
                arch,
                Math.cos(entity.yaw),
                0,
                Math.sin(entity.yaw)
              );
            }
          } else if (arch.controller === 'top_twin_stick') {
            const wishX = mx;
            const wishZ = -mz;
            const mag = Math.hypot(wishX, wishZ);
            const mult = boost ? arch.jumpOrBoost : 1.0;
            if (mag > 0.08) {
              const nx = wishX / Math.max(1, mag);
              const nz = wishZ / Math.max(1, mag);
              entity.vx += (nx * arch.speed * mult - entity.vx) * Math.min(1, dt * 12);
              entity.vz += (nz * arch.speed * mult - entity.vz) * Math.min(1, dt * 12);
            } else {
              entity.vx *= Math.exp(-11 * dt);
              entity.vz *= Math.exp(-11 * dt);
            }

            if (input.aimWorldX !== null && input.aimWorldZ !== null) {
              entity.yaw = Math.atan2(
                input.aimWorldZ - entity.z,
                input.aimWorldX - entity.x
              );
            } else if (mag > 0.08) {
              entity.yaw = Math.atan2(wishZ, wishX);
            }

            if (dash && entity.dashCooldown <= 0) {
              const dx = mag > 0.1 ? wishX / mag : Math.cos(entity.yaw);
              const dz = mag > 0.1 ? wishZ / mag : Math.sin(entity.yaw);
              entity.vx = dx * arch.speed * 2.1;
              entity.vz = dz * arch.speed * 2.1;
              entity.invulnTimer = 0.3;
              entity.dashCooldown = 0.9;
              addSound(state, 'boost', 0.65);
            }

            if (fireNow && entity.weaponCooldown <= 0 && arch.weapon !== 'none') {
              fireWeaponProjectile(
                state,
                entity,
                arch,
                Math.cos(entity.yaw),
                0,
                Math.sin(entity.yaw)
              );
            }
          } else if (arch.controller === 'hover_thrust') {
            const boostMult = boost ? arch.jumpOrBoost : 1.0;
            const forwardThrottle = clamp(0.65 + mz * 0.45, 0.25, 1.25);
            const targetVz = -arch.speed * forwardThrottle * boostMult;
            const targetVx = mx * arch.speed * 0.78;
            entity.vx += (targetVx - entity.vx) * Math.min(1, dt * 7.5);
            entity.vz += (targetVz - entity.vz) * Math.min(1, dt * 4.5);
            entity.yaw = Math.atan2(entity.vz, entity.vx);
            entity.roll += (-mx * 0.52 - entity.roll) * Math.min(1, dt * 9);

            if (fireNow && entity.weaponCooldown <= 0 && arch.weapon !== 'none') {
              fireWeaponProjectile(
                state,
                entity,
                arch,
                Math.cos(entity.yaw),
                0,
                Math.sin(entity.yaw)
              );
            }
          }
        } else if (arch.aiBrain !== 'none' && player) {
          // DISTINCT ENEMY AI POLICIES + TELEGRAPHING ATTACK POOL
          const dx = player.x - entity.x;
          const dy = player.y - entity.y;
          const dz = player.z - entity.z;
          const dist2D = Math.hypot(dx, dz) || 1;
          const dist3D = Math.hypot(dx, dy, dz) || 1;

          if (arch.aiBrain === 'chaser') {
            const nx = dx / dist2D;
            const nz = dz / dist2D;
            entity.vx += (nx * arch.speed - entity.vx) * Math.min(1, dt * 5);
            entity.vz += (nz * arch.speed - entity.vz) * Math.min(1, dt * 5);
            entity.yaw = Math.atan2(nz, nx);
          } else if (arch.aiBrain === 'orbiter_kiter') {
            const desiredDist = world.spaceType === 'void_space' ? 22 : 13;
            const radial = clamp((dist2D - desiredDist) * 0.18, -0.8, 0.9);
            const tangSign = entity.uid % 2 === 0 ? 1 : -1;
            const nx = dx / dist2D;
            const nz = dz / dist2D;
            const moveX = nx * radial - nz * tangSign * 0.85;
            const moveZ = nz * radial + nx * tangSign * 0.85;
            const mLen = Math.hypot(moveX, moveZ) || 1;
            entity.vx += ((moveX / mLen) * arch.speed - entity.vx) * Math.min(1, dt * 4);
            entity.vz += ((moveZ / mLen) * arch.speed - entity.vz) * Math.min(1, dt * 4);
            if (world.spaceType === 'void_space') {
              const targetY = player.y + Math.sin(state.elapsed * 1.4 + entity.aiPhase) * 5;
              entity.vy += (clamp(targetY - entity.y, -1, 1) * arch.speed * 0.45 - entity.vy) * dt * 3;
            }
            entity.yaw = Math.atan2(dz, dx);
            entity.roll = tangSign * 0.35;
          } else if (arch.aiBrain === 'patrol_sweeper') {
            const phase = state.elapsed * 1.35 + entity.aiPhase;
            const targetX = entity.spawnOriginX + Math.sin(phase) * 7.5;
            const targetZ = entity.spawnOriginZ + Math.cos(phase * 0.7) * 3.5;
            entity.vx = (targetX - entity.x) * 2.4;
            entity.vz = (targetZ - entity.z) * 2.4;
            entity.yaw = Math.atan2(entity.vz, entity.vx);
          } else if (arch.aiBrain === 'turret_sniper') {
            entity.yaw = Math.atan2(dz, dx);
          } else if (arch.aiBrain === 'homing_seeker') {
            entity.vx += ((dx / dist3D) * arch.speed - entity.vx) * Math.min(1, dt * 3.5);
            entity.vy += ((dy / dist3D) * arch.speed - entity.vy) * Math.min(1, dt * 3.5);
            entity.vz += ((dz / dist3D) * arch.speed - entity.vz) * Math.min(1, dt * 3.5);
            entity.yaw = Math.atan2(dz, dx);
          }

          if (arch.body === 'static' || arch.speed === 0) {
            entity.vx = 0;
            entity.vy = 0;
            entity.vz = 0;
          }

          // Telegraphing ranged attack with crowd token cap
          if (arch.weapon !== 'none' && dist3D < 52) {
            if (entity.telegraphTimer > 0) {
              entity.telegraphTimer -= dt;
              if (entity.telegraphTimer <= 0) {
                const tx = entity.telegraphTargetX - entity.x;
                const ty = entity.telegraphTargetY - entity.y;
                const tz = entity.telegraphTargetZ - entity.z;
                fireWeaponProjectile(state, entity, arch, tx, ty, tz);
              }
            } else if (entity.weaponCooldown <= 0 && activeEnemyTelegraphs < 3) {
              entity.telegraphTimer = arch.weapon === 'heavy_cannon' ? 0.55 : 0.32;
              entity.telegraphTargetX = player.x + player.vx * 0.22;
              entity.telegraphTargetY = player.y + player.height * 0.35;
              entity.telegraphTargetZ = player.z + player.vz * 0.22;
              activeEnemyTelegraphs += 1;
              if (arch.weapon === 'heavy_cannon') {
                addSound(state, 'telegraph', 0.35);
              }
            }
          }
        }

        // Gravity & spatial integration
        if (arch.body !== 'static' && arch.body !== 'trigger') {
          if (arch.useGravity && world.gravity > 0) {
            entity.vy -= world.gravity * dt;
          }
          if (arch.drag > 0 && arch.body === 'dynamic' && entity.team !== 'player') {
            const damp = Math.exp(-arch.drag * 0.35 * dt);
            entity.vx *= damp;
            entity.vz *= damp;
          }

          const prevY = entity.y;
          entity.x += entity.vx * dt;
          entity.y += entity.vy * dt;
          entity.z += entity.vz * dt;

          const speedHoriz = Math.hypot(entity.vx, entity.vz);
          entity.gaitPhase += speedHoriz * dt * 1.15;

          // Ground / platform resolution
          let landed = false;
          if (world.spaceType === 'sky_islands') {
            for (let si = 0; si < staticSolidsScratch.length; si++) {
              const pad = staticSolidsScratch[si];
              if (pad.uid === entity.uid) continue;
              const padTop = pad.y + pad.height * 0.5;
              const horizDist = Math.hypot(entity.x - pad.x, entity.z - pad.z);
              if (
                horizDist <= pad.radius + entity.radius * 0.55 &&
                prevY >= padTop - 0.35 &&
                entity.y <= padTop &&
                entity.vy <= 0
              ) {
                if (!entity.grounded && entity.vy < -3.5) {
                  entity.squashY = 0.76;
                }
                entity.y = padTop;
                entity.vy = 0;
                landed = true;
                break;
              }
            }

            if (entity.y < -9 && entity.team === 'player') {
              entity.hp = Math.max(0, entity.hp - 25);
              state.trauma = 0.5;
              addSound(state, 'hit', 0.7);
              if (entity.hp > 0) {
                entity.x = entity.spawnOriginX;
                entity.y = entity.spawnOriginY + 1.5;
                entity.z = entity.spawnOriginZ;
                entity.vx = 0;
                entity.vy = 0;
                entity.vz = 0;
                entity.invulnTimer = 1.0;
              }
            }
          } else if (world.spaceType !== 'void_space') {
            const floorY = world.spaceType === 'canyon_corridor' && entity.team === 'player' ? 0.85 : 0;
            if (entity.y <= floorY) {
              if (!entity.grounded && entity.vy < -3.5) {
                entity.squashY = 0.8;
              }
              entity.y = floorY;
              entity.vy = 0;
              landed = true;
            }
          }
          entity.grounded = landed;

          // World boundary containment (for dynamic non-projectile actors)
          if (entity.team !== 'projectile' && entity.team !== 'hazard') {
            if (Math.abs(entity.x) > world.boundX) {
              entity.x = Math.sign(entity.x) * world.boundX;
              entity.vx *= -0.5;
            }
            if (Math.abs(entity.z) > world.boundZ) {
              entity.z = Math.sign(entity.z) * world.boundZ;
              entity.vz *= -0.5;
            }
            if (world.spaceType === 'void_space' && Math.abs(entity.y) > world.boundY) {
              entity.y = Math.sign(entity.y) * world.boundY;
              entity.vy *= -0.5;
            }
          }
        }
      }

      // 2. Pairwise Collision Detection & ON_COLLIDE Behavior Graph Execution (XZ spatial hash broadphase)
      const n = state.entities.length;
      if (n >= 2) {
        liveArchsScratch.length = n;
        for (let i = 0; i < n; i++) {
          const e = state.entities[i];
          liveArchsScratch[i] =
            e.hp > 0 && e.koTimer <= 0
              ? state.archetypeMap.get(e.archetypeId)
              : undefined;
        }

        for (let k = 0; k < activeCellKeysScratch.length; k++) {
          const bucket = spatialGrid.get(activeCellKeysScratch[k]);
          if (bucket) bucket.length = 0;
        }
        activeCellKeysScratch.length = 0;
        if (spatialGrid.size > 4096) {
          spatialGrid.clear();
        }

        const invCellSize = 1 / SPATIAL_CELL_SIZE;

        for (let i = 0; i < n; i++) {
          if (!liveArchsScratch[i]) continue;
          const e = state.entities[i];
          const minCx = Math.floor((e.x - e.radius) * invCellSize);
          const maxCx = Math.floor((e.x + e.radius) * invCellSize);
          const minCz = Math.floor((e.z - e.radius) * invCellSize);
          const maxCz = Math.floor((e.z + e.radius) * invCellSize);

          for (let cx = minCx; cx <= maxCx; cx++) {
            const cxBits = (cx & 0xffff) << 16;
            for (let cz = minCz; cz <= maxCz; cz++) {
              const cellKey = cxBits | (cz & 0xffff);
              let bucket = spatialGrid.get(cellKey);
              if (!bucket) {
                bucket = [];
                spatialGrid.set(cellKey, bucket);
              }
              if (bucket.length === 0) {
                activeCellKeysScratch.push(cellKey);
              }
              bucket.push(i);
            }
          }
        }

        seenPairsScratch.clear();
        candidatePairsScratch.length = 0;

        for (let i = 0; i < n; i++) {
          const archI = liveArchsScratch[i];
          if (!archI || archI.body === 'static') continue;
          const e = state.entities[i];
          const minCx = Math.floor((e.x - e.radius) * invCellSize);
          const maxCx = Math.floor((e.x + e.radius) * invCellSize);
          const minCz = Math.floor((e.z - e.radius) * invCellSize);
          const maxCz = Math.floor((e.z + e.radius) * invCellSize);

          for (let cx = minCx; cx <= maxCx; cx++) {
            const cxBits = (cx & 0xffff) << 16;
            for (let cz = minCz; cz <= maxCz; cz++) {
              const bucket = spatialGrid.get(cxBits | (cz & 0xffff));
              if (!bucket) continue;
              for (let bi = 0; bi < bucket.length; bi++) {
                const j = bucket[bi];
                if (j === i) continue;
                const archJ = liveArchsScratch[j];
                if (archJ.body !== 'static' && j < i) continue;
                const lo = i < j ? i : j;
                const hi = i < j ? j : i;
                const a = state.entities[lo];
                const b = state.entities[hi];
                if (
                  a.team === b.team &&
                  (a.team === 'projectile' || a.team === 'hazard')
                ) {
                  continue;
                }
                const pairKey = lo * n + hi;
                if (!seenPairsScratch.has(pairKey)) {
                  seenPairsScratch.add(pairKey);
                  candidatePairsScratch.push(pairKey);
                }
              }
            }
          }
        }

        if (candidatePairsScratch.length > 1) {
          candidatePairsScratch.sort((p1, p2) => p1 - p2);
        }

        for (let p = 0; p < candidatePairsScratch.length; p++) {
          const pairKey = candidatePairsScratch[p];
          const i = Math.floor(pairKey / n);
          const j = pairKey - i * n;
          const a = state.entities[i];
          const b = state.entities[j];
          if (a.hp <= 0 || a.koTimer > 0 || b.hp <= 0 || b.koTimer > 0) continue;
          const archA = liveArchsScratch[i];
          const archB = liveArchsScratch[j];

          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const minR = a.radius + b.radius;
          if (dx * dx + dz * dz > minR * minR) continue;

          const aCenterY = a.y + a.height * 0.5;
          const bCenterY = b.y + b.height * 0.5;
          if (Math.abs(aCenterY - bCenterY) > (a.height + b.height) * 0.65) continue;

          const isTriggerPair =
            archA.body === 'trigger' ||
            archB.body === 'trigger' ||
            a.team === 'projectile' ||
            b.team === 'projectile' ||
            a.team === 'hazard' ||
            b.team === 'hazard';

          if (!isTriggerPair && !(world.spaceType === 'sky_islands' && (archA.silhouette === 'floating_pad' || archB.silhouette === 'floating_pad'))) {
            const dist = Math.hypot(dx, dz) || 0.001;
            const overlap = minR - dist;
            if (overlap > 0) {
              const nx = dx / dist;
              const nz = dz / dist;
              if (archA.body === 'static') {
                b.x += nx * overlap;
                b.z += nz * overlap;
              } else if (archB.body === 'static') {
                a.x -= nx * overlap;
                a.z -= nz * overlap;
              } else {
                a.x -= nx * overlap * 0.5;
                a.z -= nz * overlap * 0.5;
                b.x += nx * overlap * 0.5;
                b.z += nz * overlap * 0.5;
              }
            }
          }

          executeRuleGraphEvent(state, 'ON_COLLIDE', a, b);
        }
      }

      // 3. ON_TIMER rules
      const onTimerRules = state.ruleIndex.onTimerRules;
      for (let ri = 0; ri < onTimerRules.length; ri++) {
        const rule = onTimerRules[ri];
        const interval = Math.max(0.5, rule.amount > 0 ? 2.5 : 2.0);
        const acc = (state.timerRuleAccum[rule.id] ?? 0) + dt;
        if (acc >= interval) {
          state.timerRuleAccum[rule.id] = 0;
          const p = getPlayerEntity(state);
          if (p) executeRuleGraphEvent(state, 'ON_TIMER', p, null);
        } else {
          state.timerRuleAccum[rule.id] = acc;
        }
      }

      // 4. Process Defeated Entities -> ON_DESTROY rules + KO transition
      for (const entity of state.entities) {
        if (entity.hp <= 0 && entity.koTimer <= 0) {
          if (entity.team === 'player') {
            finishGame(state, 'defeat', 'Hull / Vitality Depleted');
            return;
          }

          if (entity.team === 'enemy' || entity.team === 'neutral') {
            executeRuleGraphEvent(state, 'ON_DESTROY', entity, null);
            if (entity.team === 'enemy') {
              state.hostilesCleared += 1;
              state.trauma = Math.min(1, state.trauma + 0.22);
              addSound(state, 'explosion', 0.65);
              const eArch = state.archetypeMap.get(entity.archetypeId);
              addBurst(
                state,
                entity.x,
                entity.y + entity.height * 0.5,
                entity.z,
                eArch?.primaryColor ?? '#fb7185',
                16,
                9
              );
              entity.koTimer = 0.26;
              continue;
            }
          }
          entity.koTimer = -1;
        }
      }

      // In-place compaction to remove dead entities without allocating a new array
      const entities = state.entities;
      let writeIdx = 0;
      for (let i = 0; i < entities.length; i++) {
        const e = entities[i];
        if (!(e.hp <= 0 && e.koTimer <= 0)) {
          if (writeIdx !== i) {
            entities[writeIdx] = e;
          }
          writeIdx += 1;
        }
      }
      entities.length = writeIdx;

      // 5. Evaluate Universal Win / Loss Rules
      if (state.phase === 'playing') {
        if (world.winRule === 'score_target' && state.score >= world.winTarget) {
          finishGame(state, 'victory', 'Target Score ' + world.winTarget + ' Reached!');
        } else if (
          world.winRule === 'clear_hostiles' &&
          state.hostilesCleared >= world.winTarget
        ) {
          finishGame(state, 'victory', 'Cleared ' + state.hostilesCleared + ' Hostiles!');
        } else if (state.timeRemaining <= 0) {
          if (world.winRule === 'survive_timer') {
            finishGame(state, 'victory', 'Survived Full Sector Timer!');
          } else {
            finishGame(state, 'defeat', 'Time Expired Before Objective');
          }
        }
      }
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

    let sim = createSimState(GENOME, 'title', 0);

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
      sim = createSimState(GENOME, nextPhase, sim.bestScore);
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
      if ((sim.phase === 'title' || sim.phase === 'gameover') && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        if (sim.phase === 'gameover') spawnWorld('playing');
        else setPhase('playing');
        return;
      }
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (sim.phase === 'playing') setPhase('paused');
        else if (sim.phase === 'paused') setPhase('playing');
        return;
      }
      if (e.code === 'KeyR' && (sim.phase === 'playing' || sim.phase === 'gameover')) {
        spawnWorld('playing');
        return;
      }
      if (e.code === 'Space' && !keys.has('Space')) {
        jumpJustPressed = true;
      }
      if (e.code === 'KeyE' && !keys.has('KeyE')) {
        dashJustPressed = true;
      }
      if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        e.preventDefault();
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
      const now = performance.now();
      const input = overrideInput ?? readLiveInput();
      const prevPhase = sim.phase;
      stepSim(sim, dt, input, 1.0);
      if (sim.phase !== prevPhase) {
        syncPhaseUi();
      } else {
        updateHud();
      }
      syncMeshes(now);

      const player = getPlayerEntity(sim);
      const damp = 1 - Math.exp(-7.5 * dt);
      if (sim.phase === 'title') {
        titleOrbitAngle += dt * 0.24;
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
        camLookCurrent.lerp(lookDesired, 1 - Math.exp(-11 * dt));
        camera.lookAt(camLookCurrent);
      }

      renderer.render(scene, camera);
    }

    function tick() {
      const dt = Math.min(clock.getDelta(), 0.05);
      advanceFrame(dt);
      requestAnimationFrame(tick);
    }

    window.__LOOM_ECS_RUNTIME__ = {
      getState: () => sim,
      getPlayer: () => getPlayerEntity(sim),
      step: (dt, input, timeScale = 1.0) => {
        const prevPhase = sim.phase;
        stepSim(sim, dt, input ?? readLiveInput(), timeScale);
        if (sim.phase !== prevPhase) syncPhaseUi();
        else updateHud();
        syncMeshes(performance.now());
      },
      advanceFrame,
      reset: (nextPhase = 'playing') => spawnWorld(nextPhase),
      setPhase,
    };

    if (new URLSearchParams(window.location.search).get('autostart') === '1') {
      setPhase('playing');
    }
    requestAnimationFrame(tick);
    }

    boot();
  </script>
</body>
</html>`;
}
