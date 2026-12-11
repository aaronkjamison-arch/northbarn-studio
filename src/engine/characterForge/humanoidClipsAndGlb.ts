import type { HumanoidClipName } from './types';
import type { UnwrappedCharacterMesh } from './referenceTextureBaker';
import {
  normalizeQuat,
  quatFromEulerXYZ,
  simulateClothAndHairForClip,
  type HumanoidRigDefinition,
  type Quat,
  type Vec3,
} from './humanoidRigAndPhysics';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export interface HumanoidTrackChannel {
  boneName: string;
  boneIndex: number;
  path: 'rotation' | 'translation';
  values: Float32Array; // 4 floats/frame for rotation, 3 floats/frame for translation
}

export interface CompiledHumanoidClip {
  name: HumanoidClipName;
  durationSec: number;
  times: Float32Array;
  channels: HumanoidTrackChannel[];
  clothBackend: 'webgpu-pbd' | 'cpu-pbd';
  maxGownDisplacementM: number;
  maxBraidSwingRad: number;
  bodyCollisionsResolved: number;
}

/**
 * Retargets any CompiledHumanoidClip to another humanoid rig by matching Mixamo/VRM bone names
 * and scaling hip/root translations proportionally by heightScale ratio.
 */
export function retargetHumanoidClip(
  clip: CompiledHumanoidClip,
  sourceRig: HumanoidRigDefinition,
  targetRig: HumanoidRigDefinition
): CompiledHumanoidClip {
  const scaleRatio = targetRig.heightScale / Math.max(0.2, sourceRig.heightScale);
  const retargetedChannels: HumanoidTrackChannel[] = [];

  for (const ch of clip.channels) {
    const targetIdx = targetRig.boneIndexByName.get(ch.boneName);
    if (targetIdx === undefined) continue;

    if (ch.path === 'rotation') {
      retargetedChannels.push({
        boneName: ch.boneName,
        boneIndex: targetIdx,
        path: 'rotation',
        values: new Float32Array(ch.values),
      });
    } else {
      const srcRest = sourceRig.bones[ch.boneIndex]?.localPos ?? [0, 0, 0];
      const dstRest = targetRig.bones[targetIdx]?.localPos ?? [0, 0, 0];
      const out = new Float32Array(ch.values.length);
      for (let i = 0; i < ch.values.length; i += 3) {
        const dx = (ch.values[i]! - srcRest[0]) * scaleRatio;
        const dy = (ch.values[i + 1]! - srcRest[1]) * scaleRatio;
        const dz = (ch.values[i + 2]! - srcRest[2]) * scaleRatio;
        out[i] = dstRest[0] + dx;
        out[i + 1] = dstRest[1] + dy;
        out[i + 2] = dstRest[2] + dz;
      }
      retargetedChannels.push({
        boneName: ch.boneName,
        boneIndex: targetIdx,
        path: 'translation',
        values: out,
      });
    }
  }

  return {
    ...clip,
    channels: retargetedChannels,
  };
}

function makeUniformTimes(durationSec: number, keyframeCount: number): Float32Array {
  const times = new Float32Array(keyframeCount);
  for (let i = 0; i < keyframeCount; i++) {
    times[i] = (i / (keyframeCount - 1)) * durationSec;
  }
  return times;
}

/**
 * Evaluates primary anatomical pose (spine, head, face, arms, 30 finger bones, legs) at time `t`
 * for each of the 6 supported humanoid clips (`idle`, `walk`, `kneel`, `head_turn`, `reach`, `surge`).
 */
