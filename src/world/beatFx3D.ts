import * as THREE from 'three';
import * as THREE_WEBGPU from 'three/webgpu';
import {
  attribute,
  clamp,
  cos,
  distance,
  exp,
  float,
  max,
  mix,
  mod,
  normalize,
  normalView,
  positionGeometry,
  positionLocal,
  positionView,
  positionWorld,
  sin,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
  vertexStage,
} from 'three/tsl';
import {
  evaluateBeatFxFrame,
  getIndoorRoomPreset,
  resolveMarkFloorY,
  type BeatFxState,
  type CinemaStageConfig,
} from './cinemaStageStudio';
import type { HeightfieldGrid } from './terrainSolver';

export type BeatFxMaterialBackend = 'webgpu' | 'webgl2';

export interface BeatFxUniformBinding {
  uTime: { value: number };
  uPulse: { value: number };
  uLum: { value: number };
}

export interface BeatFxRigHandle {
  group: THREE.Group;
  uniformMaterials: THREE.Material[];
  uniformBindings?: BeatFxUniformBinding[];
}

/**
 * Single-pass override material encoding View-Space Normal (X, Y) + Linearized Z-Depth
 * into RGB [H, W, 3] — matching Wan 2.2 VACE temporalAovFused control_video guides without Blender!
 * Uses TSL MeshBasicNodeMaterial on WebGPURenderer (avoiding NodeBuilder ShaderMaterial warnings)
 * and GLSL ShaderMaterial on classic WebGLRenderer.
 */
