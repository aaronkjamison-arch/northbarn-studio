import * as THREE from 'three';
import {
  evaluateBeatFxFrame,
  getIndoorRoomPreset,
  resolveMarkFloorY,
  type BeatFxState,
  type CinemaStageConfig,
} from './cinemaStageStudio';
import type { HeightfieldGrid } from './terrainSolver';

export interface BeatFxRigHandle {
  group: THREE.Group;
  uniformMaterials: THREE.ShaderMaterial[];
}

/**
 * Single-pass GLSL override material encoding View-Space Normal (X, Y) + Linearized Z-Depth
 * into RGB [H, W, 3] — matching Wan 2.2 VACE temporalAovFused control_video guides without Blender!
 */
export function createFusedDepthNormalAovMaterial(
  nearPlane = 0.5,
  farRange = 56.0
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uNear: { value: nearPlane },
      uRange: { value: farRange },
    },
    vertexShader: `
      varying vec3 vViewNormal;
      varying float vViewDepth;
      void main() {
        vViewNormal = normalize(normalMatrix * normal);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uNear;
      uniform float uRange;
      varying vec3 vViewNormal;
      varying float vViewDepth;
      void main() {
        vec3 n = normalize(vViewNormal) * 0.5 + 0.5;
        float depth01 = 1.0 - clamp((vViewDepth - uNear) / max(1.0, uRange), 0.0, 1.0);
        float silhouette = smoothstep(0.02, 0.98, depth01);
        vec3 fused = vec3(
          mix(0.08, n.x, silhouette),
          mix(0.08, n.y, silhouette),
          mix(depth01, n.z, 0.38)
        );
        gl_FragColor = vec4(fused, 1.0);
      }
    `,
  });
}

/**
 * Builds the active 60fps Beat-Reactive GLSL Shader / Particle FX layer inside the 3D scene.
 */
