import type { HeadlessCharacterForgeGlobal } from './characterForgeApi';
import {
  ELVEN_QUEEN_SAMPLE_SPEC,
  type CharacterForgeSpec,
} from './types';

/**
 * Registers `window.__NBS_LOOM_CHARACTER_FORGE__` synchronously without
 * statically pulling Character Forge mesher/packer/gltf-validator modules into
 * the initial Hub entry bundle. Heavy modules are dynamically imported on first
 * `build()` or `validateGlb()` invocation.
 */
export function installLazyHeadlessCharacterForgeApi(
  mountCallback?: HeadlessCharacterForgeGlobal['mountInWorldSlot']
): HeadlessCharacterForgeGlobal {
  const api: HeadlessCharacterForgeGlobal = {
    async build(spec?: Partial<CharacterForgeSpec>) {
      const { buildCharacterForgeGlb } = await import('./characterForgeApi');
      const res = await buildCharacterForgeGlb(spec);
      return {
        glbBlob: res.glbBlob,
        report: res.report,
        glbBytes: res.glbBytes,
        albedoPreviewDataUrl: res.albedoPreviewDataUrl,
      };
    },
    getElvenQueenSampleSpec() {
      return structuredClone(ELVEN_QUEEN_SAMPLE_SPEC);
    },
    async validateGlb(bytes: Uint8Array) {
      const { validateCharacterGlbBytes } = await import('./humanoidClipsAndGlb');
      return validateCharacterGlbBytes(bytes);
    },
    mountInWorldSlot: mountCallback,
  };

  if (typeof window !== 'undefined') {
    window.__NBS_LOOM_CHARACTER_FORGE__ = api;
  }

  return api;
}