export function createFusedDepthNormalAovMaterial(
  nearPlane = 0.5,
  farRange = 56.0,
  backend: BeatFxMaterialBackend = 'webgl2'
): THREE.Material {
  if (backend === 'webgpu') {
    const uNear = uniform(nearPlane);
    const uRange = uniform(Math.max(1.0, farRange));
    const n = normalize(normalView).mul(0.5).add(0.5);
    const viewDepth = positionView.z.negate();
    const depth01 = float(1.0).sub(
      clamp(viewDepth.sub(uNear).div(uRange), 0.0, 1.0)
    );
    const silhouette = smoothstep(0.02, 0.98, depth01);
    const fused = vec3(
      mix(0.08, n.x, silhouette),
      mix(0.08, n.y, silhouette),
      mix(depth01, n.z, 0.38)
    );

    const mat = new THREE_WEBGPU.MeshBasicNodeMaterial();
    mat.colorNode = fused;
    mat.toneMapped = false;
    return mat;
  }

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
 * Builds the active 60fps Beat-Reactive Shader / Particle FX layer inside the 3D scene.
 * Emits TSL NodeMaterials when targeting WebGPURenderer and GLSL ShaderMaterials for WebGLRenderer.
 */
export function buildBeatFxRig3D(
  stage: CinemaStageConfig,
  grid: HeightfieldGrid,
  waterLevel: number,
  backend: BeatFxMaterialBackend = 'webgl2'
): BeatFxRigHandle {
  const group = new THREE.Group();
  group.name = `Cinema_BeatFx_${stage.beatFx.preset}`;
  const uniformMaterials: THREE.Material[] = [];
  const uniformBindings: BeatFxUniformBinding[] = [];

  const { preset, accentHex } = stage.beatFx;
  if (preset === 'off') {
    return { group, uniformMaterials, uniformBindings };
  }

  const isWebGpu = backend === 'webgpu';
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
    // 60fps falling angled rain streaks across stage volume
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

    const heightSpan = Math.max(4, ceilY);
    let mat: THREE.Material;
    if (isWebGpu) {
      const uTime = uniform(0);
      const uPulse = uniform(0.5);
      const uLum = uniform(0.5);
      const uColor = uniform(accentColor);
      const uHeight = uniform(heightSpan);
      const uFloorY = uniform(baseFloorY);
      const aSeed = attribute('aSeed', 'float');
      const fall = mod(
        positionGeometry.y.sub(uTime.mul(float(8.5).add(aSeed.mul(3.5)))),
        uHeight
      );
      const fallRatio = fall.div(uHeight);
      const vAlpha = vertexStage(
        smoothstep(0.0, 0.12, fallRatio).mul(
          float(1.0).sub(smoothstep(0.86, 1.0, fallRatio))
        )
      );

      const nodeMat = new THREE_WEBGPU.LineBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
      });
      nodeMat.positionNode = vec3(
        positionGeometry.x,
        uFloorY.add(fall),
        positionGeometry.z
      );
      nodeMat.colorNode = uColor;
      nodeMat.opacityNode = clamp(vAlpha.mul(uLum).mul(0.78), 0.0, 0.84);
      mat = nodeMat;
      uniformBindings.push({ uTime, uPulse, uLum });
    } else {
      const shaderMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: {
          uTime: { value: 0 },
          uPulse: { value: 0.5 },
          uLum: { value: 0.5 },
          uColor: { value: accentColor },
          uHeight: { value: heightSpan },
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
      mat = shaderMat;
      uniformBindings.push({
        uTime: shaderMat.uniforms.uTime,
        uPulse: shaderMat.uniforms.uPulse,
        uLum: shaderMat.uniforms.uLum,
      });
    }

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

    if (isWebGpu) {
      const uTime = uniform(0);
      const uPulse = uniform(0.5);
      const uLum = uniform(0.5);
      const uColor = uniform(accentColor);
      const instPos = attribute('aInstPos', 'vec3');
      const aPhase = attribute('aPhase', 'float');

      const posX = instPos.x.add(
        sin(uTime.mul(0.7).add(aPhase.mul(6.283))).mul(0.42)
      );
      const posY = instPos.y.add(
        cos(uTime.mul(0.55).add(aPhase.mul(9.42))).mul(0.28)
      );
      const posZ = instPos.z.add(
        sin(uTime.mul(0.6).add(aPhase.mul(4.71))).mul(0.36)
      );
      const twinkle = vertexStage(
        float(0.45).add(sin(uTime.mul(2.1).add(aPhase.mul(12.56))).mul(0.55))
      );
      const d = distance(uv(), vec2(0.5));
      const disc = smoothstep(0.5, 0.08, d);

      const nodeMat = new THREE_WEBGPU.PointsNodeMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: false,
      });
      nodeMat.positionNode = vec3(posX, posY, posZ);
      nodeMat.sizeNode = clamp(
        float(18.0).add(uPulse.mul(10.0)).div(max(1.5, positionView.z.negate())),
        2.0,
        9.0
      );
      nodeMat.colorNode = uColor;
      nodeMat.opacityNode = clamp(disc.mul(twinkle).mul(uLum), 0.0, 0.84);

      const sprite = new THREE.Sprite(nodeMat);
      const spriteGeo = sprite.geometry.clone();
      spriteGeo.setAttribute(
        'aInstPos',
        new THREE.InstancedBufferAttribute(positions, 3)
      );
      spriteGeo.setAttribute(
        'aPhase',
        new THREE.InstancedBufferAttribute(phases, 1)
      );
      sprite.geometry = spriteGeo;
      sprite.count = count;
      sprite.frustumCulled = false;
      group.add(sprite);
      uniformMaterials.push(nodeMat);
      uniformBindings.push({ uTime, uPulse, uLum });
    } else {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

      const shaderMat = new THREE.ShaderMaterial({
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
      const pts = new THREE.Points(geo, shaderMat);
      pts.frustumCulled = false;
      group.add(pts);
      uniformMaterials.push(shaderMat);
      uniformBindings.push({
        uTime: shaderMat.uniforms.uTime,
        uPulse: shaderMat.uniforms.uPulse,
        uLum: shaderMat.uniforms.uLum,
      });
    }
  } else if (preset === 'aurora_ribbons') {
    // 2 overhead undulating aurora shader curtains
    for (let r = 0; r < 2; r++) {
      const geo = new THREE.PlaneGeometry(spanX * 0.9, isIndoor ? 2.2 : 7.5, 36, 6);
      const ribbonColor =
        r === 0 ? accentColor : accentColor.clone().offsetHSL(0.12, 0, 0.04);
      const seedVal = r * 2.1;
      let mat: THREE.Material;

      if (isWebGpu) {
        const uTime = uniform(0);
        const uPulse = uniform(0.5);
        const uLum = uniform(0.5);
        const uColor = uniform(ribbonColor);
        const uSeed = uniform(seedVal);

        const posY = positionLocal.y.add(
          cos(positionLocal.x.mul(0.3).add(uTime.mul(0.9)).add(uSeed)).mul(0.25)
        );
        const posZ = positionLocal.z.add(
          sin(positionLocal.x.mul(0.45).add(uTime.mul(1.3)).add(uSeed)).mul(0.85)
        );
        const vUv = uv();
        const verticalFade = sin(vUv.y.mul(3.14159));
        const edgeFade = smoothstep(0.0, 0.14, vUv.x).mul(
          float(1.0).sub(smoothstep(0.86, 1.0, vUv.x))
        );
        const bands = float(0.6).add(
          sin(vUv.x.mul(22.0).add(uTime.mul(2.2))).mul(0.4)
        );

        const nodeMat = new THREE_WEBGPU.MeshBasicNodeMaterial({
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
        });
        nodeMat.positionNode = vec3(positionLocal.x, posY, posZ);
        nodeMat.colorNode = uColor;
        nodeMat.opacityNode = clamp(
          verticalFade.mul(edgeFade).mul(bands).mul(uLum).mul(0.72),
          0.0,
          0.84
        );
        mat = nodeMat;
        uniformBindings.push({ uTime, uPulse, uLum });
      } else {
        const shaderMat = new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          uniforms: {
            uTime: { value: 0 },
            uPulse: { value: 0.5 },
            uLum: { value: 0.5 },
            uColor: { value: ribbonColor },
            uSeed: { value: seedVal },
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
        mat = shaderMat;
        uniformBindings.push({
          uTime: shaderMat.uniforms.uTime,
          uPulse: shaderMat.uniforms.uPulse,
          uLum: shaderMat.uniforms.uLum,
        });
      }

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
    // Beat-synced concentric reflection ripples across the stage floor around enabled marks
    const m0 = activeMarks[0] ?? { x: 0, z: 0 };
    const m1 = activeMarks[1] ?? m0;
    const geo = new THREE.PlaneGeometry(spanX, spanZ, 1, 1);
    geo.rotateX(-Math.PI / 2);

    const centerA = new THREE.Vector2(m0.x, m0.z);
    const centerB = new THREE.Vector2(m1.x, m1.z);
    let mat: THREE.Material;

    if (isWebGpu) {
      const uTime = uniform(0);
      const uPulse = uniform(0.5);
      const uLum = uniform(0.5);
      const uColor = uniform(accentColor);
      const uCenterA = uniform(centerA);
      const uCenterB = uniform(centerB);

      const dA = distance(positionWorld.xz, uCenterA);
      const dB = distance(positionWorld.xz, uCenterB);
      const ringA = smoothstep(0.72, 0.98, sin(dA.mul(3.4).sub(uTime.mul(5.2)))).mul(
        exp(dA.mul(-0.16))
      );
      const ringB = smoothstep(
        0.74,
        0.98,
        sin(dB.mul(3.4).sub(uTime.mul(5.2)).add(1.4))
      ).mul(exp(dB.mul(-0.18)));

      const nodeMat = new THREE_WEBGPU.MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      nodeMat.colorNode = uColor;
      nodeMat.opacityNode = clamp(
        ringA.add(ringB.mul(0.75)).mul(uLum).mul(0.75),
        0.0,
        0.84
      );
      mat = nodeMat;
      uniformBindings.push({ uTime, uPulse, uLum });
    } else {
      const shaderMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uPulse: { value: 0.5 },
          uLum: { value: 0.5 },
          uColor: { value: accentColor },
          uCenterA: { value: centerA },
          uCenterB: { value: centerB },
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
      mat = shaderMat;
      uniformBindings.push({
        uTime: shaderMat.uniforms.uTime,
        uPulse: shaderMat.uniforms.uPulse,
        uLum: shaderMat.uniforms.uLum,
      });
    }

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

    let mat: THREE.Material;
    if (isWebGpu) {
      const uTime = uniform(0);
      const uPulse = uniform(0.5);
      const uLum = uniform(0.5);
      const uColor = uniform(accentColor);

      const rDist = distance(uv(), vec2(0.5)).mul(2.0);
      const core = exp(
        rDist.mul(rDist).negate().mul(float(2.6).sub(uPulse.mul(0.7)))
      );
      const ring = smoothstep(0.78, 0.86, rDist)
        .mul(float(1.0).sub(smoothstep(0.86, 0.96, rDist)))
        .mul(0.45);

      const nodeMat = new THREE_WEBGPU.MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      nodeMat.colorNode = uColor;
      nodeMat.opacityNode = clamp(
        core.mul(0.72).add(ring).mul(uLum),
        0.0,
        0.84
      );
      mat = nodeMat;
      uniformBindings.push({ uTime, uPulse, uLum });
    } else {
      const shaderMat = new THREE.ShaderMaterial({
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
      mat = shaderMat;
      uniformBindings.push({
        uTime: shaderMat.uniforms.uTime,
        uPulse: shaderMat.uniforms.uPulse,
        uLum: shaderMat.uniforms.uLum,
      });
    }

    const halo = new THREE.Mesh(geo, mat);
    halo.position.set(lx, leadFloorY + (isIndoor ? 1.85 : 3.4), lz);
    group.add(halo);
    uniformMaterials.push(mat);
  }

  return { group, uniformMaterials, uniformBindings };
}

/**
 * Updates Beat-FX shader/node uniforms in-place at 60fps (zero per-frame allocations).
 */
export function updateBeatFxRigFrame(
  handle: BeatFxRigHandle | null,
  beatFx: BeatFxState,
  timeSec: number
): void {
  if (!handle) return;
  const telemetry = evaluateBeatFxFrame(beatFx, timeSec);
  if (handle.uniformBindings && handle.uniformBindings.length > 0) {
    for (const binding of handle.uniformBindings) {
      binding.uTime.value = timeSec;
      binding.uPulse.value = telemetry.pulseEnvelope;
      binding.uLum.value = telemetry.effectiveLuminance;
    }
    return;
  }
  for (const mat of handle.uniformMaterials) {
    if (mat instanceof THREE.ShaderMaterial) {
      if (mat.uniforms.uTime) mat.uniforms.uTime.value = timeSec;
      if (mat.uniforms.uPulse) mat.uniforms.uPulse.value = telemetry.pulseEnvelope;
      if (mat.uniforms.uLum) mat.uniforms.uLum.value = telemetry.effectiveLuminance;
    }
  }
}