export function buildBeatFxRig3D(
  stage: CinemaStageConfig,
  grid: HeightfieldGrid,
  waterLevel: number
): BeatFxRigHandle {
  const group = new THREE.Group();
  group.name = `Cinema_BeatFx_${stage.beatFx.preset}`;
  const uniformMaterials: THREE.ShaderMaterial[] = [];

  const { preset, accentHex } = stage.beatFx;
  if (preset === 'off') {
    return { group, uniformMaterials };
  }

  const isIndoor = stage.mode === 'indoor_room';
  const room = getIndoorRoomPreset(stage.roomId);
  const spanX = isIndoor ? room.widthM - 1.2 : 52;
  const spanZ = isIndoor ? room.depthM - 1.2 : 52;
  const ceilY = isIndoor ? room.heightM - 0.5 : 22;
  const baseFloorY = isIndoor
    ? 0
    : resolveMarkFloorY(stage, 0, 0, grid, waterLevel);

  const activeMarks = stage.marks.filter((m) => m.enabled);
  const leadMark = activeMarks[0] ?? stage.marks[0];
  const leadFloorY = leadMark
    ? resolveMarkFloorY(stage, leadMark.x, leadMark.z, grid, waterLevel)
    : baseFloorY;

  const accentColor = new THREE.Color(accentHex);

  if (preset === 'rain_streaks') {
    // 60fps falling angled GLSL rain streaks across stage volume
    const streakCount = isIndoor ? 340 : 620;
    const positions = new Float32Array(streakCount * 2 * 3);
    const seeds = new Float32Array(streakCount * 2);

    for (let i = 0; i < streakCount; i++) {
      const rx = (((i * 73) % 1000) / 1000 - 0.5) * spanX;
      const rz = (((i * 137) % 1000) / 1000 - 0.5) * spanZ;
      const ry = (((i * 211) % 1000) / 1000) * ceilY;
      const seed = ((i * 53) % 1000) / 1000;

      // Top vertex of rain streak
      positions[i * 6] = rx;
      positions[i * 6 + 1] = ry;
      positions[i * 6 + 2] = rz;
      // Bottom vertex of rain streak (angled slightly)
      positions[i * 6 + 3] = rx + 0.08;
      positions[i * 6 + 4] = ry - 0.65;
      positions[i * 6 + 5] = rz + 0.03;

      seeds[i * 2] = seed;
      seeds[i * 2 + 1] = seed;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uPulse: { value: 0.5 },
        uLum: { value: 0.5 },
        uColor: { value: accentColor },
        uHeight: { value: Math.max(4, ceilY) },
        uFloorY: { value: baseFloorY },
      },
      vertexShader: `
        attribute float aSeed;
        uniform float uTime;
        uniform float uHeight;
        uniform float uFloorY;
        varying float vAlpha;
        void main() {
          vec3 pos = position;
          float fall = mod(pos.y - uTime * (8.5 + aSeed * 3.5), uHeight);
          pos.y = uFloorY + fall;
          vAlpha = smoothstep(0.0, 0.12, fall / uHeight) * (1.0 - smoothstep(0.86, 1.0, fall / uHeight));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uLum;
        varying float vAlpha;
        void main() {
          gl_FragColor = vec4(uColor, clamp(vAlpha * uLum * 0.78, 0.0, 0.84));
        }
      `,
    });

    const lines = new THREE.LineSegments(geo, mat);
    lines.frustumCulled = false;
    group.add(lines);
    uniformMaterials.push(mat);
  } else if (preset === 'starlight_motes') {
    // 60fps harmonic drifting starlight dust particles
    const count = isIndoor ? 240 : 420;
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      positions[i * 3] = (((i * 97) % 1000) / 1000 - 0.5) * spanX;
      positions[i * 3 + 1] =
        baseFloorY + 0.5 + (((i * 193) % 1000) / 1000) * Math.max(3.8, ceilY - 0.8);
      positions[i * 3 + 2] = (((i * 151) % 1000) / 1000 - 0.5) * spanZ;
      phases[i] = ((i * 67) % 1000) / 1000;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPulse: { value: 0.5 },
        uLum: { value: 0.5 },
        uColor: { value: accentColor },
      },
      vertexShader: `
        attribute float aPhase;
        uniform float uTime;
        uniform float uPulse;
        varying float vTwinkle;
        void main() {
          vec3 pos = position;
          pos.x += sin(uTime * 0.7 + aPhase * 6.283) * 0.42;
          pos.y += cos(uTime * 0.55 + aPhase * 9.42) * 0.28;
          pos.z += sin(uTime * 0.6 + aPhase * 4.71) * 0.36;
          vTwinkle = 0.45 + 0.55 * sin(uTime * 2.1 + aPhase * 12.56);
          vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
          gl_PointSize = clamp((18.0 + uPulse * 10.0) / max(1.5, -mvPos.z), 2.0, 9.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uLum;
        varying float vTwinkle;
        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          float disc = smoothstep(0.5, 0.08, d);
          gl_FragColor = vec4(uColor, clamp(disc * vTwinkle * uLum, 0.0, 0.84));
        }
      `,
    });

    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    group.add(pts);
    uniformMaterials.push(mat);
  } else if (preset === 'aurora_ribbons') {
    // 2 overhead undulating GLSL aurora shader curtains
    for (let r = 0; r < 2; r++) {
      const geo = new THREE.PlaneGeometry(spanX * 0.9, isIndoor ? 2.2 : 7.5, 36, 6);
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uPulse: { value: 0.5 },
          uLum: { value: 0.5 },
          uColor: {
            value:
              r === 0
                ? accentColor
                : accentColor.clone().offsetHSL(0.12, 0, 0.04),
          },
          uSeed: { value: r * 2.1 },
        },
        vertexShader: `
          uniform float uTime;
          uniform float uSeed;
          varying vec2 vUv;
          void main() {
            vUv = uv;
            vec3 pos = position;
            pos.z += sin(pos.x * 0.45 + uTime * 1.3 + uSeed) * 0.85;
            pos.y += cos(pos.x * 0.3 + uTime * 0.9 + uSeed) * 0.25;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          uniform float uLum;
          uniform float uTime;
          varying vec2 vUv;
          void main() {
            float verticalFade = sin(vUv.y * 3.14159);
            float edgeFade = smoothstep(0.0, 0.14, vUv.x) * (1.0 - smoothstep(0.86, 1.0, vUv.x));
            float bands = 0.6 + 0.4 * sin(vUv.x * 22.0 + uTime * 2.2);
            float alpha = clamp(verticalFade * edgeFade * bands * uLum * 0.72, 0.0, 0.84);
            gl_FragColor = vec4(uColor, alpha);
          }
        `,
      });

      const ribbon = new THREE.Mesh(geo, mat);
      ribbon.position.set(
        0,
        isIndoor ? ceilY - 0.95 - r * 0.35 : baseFloorY + 13 + r * 2.5,
        isIndoor ? -1.4 - r * 1.8 : -10 - r * 6
      );
      ribbon.rotation.x = 0.22;
      group.add(ribbon);
      uniformMaterials.push(mat);
    }
  } else if (preset === 'reflection_ripple') {
    // Beat-synced concentric GLSL reflection ripples across the stage floor around enabled marks
    const m0 = activeMarks[0] ?? { x: 0, z: 0 };
    const m1 = activeMarks[1] ?? m0;
    const geo = new THREE.PlaneGeometry(spanX, spanZ, 1, 1);
    geo.rotateX(-Math.PI / 2);

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPulse: { value: 0.5 },
        uLum: { value: 0.5 },
        uColor: { value: accentColor },
        uCenterA: { value: new THREE.Vector2(m0.x, m0.z) },
        uCenterB: { value: new THREE.Vector2(m1.x, m1.z) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uLum;
        uniform vec3 uColor;
        uniform vec2 uCenterA;
        uniform vec2 uCenterB;
        varying vec3 vWorldPos;
        void main() {
          float dA = distance(vWorldPos.xz, uCenterA);
          float dB = distance(vWorldPos.xz, uCenterB);
          float ringA = smoothstep(0.72, 0.98, sin(dA * 3.4 - uTime * 5.2)) * exp(-dA * 0.16);
          float ringB = smoothstep(0.74, 0.98, sin(dB * 3.4 - uTime * 5.2 + 1.4)) * exp(-dB * 0.18);
          float alpha = clamp((ringA + ringB * 0.75) * uLum * 0.75, 0.0, 0.84);
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
    });

    const plane = new THREE.Mesh(geo, mat);
    plane.position.y = baseFloorY + 0.032;
    group.add(plane);
    uniformMaterials.push(mat);
  } else if (preset === 'beat_bloom') {
    // Downbeat backlight halo disc behind Lead actor mark
    const lx = leadMark ? leadMark.x : 0;
    const lz = leadMark ? leadMark.z - 1.15 : -1.5;
    const radius = isIndoor ? 2.6 : 5.2;
    const geo = new THREE.PlaneGeometry(radius * 2, radius * 2, 1, 1);

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPulse: { value: 0.5 },
        uLum: { value: 0.5 },
        uColor: { value: accentColor },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uLum;
        uniform float uPulse;
        varying vec2 vUv;
        void main() {
          float r = distance(vUv, vec2(0.5)) * 2.0;
          float core = exp(-r * r * (2.6 - uPulse * 0.7));
          float ring = smoothstep(0.78, 0.86, r) * (1.0 - smoothstep(0.86, 0.96, r)) * 0.45;
          float alpha = clamp((core * 0.72 + ring) * uLum, 0.0, 0.84);
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
    });

    const halo = new THREE.Mesh(geo, mat);
    halo.position.set(lx, leadFloorY + (isIndoor ? 1.85 : 3.4), lz);
    group.add(halo);
    uniformMaterials.push(mat);
  }

  return { group, uniformMaterials };
}

/**
 * Updates Beat-FX shader uniforms in-place at 60fps (zero per-frame allocations).
 */
export function updateBeatFxRigFrame(
  handle: BeatFxRigHandle | null,
  beatFx: BeatFxState,
  timeSec: number
): void {
  if (!handle || handle.uniformMaterials.length === 0) return;
  const telemetry = evaluateBeatFxFrame(beatFx, timeSec);
  for (const mat of handle.uniformMaterials) {
    if (mat.uniforms.uTime) mat.uniforms.uTime.value = timeSec;
    if (mat.uniforms.uPulse) mat.uniforms.uPulse.value = telemetry.pulseEnvelope;
    if (mat.uniforms.uLum) mat.uniforms.uLum.value = telemetry.effectiveLuminance;
  }
}
