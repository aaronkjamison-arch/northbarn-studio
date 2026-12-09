import { encodeEcsWire, sanitizeEcsGenome, type EcsGameGenome } from './ecsWire';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeHtmlComment(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Compiles any Loom3D Universal ECS-Wire 3D game genome into a standalone,
 * zero-build-step, single-file HTML5 3D WebGL game ready to host on any domain
 * or open directly in a browser.
 */
export function buildStandalonePlayable3DGameHtml(rawGenome: EcsGameGenome): string {
  const genome = sanitizeEcsGenome(rawGenome);
  const ecsWireComment = escapeHtmlComment(encodeEcsWire(genome));
  const serializedGenome = JSON.stringify(genome).replace(/</g, '\\u003c');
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
  Compiled by Loom3D Universal 3D ECS Engine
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
      "three": "https://unpkg.com/three@0.170.0/build/three.module.js",
      "three/addons/": "https://unpkg.com/three@0.170.0/examples/jsm/"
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
    const mount = document.getElementById('canvas-mount');

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const renderer = new THREE.WebGLRenderer({ antialias: !isSoftwareGl, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(GENOME.world.skyColor || '#080d18');
    scene.fog = new THREE.FogExp2(GENOME.world.skyColor || '#080d18', 0.008);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.9);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
    sun.position.set(24, 42, 18);
    scene.add(sun);

    const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 420);
    camera.position.set(0, 14, 24);

    if (GENOME.world.spaceType !== 'void_space') {
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(GENOME.world.boundX * 3, GENOME.world.boundZ * 3),
        new THREE.MeshStandardMaterial({ color: GENOME.world.groundColor || '#162032', roughness: 0.85, metalness: 0.1 })
      );
      floor.rotation.x = -Math.PI / 2;
      scene.add(floor);
      const grid = new THREE.GridHelper(GENOME.world.boundX * 2, 28, GENOME.world.accentColor, '#1e293b');
      grid.position.y = 0.03;
      scene.add(grid);
    }

    function buildCompositeActor(arch) {
      const g = new THREE.Group();
      const prim = new THREE.MeshStandardMaterial({ color: arch.primaryColor, roughness: 0.32, metalness: 0.68 });
      const acc = new THREE.MeshStandardMaterial({ color: arch.accentColor, emissive: arch.accentColor, emissiveIntensity: 0.35, roughness: 0.18, metalness: 0.4 });
      const matte = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.78, metalness: 0.2 });
      const r = Math.max(0.3, arch.radius);

      const core = new THREE.Mesh(new THREE.OctahedronGeometry(r, 1), prim);
      core.position.y = r;
      g.add(core);

      const wing = new THREE.Mesh(new THREE.BoxGeometry(r * 2.3, r * 0.24, r * 0.8), matte);
      wing.position.set(0, r * 0.95, 0);
      g.add(wing);

      const visor = new THREE.Mesh(new THREE.BoxGeometry(r * 0.75, r * 0.32, r * 0.9), acc);
      visor.position.set(0, r * 1.15, -r * 0.45);
      g.add(visor);
      return g;
    }

    let entities = [];
    let phase = 'title';
    let score = 0;
    let timeRemaining = GENOME.world.timeLimitSec || 90;
    let fireTimer = 0;
    const keys = new Set();

    function spawnWorld() {
      for (const e of entities) scene.remove(e.mesh);
      entities = [];
      score = 0;
      timeRemaining = GENOME.world.timeLimitSec || 90;

      for (const sp of GENOME.spawners) {
        const arch = GENOME.archetypes.find((a) => a.id === sp.archetypeId);
        if (!arch) continue;
        for (let i = 0; i < sp.count; i++) {
          const angle = (i / Math.max(1, sp.count)) * Math.PI * 2;
          const dist = sp.pattern === 'origin' ? 0 : Math.max(10, sp.spreadRadius * (0.55 + (i % 3) * 0.2));
          const x = sp.pattern === 'origin' ? 0 : Math.cos(angle) * dist;
          const z = sp.pattern === 'origin' ? 0 : Math.sin(angle) * dist;
          const y = sp.baseY || 0;
          const mesh = buildCompositeActor(arch);
          mesh.position.set(x, y, z);
          scene.add(mesh);
          entities.push({
            arch,
            team: arch.team,
            hp: arch.hp,
            maxHp: arch.hp,
            vx: 0,
            vy: 0,
            vz: 0,
            mesh,
            seed: i * 1.7,
          });
        }
      }
    }

    spawnWorld();

    const overlay = document.getElementById('modal-overlay');
    const hud = document.getElementById('playing-hud');
    const startBtn = document.getElementById('start-btn');
    const modalKicker = document.getElementById('modal-kicker');
    const modalTitle = document.getElementById('modal-title');
    const modalDesc = document.getElementById('modal-desc');

    function setPhase(next, titleText, descText) {
      phase = next;
      document.body.dataset.state = next === 'victory' ? 'gameover' : next;
      keys.clear();
      if (next === 'playing') {
        overlay.classList.add('hidden');
        hud.style.display = 'flex';
        startBtn.blur();
      } else {
        overlay.classList.remove('hidden');
        if (titleText) modalTitle.textContent = titleText;
        if (descText) modalDesc.textContent = descText;
        modalKicker.textContent = next === 'paused' ? 'PAUSED' : next === 'victory' ? 'STAGE CLEAR' : next === 'gameover' ? 'RUN ENDED' : GENOME.genre;
        startBtn.textContent = next === 'paused' ? 'Resume Game' : 'Play Again';
      }
    }

    startBtn.addEventListener('click', () => {
      if (phase === 'gameover' || phase === 'victory') spawnWorld();
      setPhase('playing');
    });

    window.addEventListener('keydown', (e) => {
      if ((phase === 'title' || phase === 'gameover' || phase === 'victory') && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        if (phase !== 'title') spawnWorld();
        setPhase('playing');
        return;
      }
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (phase === 'playing') setPhase('paused', 'Game Paused', 'Press Enter or click Resume to continue.');
        else if (phase === 'paused') setPhase('playing');
        return;
      }
      if (e.code === 'KeyR' && phase === 'playing') {
        spawnWorld();
        return;
      }
      keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => keys.delete(e.code));
    window.addEventListener('blur', () => keys.clear());
    window.addEventListener('resize', () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });

    const clock = new THREE.Clock();
    function tick() {
      const dt = Math.min(clock.getDelta(), 0.05);
      const player = entities.find((e) => e.team === 'player');

      if (phase === 'playing' && player) {
        timeRemaining = Math.max(0, timeRemaining - dt);
        const spd = player.arch.speed || 16;
        const ix = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
        const iz = (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0);
        player.vx = ix * spd;
        player.vz = iz * spd;
        if (GENOME.world.gravity > 0) {
          if ((keys.has('Space')) && player.mesh.position.y <= 0.05) {
            player.vy = player.arch.jumpOrBoost || 12;
          }
          player.vy -= GENOME.world.gravity * dt;
        } else {
          player.vy = ((keys.has('Space') ? 1 : 0) - (keys.has('ShiftLeft') ? 1 : 0)) * spd * 0.7;
        }

        player.mesh.position.x = THREE.MathUtils.clamp(player.mesh.position.x + player.vx * dt, -GENOME.world.boundX, GENOME.world.boundX);
        player.mesh.position.z = THREE.MathUtils.clamp(player.mesh.position.z + player.vz * dt, -GENOME.world.boundZ, GENOME.world.boundZ);
        player.mesh.position.y = Math.max(GENOME.world.spaceType === 'void_space' ? -GENOME.world.boundY : 0, player.mesh.position.y + player.vy * dt);
        if (player.mesh.position.y === 0 && player.vy < 0) player.vy = 0;
        if (ix !== 0 || iz !== 0) player.mesh.rotation.y = Math.atan2(-ix, -iz);

        fireTimer -= dt;
        if ((keys.has('KeyJ') || keys.has('KeyF')) && fireTimer <= 0) {
          fireTimer = player.arch.fireCooldown || 0.25;
          const projArch = GENOME.archetypes.find((a) => a.team === 'projectile') || {
            id: 'bolt', primaryColor: '#38bdf8', accentColor: '#f8fafc', radius: 0.35, hp: 1, speed: 34, team: 'projectile'
          };
          const bolt = buildCompositeActor(projArch);
          bolt.position.copy(player.mesh.position).add(new THREE.Vector3(0, 0.7, 0));
          const yaw = player.mesh.rotation.y;
          scene.add(bolt);
          entities.push({
            arch: projArch,
            team: 'projectile',
            hp: 1,
            maxHp: 1,
            vx: -Math.sin(yaw) * 34,
            vy: 0,
            vz: -Math.cos(yaw) * 34,
            ttl: 1.8,
            mesh: bolt,
            seed: 0,
          });
        }

        for (let i = entities.length - 1; i >= 0; i--) {
          const ent = entities[i];
          if (ent === player) continue;
          if (ent.team === 'projectile') {
            ent.mesh.position.x += ent.vx * dt;
            ent.mesh.position.z += ent.vz * dt;
            ent.ttl -= dt;
            if (ent.ttl <= 0) {
              scene.remove(ent.mesh);
              entities.splice(i, 1);
              continue;
            }
          } else if (ent.team === 'enemy') {
            const dx = player.mesh.position.x - ent.mesh.position.x;
            const dz = player.mesh.position.z - ent.mesh.position.z;
            const d = Math.hypot(dx, dz) || 1;
            const es = (ent.arch.speed || 8) * 0.75;
            if (ent.arch.aiBrain === 'orbiter_kiter') {
              ent.mesh.position.x += (-dz / d) * es * dt;
              ent.mesh.position.z += (dx / d) * es * dt;
            } else {
              ent.mesh.position.x += (dx / d) * es * dt;
              ent.mesh.position.z += (dz / d) * es * dt;
            }
            if (d < player.arch.radius + ent.arch.radius + 0.4) {
              player.hp = Math.max(0, player.hp - 18 * dt);
            }
          } else if (ent.team === 'pickup' || ent.team === 'goal') {
            ent.mesh.rotation.y += dt * 1.8;
            const d = player.mesh.position.distanceTo(ent.mesh.position);
            if (d < player.arch.radius + ent.arch.radius + 0.8) {
              score += ent.team === 'goal' ? 250 : 50;
              scene.remove(ent.mesh);
              entities.splice(i, 1);
              if (ent.team === 'goal') {
                setPhase('victory', 'Objective Reached!', 'Final Score: ' + score);
                break;
              }
              continue;
            }
          }

          if (ent.team === 'enemy') {
            for (let j = entities.length - 1; j >= 0; j--) {
              const p = entities[j];
              if (p.team !== 'projectile') continue;
              if (p.mesh.position.distanceTo(ent.mesh.position) < ent.arch.radius + 0.9) {
                ent.hp -= 25;
                scene.remove(p.mesh);
                entities.splice(j, 1);
                if (ent.hp <= 0) {
                  score += 100;
                  scene.remove(ent.mesh);
                  const idx = entities.indexOf(ent);
                  if (idx >= 0) entities.splice(idx, 1);
                }
                break;
              }
            }
          }
        }

        document.getElementById('hud-hp').textContent = String(Math.round(player.hp));
        document.getElementById('hud-hp-bar').style.width = Math.max(0, (player.hp / player.maxHp) * 100).toFixed(0) + '%';
        document.getElementById('hud-score').textContent = String(Math.round(score));
        document.getElementById('hud-time').textContent = String(Math.ceil(timeRemaining));

        const enemiesLeft = entities.filter((e) => e.team === 'enemy').length;
        if (player.hp <= 0 || timeRemaining <= 0) {
          setPhase('gameover', 'Run Complete', 'Score: ' + Math.round(score) + ' · Press Play Again to relaunch.');
        } else if (
          (GENOME.world.winRule === 'clear_hostiles' && enemiesLeft === 0) ||
          (GENOME.world.winRule === 'score_target' && score >= GENOME.world.winTarget)
        ) {
          setPhase('victory', 'Victory!', 'Cleared in ' + Math.round((GENOME.world.timeLimitSec || 90) - timeRemaining) + 's · Score: ' + Math.round(score));
        }

        const camGoal = new THREE.Vector3(player.mesh.position.x, player.mesh.position.y + 11, player.mesh.position.z + 18);
        camera.position.lerp(camGoal, 1 - Math.exp(-6 * dt));
        camera.lookAt(player.mesh.position.x, player.mesh.position.y + 1, player.mesh.position.z);
      } else {
        const t = performance.now() * 0.00035;
        camera.position.set(Math.cos(t) * 26, 14, Math.sin(t) * 26);
        camera.lookAt(0, 1, 0);
      }

      renderer.render(scene, camera);
      requestAnimationFrame(tick);
    }

    if (new URLSearchParams(window.location.search).get('autostart') === '1') {
      setPhase('playing');
    }
    requestAnimationFrame(tick);
  </script>
</body>
</html>`;
}