function sampleBodyPoseForClip(
  clipName: HumanoidClipName,
  t: number,
  durationSec: number,
  rig: HumanoidRigDefinition
): {
  rotations: Map<number, Quat>;
  translations: Map<number, Vec3>;
  forwardWalkSpeedMps: number;
} {
  const rotations = new Map<number, Quat>();
  const translations = new Map<number, Vec3>();
  const s = rig.heightScale;
  const u = clamp(t / Math.max(0.01, durationSec), 0, 1);
  const tau = u * Math.PI * 2;

  const setEuler = (boneName: string, rx: number, ry: number, rz: number) => {
    const idx = rig.boneIndexByName.get(boneName);
    if (idx !== undefined) {
      rotations.set(idx, quatFromEulerXYZ(rx, ry, rz));
    }
  };

  const setHipsOffset = (dx: number, dy: number, dz: number) => {
    const hips = rig.bones[0]!;
    translations.set(0, [
      hips.localPos[0] + dx * s,
      hips.localPos[1] + dy * s,
      hips.localPos[2] + dz * s,
    ]);
  };

  const curlFingers = (
    sidePrefix: 'Left' | 'Right',
    curlRad: number,
    spreadRad = 0
  ) => {
    setEuler(`${sidePrefix}HandThumb1`, curlRad * 0.35, 0, (sidePrefix === 'Left' ? -1 : 1) * curlRad * 0.4);
    setEuler(`${sidePrefix}HandThumb2`, curlRad * 0.4, 0, 0);
    setEuler(`${sidePrefix}HandThumb3`, curlRad * 0.35, 0, 0);

    const digits = ['Index', 'Middle', 'Ring', 'Pinky'] as const;
    digits.forEach((dg, dIdx) => {
      const cascade = 0.85 + dIdx * 0.1;
      const splay = (dIdx - 1.5) * spreadRad;
      setEuler(`${sidePrefix}Hand${dg}1`, curlRad * 0.55 * cascade, splay, (sidePrefix === 'Left' ? -1 : 1) * curlRad * 0.25);
      setEuler(`${sidePrefix}Hand${dg}2`, curlRad * 0.68 * cascade, 0, 0);
      setEuler(`${sidePrefix}Hand${dg}3`, curlRad * 0.48 * cascade, 0, 0);
    });
  };

  let forwardWalkSpeedMps = 0;

  if (clipName === 'idle') {
    const breath = Math.sin(tau);
    const sway = Math.sin(tau + 0.6);
    setHipsOffset(sway * 0.008, breath * 0.006, 0);
    setEuler('Hips', 0, sway * 0.025, -sway * 0.015);
    setEuler('Spine', breath * 0.018, -sway * 0.015, sway * 0.012);
    setEuler('Spine2', -breath * 0.024, 0, 0);
    setEuler('Neck', breath * 0.012, sway * 0.03, 0);
    setEuler('Head', -breath * 0.016, sway * 0.045, sway * 0.012);
    // Relaxed A-pose arms gently lowered toward gown sides
    setEuler('LeftArm', 0.04, 0.03, -0.34 - breath * 0.025);
    setEuler('RightArm', 0.04, -0.03, 0.34 + breath * 0.025);
    setEuler('LeftForeArm', -0.18, -0.08, 0);
    setEuler('RightForeArm', -0.18, 0.08, 0);
    curlFingers('Left', 0.24 + breath * 0.04);
    curlFingers('Right', 0.24 + breath * 0.04);
    // Subtle silent-acting eye & brow micro-life
    setEuler('LeftEye', 0, sway * 0.04, 0);
    setEuler('RightEye', 0, sway * 0.04, 0);
    setEuler('LeftEyebrowInner', -breath * 0.03, 0, 0);
    setEuler('RightEyebrowInner', -breath * 0.03, 0, 0);
    forwardWalkSpeedMps = 0.08;
  } else if (clipName === 'walk') {
    // Graceful regal stride cycle (2 steps per loop)
    const stride = Math.sin(tau);
    const cosStride = Math.cos(tau);
    const doubleStep = Math.cos(tau * 2);

    setHipsOffset(stride * 0.022, -0.022 + doubleStep * 0.018, 0);
    setEuler('Hips', 0.03, -stride * 0.085, stride * 0.038);
    setEuler('Spine', 0.02, stride * 0.055, -stride * 0.025);
    setEuler('Spine2', 0.015, stride * 0.065, -stride * 0.02);
    setEuler('Neck', -0.015, -stride * 0.04, 0);
    setEuler('Head', -0.01, -stride * 0.05, stride * 0.015);

    // Alternating thigh swing (-X rotation swings leg forward +Z in right-handed Y-up coordinates:
    // y' = y*cos - z*sin, z' = y*sin + z*cos -> for leg going DOWN (y < 0), rx < 0 gives z' > 0 FORWARD!)
    const lHipPitch = -stride * 0.44;
    const rHipPitch = stride * 0.44;
    const lKneeBend = Math.max(0.05, cosStride * 0.56 + 0.24);
    const rKneeBend = Math.max(0.05, -cosStride * 0.56 + 0.24);

    setEuler('LeftUpLeg', lHipPitch, 0, -0.02);
    setEuler('LeftLeg', lKneeBend, 0, 0);
    setEuler('LeftFoot', -lHipPitch * 0.45 - lKneeBend * 0.35, 0, 0);

    setEuler('RightUpLeg', rHipPitch, 0, 0.02);
    setEuler('RightLeg', rKneeBend, 0, 0);
    setEuler('RightFoot', -rHipPitch * 0.45 - rKneeBend * 0.35, 0, 0);

    // Counter-swinging arms
    setEuler('LeftArm', stride * 0.28, 0.05, -0.38);
    setEuler('LeftForeArm', -0.24 + Math.max(0, -stride) * 0.18, -0.1, 0);
    setEuler('RightArm', -stride * 0.28, -0.05, 0.38);
    setEuler('RightForeArm', -0.24 + Math.max(0, stride) * 0.18, 0.1, 0);

    curlFingers('Left', 0.28);
    curlFingers('Right', 0.28);
    forwardWalkSpeedMps = 1.28;
  } else if (clipName === 'kneel') {
    // Smooth mirror-pond kneel envelope: descend -> reverent stillness -> rise
    const env = Math.sin(u * Math.PI); // 0 -> 1 -> 0
    const deep = env * env * (3 - 2 * env);

    setHipsOffset(0, -0.34 * deep, 0.04 * deep);
    setEuler('Hips', 0.14 * deep, 0, 0);
    setEuler('Spine', 0.12 * deep, 0, 0);
    setEuler('Spine2', 0.08 * deep, 0, 0);
    setEuler('Neck', 0.1 * deep, 0, 0);
    setEuler('Head', 0.14 * deep, 0, 0);

    // Front leg bent forward, back leg kneeling down
    setEuler('LeftUpLeg', -1.12 * deep, 0.04 * deep, 0);
    setEuler('LeftLeg', 1.28 * deep, 0, 0);
    setEuler('LeftFoot', -0.16 * deep, 0, 0);

    setEuler('RightUpLeg', 0.32 * deep, -0.04 * deep, 0);
    setEuler('RightLeg', 1.48 * deep, 0, 0);
    setEuler('RightFoot', 0.42 * deep, 0, 0);

    // Hands drawn gently toward heart / mirror pond water
    setEuler('LeftArm', -0.45 * deep, 0.28 * deep, -0.32);
    setEuler('LeftForeArm', -0.68 * deep, -0.25 * deep, 0);
    setEuler('RightArm', -0.52 * deep, -0.24 * deep, 0.32);
    setEuler('RightForeArm', -0.62 * deep, 0.22 * deep, 0);
    curlFingers('Left', 0.18 + 0.15 * deep);
    curlFingers('Right', 0.16 + 0.12 * deep);
    setEuler('LeftEye', 0.12 * deep, 0, 0);
    setEuler('RightEye', 0.12 * deep, 0, 0);
    forwardWalkSpeedMps = 0.22 * Math.abs(Math.cos(u * Math.PI));
  } else if (clipName === 'head_turn') {
    // Expressive regal look left -> center -> right with eye lead (saccade precedes head!)
    const look = Math.sin(tau);
    const eyeLead = clamp(Math.sin(tau + 0.38) * 1.15, -1, 1);

    setHipsOffset(look * 0.006, Math.sin(tau * 2) * 0.004, 0);
    setEuler('Spine1', 0, look * 0.08, 0);
    setEuler('Spine2', 0, look * 0.12, 0);
    setEuler('Neck', -0.02, look * 0.26, -look * 0.04);
    setEuler('Head', -0.03, look * 0.46, -look * 0.06);

    setEuler('LeftEye', -0.02, eyeLead * 0.18, 0);
    setEuler('RightEye', -0.02, eyeLead * 0.18, 0);
    setEuler('LeftEyebrowOuter', -Math.abs(look) * 0.06, 0, 0);
    setEuler('RightEyebrowOuter', -Math.abs(look) * 0.06, 0, 0);

    setEuler('LeftArm', 0.03, 0, -0.35);
    setEuler('RightArm', 0.03, 0, 0.35);
    curlFingers('Left', 0.22);
    curlFingers('Right', 0.22);
    forwardWalkSpeedMps = 0.16;
  } else if (clipName === 'reach') {
    // Graceful right-hand Starlight Pendant offering / reach forward
    const env = Math.sin(u * Math.PI);
    const reach = env * env * (3 - 2 * env);

    setHipsOffset(-0.015 * reach, -0.012 * reach, 0.035 * reach);
    setEuler('Spine', 0.05 * reach, 0.08 * reach, 0);
    setEuler('Spine2', 0.06 * reach, 0.16 * reach, 0);
    setEuler('Neck', -0.04 * reach, -0.06 * reach, 0);
    setEuler('Head', -0.05 * reach, -0.08 * reach, 0.03 * reach);

    // Right arm lifts forward toward camera (+Z) with open articulated fingers
    setEuler('RightShoulder', 0, -0.14 * reach, 0.08 * reach);
    setEuler('RightArm', -0.92 * reach, -0.28 * reach, 0.26 * (1 - reach * 0.65));
    setEuler('RightForeArm', -0.34 * reach, 0.32 * reach, 0);
    setEuler('RightHand', -0.18 * reach, 0, 0);
    curlFingers('Right', 0.26 * (1 - reach * 0.6), 0.07 * reach);

    // Left arm rests delicately near bodice
    setEuler('LeftArm', -0.22 * reach, 0.18 * reach, -0.36);
    setEuler('LeftForeArm', -0.52 * reach, -0.2 * reach, 0);
    curlFingers('Left', 0.32);

    setEuler('LeftUpLeg', -0.12 * reach, 0, 0);
    setEuler('LeftLeg', 0.16 * reach, 0, 0);
    setEuler('RightUpLeg', 0.1 * reach, 0, 0);
    setEuler('RightLeg', 0.12 * reach, 0, 0);
    forwardWalkSpeedMps = 0.34 * env;
  } else {
    // 'surge': Dramatic chorus peak / storm-wind heroic stance
    const pulse = Math.sin(tau);
    const gust = 0.65 + 0.35 * Math.sin(tau * 2);

    setHipsOffset(0, -0.03 + Math.abs(pulse) * 0.02, 0.02 * pulse);
    setEuler('Spine', -0.05 * gust, pulse * 0.08, 0);
    setEuler('Spine2', -0.09 * gust, pulse * 0.1, 0);
    setEuler('Head', -0.1 * gust, -pulse * 0.08, 0);

    setEuler('LeftArm', -0.45 - 0.25 * gust, 0.15, -0.18);
    setEuler('RightArm', -0.45 - 0.25 * gust, -0.15, 0.18);
    curlFingers('Left', 0.14, 0.09);
    curlFingers('Right', 0.14, 0.09);

    setEuler('LeftUpLeg', -0.18, 0, -0.06);
    setEuler('LeftLeg', 0.26, 0, 0);
    setEuler('RightUpLeg', 0.14, 0, 0.06);
    setEuler('RightLeg', 0.22, 0, 0);
    forwardWalkSpeedMps = 1.65 * gust;
  }

  return { rotations, translations, forwardWalkSpeedMps };
}

/**
 * Synthesizes a complete set of retargetable humanoid animation clips (`idle`, `walk`, `kneel`,
 * `head_turn`, `reach`, plus optional `surge`) with baked PBD gown cloth and twin-braid swing physics.
 */
export async function buildHumanoidClipsWithClothAndHair(options: {
  rig: HumanoidRigDefinition;
  requestedClips?: HumanoidClipName[];
  preferCpu?: boolean;
}): Promise<CompiledHumanoidClip[]> {
  const { rig } = options;
  const clipSpecs: Record<
    HumanoidClipName,
    { durationSec: number; frames: number; loop: boolean }
  > = {
    idle: { durationSec: 2.8, frames: 25, loop: true },
    walk: { durationSec: 1.6, frames: 25, loop: true },
    kneel: { durationSec: 3.0, frames: 27, loop: false },
    head_turn: { durationSec: 2.4, frames: 23, loop: true },
    reach: { durationSec: 2.6, frames: 25, loop: false },
    surge: { durationSec: 1.8, frames: 23, loop: true },
  };

  const uniqueValidClips: HumanoidClipName[] = [];
  if (Array.isArray(options.requestedClips)) {
    const seen = new Set<HumanoidClipName>();
    for (const clip of options.requestedClips) {
      if (
        Object.prototype.hasOwnProperty.call(clipSpecs, clip) &&
        !seen.has(clip)
      ) {
        seen.add(clip);
        uniqueValidClips.push(clip);
      }
    }
  }

  const clipList: HumanoidClipName[] =
    uniqueValidClips.length >= 5
      ? uniqueValidClips
      : ['idle', 'walk', 'kneel', 'head_turn', 'reach', 'surge'];

  const compiledClips: CompiledHumanoidClip[] = [];

  for (const clipName of clipList) {
    const cfg = clipSpecs[clipName] ?? {
      durationSec: 2.0,
      frames: 21,
      loop: true,
    };
    const times = makeUniformTimes(cfg.durationSec, cfg.frames);

    // Run PBD gown cloth + twin-braid secondary motion solver across the clip timeline
    const clothAndHair = await simulateClothAndHairForClip({
      rig,
      times,
      poseAtTime: (t) =>
        sampleBodyPoseForClip(clipName, t, cfg.durationSec, rig),
      preferCpu: options.preferCpu,
    });

    // Collect per-bone keyframes across all frames
    const rotTracks = new Map<number, Quat[]>();
    const transTracks = new Map<number, Vec3[]>();

    for (let f = 0; f < times.length; f++) {
      const sample = sampleBodyPoseForClip(
        clipName,
        times[f]!,
        cfg.durationSec,
        rig
      );
      for (const [bIdx, q] of sample.rotations.entries()) {
        let arr = rotTracks.get(bIdx);
        if (!arr) {
          arr = Array.from({ length: f }, () => [0, 0, 0, 1] as Quat);
          rotTracks.set(bIdx, arr);
        }
        arr.push(q);
      }
      for (const [bIdx, arr] of rotTracks.entries()) {
        if (arr.length <= f) {
          arr.push([0, 0, 0, 1]);
        }
      }

      for (const [bIdx, tr] of sample.translations.entries()) {
        let arr = transTracks.get(bIdx);
        if (!arr) {
          const rest = rig.bones[bIdx]!.localPos;
          arr = Array.from({ length: f }, () => [...rest] as Vec3);
          transTracks.set(bIdx, arr);
        }
        arr.push(tr);
      }
      for (const [bIdx, arr] of transTracks.entries()) {
        if (arr.length <= f) {
          arr.push([...rig.bones[bIdx]!.localPos]);
        }
      }
    }

    // Merge baked PBD Gown* and Left/RightBraid* secondary-motion tracks
    for (const [bIdx, qFrames] of clothAndHair.bakedBoneRotations.entries()) {
      if (cfg.loop && qFrames.length >= 3) {
        // Seamlessly close loop on final frame
        const first = qFrames[0]!;
        qFrames[qFrames.length - 1] = normalizeQuat([...first]);
      }
      rotTracks.set(bIdx, qFrames);
    }

    const channels: HumanoidTrackChannel[] = [];

    for (const [bIdx, trFrames] of transTracks.entries()) {
      const vals = new Float32Array(trFrames.length * 3);
      for (let i = 0; i < trFrames.length; i++) {
        vals[i * 3] = trFrames[i]![0];
        vals[i * 3 + 1] = trFrames[i]![1];
        vals[i * 3 + 2] = trFrames[i]![2];
      }
      channels.push({
        boneName: rig.bones[bIdx]!.name,
        boneIndex: bIdx,
        path: 'translation',
        values: vals,
      });
    }

    for (const [bIdx, qFrames] of rotTracks.entries()) {
      const vals = new Float32Array(qFrames.length * 4);
      for (let i = 0; i < qFrames.length; i++) {
        const q = normalizeQuat(qFrames[i]!);
        vals[i * 4] = q[0];
        vals[i * 4 + 1] = q[1];
        vals[i * 4 + 2] = q[2];
        vals[i * 4 + 3] = q[3];
      }
      channels.push({
        boneName: rig.bones[bIdx]!.name,
        boneIndex: bIdx,
        path: 'rotation',
        values: vals,
      });
    }

    compiledClips.push({
      name: clipName,
      durationSec: cfg.durationSec,
      times,
      channels,
      clothBackend: clothAndHair.clothBackend,
      maxGownDisplacementM: clothAndHair.maxGownDisplacementM,
      maxBraidSwingRad: clothAndHair.maxBraidSwingRad,
      bodyCollisionsResolved: clothAndHair.bodyCollisionsResolved,
    });
  }

  return compiledClips;
}

// ============================================================================
// SPEC-EXACT BINARY GLB 2.0 PACKER + GLTF-VALIDATOR ZERO-ERROR VERIFICATION
// ============================================================================
export interface GlbValidationSummary {
  valid: boolean;
  numErrors: number;
  numWarnings: number;
  messages: string[];
}

export async function validateCharacterGlbBytes(
  glbBytes: Uint8Array
): Promise<GlbValidationSummary> {
  const gltfValidatorMod = await import('gltf-validator');
  const validateBytes =
    gltfValidatorMod.validateBytes ??
    (
      gltfValidatorMod as {
        default?: { validateBytes?: typeof gltfValidatorMod.validateBytes };
      }
    ).default?.validateBytes;
  if (typeof validateBytes !== 'function') {
    throw new Error('gltf-validator validateBytes export is unavailable.');
  }
  const report = await validateBytes(glbBytes, {
    maxIssues: 50,
  });
  const messages = (report.issues?.messages ?? []).map(
    (m: { severity?: number; code?: string; message?: string; pointer?: string }) =>
      `[${m.severity === 0 ? 'ERROR' : m.severity === 1 ? 'WARN' : 'INFO'} ${m.code ?? ''}] ${m.message ?? ''} (${m.pointer ?? ''})`
  );
  const numErrors = Number(report.issues?.numErrors ?? 0);
  const numWarnings = Number(report.issues?.numWarnings ?? 0);
  return {
    valid: numErrors === 0,
    numErrors,
    numWarnings,
    messages,
  };
}

function pad4(n: number): number {
  return (n + 3) & ~3;
}

/**
 * Packs a rigged, textured, animated Hero Character into a single binary glTF 2.0 (.glb)
 * and validates it with `gltf-validator` to guarantee 0 errors.
 */
export async function packValidatedCharacterGlb(options: {
  name: string;
  mesh: UnwrappedCharacterMesh;
  rig: HumanoidRigDefinition;
  joints0: Uint16Array;
  weights0: Float32Array;
  albedoPngBytes: Uint8Array;
  clips: CompiledHumanoidClip[];
}): Promise<{
  glbBytes: Uint8Array;
  validation: GlbValidationSummary;
}> {
  const { name, mesh, rig, joints0, weights0, albedoPngBytes, clips } = options;
  const vCount = mesh.positions.length / 3;

  // Compute exact Float32 min/max on POSITION accessor
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < vCount; i++) {
    const x = mesh.positions[i * 3]!;
    const y = mesh.positions[i * 3 + 1]!;
    const z = mesh.positions[i * 3 + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  // Ensure every Float32 normal is strictly unit length
  const cleanNormals = new Float32Array(mesh.normals.length);
  for (let i = 0; i < vCount; i++) {
    const nx = mesh.normals[i * 3]!;
    const ny = mesh.normals[i * 3 + 1]!;
    const nz = mesh.normals[i * 3 + 2]!;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-8 && Number.isFinite(len)) {
      cleanNormals[i * 3] = nx / len;
      cleanNormals[i * 3 + 1] = ny / len;
      cleanNormals[i * 3 + 2] = nz / len;
      const l2 =
        Math.hypot(
          cleanNormals[i * 3]!,
          cleanNormals[i * 3 + 1]!,
          cleanNormals[i * 3 + 2]!
        ) || 1;
      cleanNormals[i * 3] /= l2;
      cleanNormals[i * 3 + 1] /= l2;
      cleanNormals[i * 3 + 2] /= l2;
    } else {
      cleanNormals[i * 3] = 0;
      cleanNormals[i * 3 + 1] = 1;
      cleanNormals[i * 3 + 2] = 0;
    }
  }

  const binChunks: Uint8Array[] = [];
  let binOffset = 0;

  const bufferViews: Array<{
    buffer: number;
    byteOffset: number;
    byteLength: number;
    target?: number;
  }> = [];

  const accessors: Array<{
    bufferView: number;
    componentType: number;
    count: number;
    type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4' | 'MAT4';
    min?: number[];
    max?: number[];
  }> = [];

  const appendBufferView = (
    typedOrBytes: ArrayBufferView | Uint8Array,
    target?: number
  ): number => {
    const raw =
      typedOrBytes instanceof Uint8Array
        ? typedOrBytes
        : new Uint8Array(
            typedOrBytes.buffer,
            typedOrBytes.byteOffset,
            typedOrBytes.byteLength
          );
    const byteOffset = binOffset;
    const byteLength = raw.byteLength;
    const paddedLen = pad4(byteLength);

    if (paddedLen === byteLength) {
      binChunks.push(raw);
    } else {
      const padded = new Uint8Array(paddedLen);
      padded.set(raw, 0);
      binChunks.push(padded);
    }
    binOffset += paddedLen;

    const bvIndex = bufferViews.length;
    const bv: {
      buffer: number;
      byteOffset: number;
      byteLength: number;
      target?: number;
    } = {
      buffer: 0,
      byteOffset,
      byteLength,
    };
    if (target !== undefined) {
      bv.target = target;
    }
    bufferViews.push(bv);
    return bvIndex;
  };

  // 1. Mesh geometry bufferViews & accessors
  const posBv = appendBufferView(mesh.positions, 34962);
  const posAcc = accessors.length;
  accessors.push({
    bufferView: posBv,
    componentType: 5126, // FLOAT
    count: vCount,
    type: 'VEC3',
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
  });

  const normBv = appendBufferView(cleanNormals, 34962);
  const normAcc = accessors.length;
  accessors.push({
    bufferView: normBv,
    componentType: 5126,
    count: vCount,
    type: 'VEC3',
  });

  const uvBv = appendBufferView(mesh.uvs, 34962);
  const uvAcc = accessors.length;
  accessors.push({
    bufferView: uvBv,
    componentType: 5126,
    count: vCount,
    type: 'VEC2',
  });

  const jointsBv = appendBufferView(joints0, 34962);
  const jointsAcc = accessors.length;
  accessors.push({
    bufferView: jointsBv,
    componentType: 5123, // UNSIGNED_SHORT
    count: vCount,
    type: 'VEC4',
  });

  const weightsBv = appendBufferView(weights0, 34962);
  const weightsAcc = accessors.length;
  accessors.push({
    bufferView: weightsBv,
    componentType: 5126,
    count: vCount,
    type: 'VEC4',
  });

  const idxBv = appendBufferView(mesh.indices, 34963);
  const idxAcc = accessors.length;
  accessors.push({
    bufferView: idxBv,
    componentType: 5125, // UNSIGNED_INT
    count: mesh.indices.length,
    type: 'SCALAR',
  });

  // 2. Skin inverseBindMatrices (no target on bufferView!)
  const ibmBv = appendBufferView(rig.inverseBindMatrices);
  const ibmAcc = accessors.length;
  accessors.push({
    bufferView: ibmBv,
    componentType: 5126,
    count: rig.bones.length,
    type: 'MAT4',
  });

  // 3. Embedded 2048x2048 PNG image bufferView (no target!)
  const imgBv = appendBufferView(albedoPngBytes);

  // 4. Scene Graph Nodes:
  // Node 0: CharacterRoot -> children: [1 (SkinnedMesh), 2 (Hips root joint)]
  // Nodes 2 .. 2 + rig.bones.length - 1: Skeleton joints
  const BONE_NODE_OFFSET = 2;
  const boneChildren: Array<number[]> = Array.from(
    { length: rig.bones.length },
    () => []
  );
  for (const b of rig.bones) {
    if (b.parentIndex >= 0) {
      boneChildren[b.parentIndex]!.push(BONE_NODE_OFFSET + b.index);
    }
  }

  const nodes: Array<Record<string, unknown>> = [
    {
      name: `${name.replace(/\s+/g, '_')}_Root`,
      children: [1, BONE_NODE_OFFSET],
    },
    {
      name: `${name.replace(/\s+/g, '_')}_Mesh`,
      mesh: 0,
      skin: 0,
    },
  ];

  const jointNodeIndices: number[] = [];
  for (const b of rig.bones) {
    const nodeIdx = nodes.length;
    jointNodeIndices.push(nodeIdx);
    const nodeObj: Record<string, unknown> = {
      name: b.name,
      translation: [b.localPos[0], b.localPos[1], b.localPos[2]],
      rotation: [0, 0, 0, 1],
    };
    if (boneChildren[b.index]!.length > 0) {
      nodeObj.children = boneChildren[b.index]!;
    }
    nodes.push(nodeObj);
  }

  // 5. Animation clips
  const animations = clips.map((clip) => {
    const tBv = appendBufferView(clip.times);
    const tAcc = accessors.length;
    accessors.push({
      bufferView: tBv,
      componentType: 5126,
      count: clip.times.length,
      type: 'SCALAR',
      min: [clip.times[0]!],
      max: [clip.times[clip.times.length - 1]!],
    });

    const samplers: Array<{
      input: number;
      interpolation: 'LINEAR';
      output: number;
    }> = [];
    const channels: Array<{
      sampler: number;
      target: { node: number; path: 'rotation' | 'translation' };
    }> = [];

    for (const ch of clip.channels) {
      const outBv = appendBufferView(ch.values);
      const outAcc = accessors.length;
      accessors.push({
        bufferView: outBv,
        componentType: 5126,
        count: clip.times.length,
        type: ch.path === 'rotation' ? 'VEC4' : 'VEC3',
      });

      const samplerIdx = samplers.length;
      samplers.push({
        input: tAcc,
        interpolation: 'LINEAR',
        output: outAcc,
      });

      channels.push({
        sampler: samplerIdx,
        target: {
          node: BONE_NODE_OFFSET + ch.boneIndex,
          path: ch.path,
        },
      });
    }

    return {
      name: clip.name,
      samplers,
      channels,
    };
  });

  const gltfJson = {
    asset: {
      version: '2.0',
      generator: 'NorthBarn Loom3D Character Forge 2.0',
    },
    scene: 0,
    scenes: [
      {
        name: 'CharacterScene',
        nodes: [0],
      },
    ],
    nodes,
    skins: [
      {
        name: 'HumanoidRig79',
        inverseBindMatrices: ibmAcc,
        skeleton: BONE_NODE_OFFSET,
        joints: jointNodeIndices,
      },
    ],
    meshes: [
      {
        name,
        primitives: [
          {
            attributes: {
              POSITION: posAcc,
              NORMAL: normAcc,
              TEXCOORD_0: uvAcc,
              JOINTS_0: jointsAcc,
              WEIGHTS_0: weightsAcc,
            },
            indices: idxAcc,
            material: 0,
            mode: 4, // TRIANGLES
          },
        ],
      },
    ],
    materials: [
      {
        name: `${name}_AlbedoMat`,
        doubleSided: true,
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0.04,
          roughnessFactor: 0.62,
        },
      },
    ],
    textures: [
      {
        sampler: 0,
        source: 0,
      },
    ],
    samplers: [
      {
        magFilter: 9729, // LINEAR
        minFilter: 9987, // LINEAR_MIPMAP_LINEAR
        wrapS: 33071, // CLAMP_TO_EDGE
        wrapT: 33071, // CLAMP_TO_EDGE
      },
    ],
    images: [
      {
        name: `${name}_Albedo2048`,
        bufferView: imgBv,
        mimeType: 'image/png',
      },
    ],
    animations,
    bufferViews,
    accessors,
    buffers: [
      {
        byteLength: binOffset,
      },
    ],
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltfJson));
  const jsonPaddedLen = pad4(jsonBytes.byteLength);
  const binPaddedLen = pad4(binOffset);

  const totalByteLen = 12 + 8 + jsonPaddedLen + 8 + binPaddedLen;
  const glbBytes = new Uint8Array(totalByteLen);
  const dv = new DataView(glbBytes.buffer);

  // 12-byte GLB header
  dv.setUint32(0, 0x46546c67, true); // 'glTF'
  dv.setUint32(4, 2, true); // version 2
  dv.setUint32(8, totalByteLen, true);

  // JSON chunk (padded with ASCII space 0x20 per glTF 2.0 spec!)
  dv.setUint32(12, jsonPaddedLen, true);
  dv.setUint32(16, 0x4e4f534a, true); // 'JSON'
  glbBytes.fill(0x20, 20, 20 + jsonPaddedLen);
  glbBytes.set(jsonBytes, 20);

  // BIN chunk (padded with 0x00)
  const binChunkStart = 20 + jsonPaddedLen;
  dv.setUint32(binChunkStart, binPaddedLen, true);
  dv.setUint32(binChunkStart + 4, 0x004e4942, true); // 'BIN\0'
  let writePtr = binChunkStart + 8;
  for (const ch of binChunks) {
    glbBytes.set(ch, writePtr);
    writePtr += ch.byteLength;
  }

  const validation = await validateCharacterGlbBytes(glbBytes);

  return {
    glbBytes,
    validation,
  };
}
