import React, { useEffect, useRef, useState } from 'react';
import { Check, Download, ImagePlus, Play, Sparkles, Trash2, X } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { ToggleButton } from './ui/ToggleButton';
import { FormField, useFieldValidation } from './ui/FormField';
import { StatusRegion } from './ui/StatusRegion';
import {
  buildAutoStyleSwitchWorkflow,
  type ZeroApiStyleEngineId,
} from '../cloud-gpu/cloudGpuBridge';
import {
  buildCharacterForgeGlb,
  ELVEN_QUEEN_SAMPLE_SPEC,
} from '../engine/characterForge/characterForgeApi';
import {
  DEFAULT_ELVEN_SCULPT_PARAMS,
  DEFAULT_REFERENCE_CAMERAS,
  type CharacterForgeBuildResult,
  type CharacterReferenceImageInput,
  type CharacterSculptParams,
  type HumanoidClipName,
  type ReferenceCameraAlignment,
  type ReferenceViewSlot,
} from '../engine/characterForge/types';

export interface CharacterForgeModalProps {
  open: boolean;
  onClose: () => void;
  lockedStyleTitle?: string;
  lockedStylePrompt?: string;
  defaultTargetMarkId?: string;
  onMountForgedGlbToWorldSlot: (params: {
    markId: string;
    glbBlob: Blob;
    characterName: string;
    clipName: HumanoidClipName;
    cameraFraming?: 'face' | 'full';
  }) => Promise<void>;
  onTriggerMissingGlbGuard?: (markId: string) => void;
}

const VIEW_SLOT_META: Array<{
  slot: ReferenceViewSlot;
  label: string;
  hint: string;
}> = [
  { slot: 'front', label: 'Front (0°)', hint: 'Face, twin braids & bodice' },
  { slot: 'side', label: 'Side (90°)', hint: 'Nose bridge, ear & profile' },
  { slot: 'back', label: 'Back (180°)', hint: 'Back hair & gown train' },
  { slot: 'three_quarter', label: '3/4 View (38°)', hint: 'Cheek & braid drape' },
];

const CAST_SLOT_OPTIONS = [
  { id: 'mark_lead', label: 'Lead Mark (Hero Slot)' },
  { id: 'mark_costar', label: 'Co-Star Mark' },
  { id: 'mark_backline', label: 'Backline Mark' },
  { id: 'mark_prop', label: 'Stage Prop / Extra Mark' },
];

const CLIP_OPTIONS: Array<{ id: HumanoidClipName; label: string }> = [
  { id: 'walk', label: 'walk (PBD Silk Gown + Swinging Braids)' },
  { id: 'idle', label: 'idle (Breathing + Subtle Head & Gown Sway)' },
  { id: 'kneel', label: 'kneel (Mirror-Pond Kneel Pose)' },
  { id: 'head_turn', label: 'head_turn (Look Left / Right + Eye Track)' },
  { id: 'reach', label: 'reach (Starlight Pendant Hand Reach)' },
  { id: 'surge', label: 'surge (Chorus Dramatic Lift)' },
];

function createSyntheticTurnaroundDataUrl(
  slot: ReferenceViewSlot,
  sculpt: CharacterSculptParams
): string {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Transparent background outside aligned character silhouette so background never bleeds onto face/braids
  ctx.clearRect(0, 0, 256, 256);

  // Head & Neck zone (aligned with y = 1.44m..1.73m in 26° FOV camera around targetY = 0.887m -> imgV = 0.06..0.24)
  ctx.fillStyle = slot === 'back' ? sculpt.hairHex : sculpt.skinToneHex;
  ctx.beginPath();
  ctx.ellipse(128, 34, 24, 26, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(114, 52, 28, 18);

  // Twin Front Braids / Back Hair cape silhouette
  ctx.fillStyle = sculpt.hairHex;
  if (slot === 'back') {
    ctx.fillRect(98, 16, 60, 108);
  } else {
    ctx.fillRect(100, 44, 14, 68);
    ctx.fillRect(142, 44, 14, 68);
  }

  // Flowing Silk Gown Bodice & Flared Skirt (y = 0.0m..1.41m -> imgV = 0.24..0.97)
  const gownGrad = ctx.createLinearGradient(0, 66, 0, 248);
  gownGrad.addColorStop(0, sculpt.gownSilkHex);
  gownGrad.addColorStop(1, '#0d2638');
  ctx.fillStyle = gownGrad;
  ctx.beginPath();
  ctx.moveTo(96, 68);
  ctx.lineTo(160, 68);
  ctx.lineTo(192, 246);
  ctx.lineTo(64, 246);
  ctx.closePath();
  ctx.fill();

  // Gold Filigree Waist Sash & Hem Trim
  ctx.fillStyle = sculpt.gownTrimHex;
  ctx.fillRect(98, 104, 60, 7);
  ctx.fillRect(66, 238, 124, 7);

  if (slot === 'front' || slot === 'three_quarter') {
    // Subtle warm rose cheek & lip blush
    ctx.fillStyle = '#b85b64';
    ctx.fillRect(120, 42, 16, 4);
  }

  return canvas.toDataURL('image/png');
}

function CharacterForgeModalImpl({
  open,
  onClose,
  lockedStyleTitle = 'Mythic Oil & Chiaroscuro',
  lockedStylePrompt = 'Rich chiaroscuro oil brushwork, indigo starlight rim lighting, <= 84% Ruskin luminance ceiling',
  defaultTargetMarkId = 'mark_lead',
  onMountForgedGlbToWorldSlot,
  onTriggerMissingGlbGuard,
}: CharacterForgeModalProps) {
  const [name, setName] = useState<string>(ELVEN_QUEEN_SAMPLE_SPEC.name);
  const nameValidation = useFieldValidation<HTMLInputElement>({
    validate: (value) =>
      value.trim().length > 0
        ? null
        : 'Enter a character name before forging a rigged .GLB.',
  });
  const [prompt, setPrompt] = useState<string>(ELVEN_QUEEN_SAMPLE_SPEC.prompt);
  const [targetTriangles, setTargetTriangles] = useState<number>(
    ELVEN_QUEEN_SAMPLE_SPEC.targetTriangles ?? 60000
  );
  const [sculpt, setSculpt] = useState<CharacterSculptParams>(() => ({
    ...DEFAULT_ELVEN_SCULPT_PARAMS,
    ...(ELVEN_QUEEN_SAMPLE_SPEC.sculpt ?? {}),
  }));

  const [activeRefSlot, setActiveRefSlot] = useState<ReferenceViewSlot>('front');
  const [refImagesBySlot, setRefImagesBySlot] = useState<
    Partial<
      Record<
        ReferenceViewSlot,
        {
          name: string;
          dataUrl: string;
          width: number;
          height: number;
          rgbaPixels: Uint8ClampedArray;
        }
      >
    >
  >({});
  const [camerasBySlot, setCamerasBySlot] = useState<
    Record<ReferenceViewSlot, ReferenceCameraAlignment>
  >(() => structuredClone(DEFAULT_REFERENCE_CAMERAS));

  const [styleEngine, setStyleEngine] = useState<ZeroApiStyleEngineId>(
    'qwen_image_edit_style_48gb'
  );
  const [targetMarkId, setTargetMarkId] = useState<string>(defaultTargetMarkId);
  const [targetClip, setTargetClip] = useState<HumanoidClipName>('walk');

  const [building, setBuilding] = useState<boolean>(false);
  const [mounting, setMounting] = useState<boolean>(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [buildResult, setBuildResult] =
    useState<CharacterForgeBuildResult | null>(null);
  const [browserWebGpuSupported, setBrowserWebGpuSupported] =
    useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useDialogA11y({ open, onClose, containerRef: dialogRef });

  useEffect(() => {
    setTargetMarkId(defaultTargetMarkId);
  }, [defaultTargetMarkId]);

  useEffect(() => {
    let cancelled = false;
    async function checkGpu() {
      if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
        try {
          const gpu = (
            navigator as Navigator & {
              gpu?: { requestAdapter: () => Promise<unknown> };
            }
          ).gpu;
          const adapter = await gpu?.requestAdapter();
          if (!cancelled) setBrowserWebGpuSupported(Boolean(adapter));
        } catch {
          if (!cancelled) setBrowserWebGpuSupported(false);
        }
      }
    }
    if (open) {
      void checkGpu();
    }
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  const activeCam = camerasBySlot[activeRefSlot];
  const uploadedSlotList = VIEW_SLOT_META.filter((m) =>
    Boolean(refImagesBySlot[m.slot])
  );

  const updateActiveCamera = (patch: Partial<ReferenceCameraAlignment>) => {
    setCamerasBySlot((prev) => ({
      ...prev,
      [activeRefSlot]: {
        ...prev[activeRefSlot],
        ...patch,
      },
    }));
  };

  const handleLoadElvenQueenPreset = () => {
    setName(ELVEN_QUEEN_SAMPLE_SPEC.name);
    if (nameValidation.error) nameValidation.clearError();
    setPrompt(ELVEN_QUEEN_SAMPLE_SPEC.prompt);
    setTargetTriangles(ELVEN_QUEEN_SAMPLE_SPEC.targetTriangles ?? 60000);
    setSculpt({
      ...DEFAULT_ELVEN_SCULPT_PARAMS,
      ...(ELVEN_QUEEN_SAMPLE_SPEC.sculpt ?? {}),
    });
    setBuildError(null);
    setStatusMessage('Loaded Elven Queen of Starlight hero specification.');
  };

  const decodeDataUrlToRgba = (
    dataUrl: string,
    fileLabel: string,
    slot: ReferenceViewSlot
  ) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 512;
      const scale = Math.min(1, maxDim / Math.max(1, img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      setRefImagesBySlot((prev) => ({
        ...prev,
        [slot]: {
          name: fileLabel,
          dataUrl,
          width: w,
          height: h,
          rgbaPixels: imageData.data,
        },
      }));
    };
    img.src = dataUrl;
  };

  const handleUploadReferenceFile = (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setBuildError('Reference slot requires a PNG, JPEG, or WebP image.');
      return;
    }
    setBuildError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (dataUrl) {
        decodeDataUrlToRgba(dataUrl, file.name, activeRefSlot);
        setStatusMessage(
          `Attached "${file.name}" to ${activeRefSlot.toUpperCase()} projection camera.`
        );
      }
    };
    reader.readAsDataURL(file);
  };

  const handleLoad4ViewSampleReferences = () => {
    for (const { slot } of VIEW_SLOT_META) {
      const url = createSyntheticTurnaroundDataUrl(slot, sculpt);
      if (url) {
        decodeDataUrlToRgba(url, `elven_queen_${slot}.png`, slot);
      }
    }
    setStatusMessage(
      'Mounted 4-view turnaround sheets (Front, Side, Back, 3/4) ready for 2048² UV projection.'
    );
  };

  const buildReferencePayload = (): CharacterReferenceImageInput[] => {
    const list: CharacterReferenceImageInput[] = [];
    for (const { slot } of VIEW_SLOT_META) {
      const item = refImagesBySlot[slot];
      if (!item) continue;
      list.push({
        slot,
        view: slot,
        name: item.name,
        dataUrl: item.dataUrl,
        width: item.width,
        height: item.height,
        rgbaPixels: item.rgbaPixels,
        camera: camerasBySlot[slot],
      });
    }
    return list;
  };

  const handleBuildCharacter = async (): Promise<CharacterForgeBuildResult | null> => {
    if (!nameValidation.validateOnSubmit(name)) {
      return null;
    }
    setBuilding(true);
    setBuildError(null);
    setStatusMessage(
      'Evaluating 264³ sparse narrow-band SDF, sculpting facial/hand/pleat detail, baking 2048² UV albedo, solving 79-bone weights & PBD silk cloth...'
    );
    await new Promise((r) => window.setTimeout(r, 25));
    try {
      const result = await buildCharacterForgeGlb({
        name: name.trim(),
        prompt,
        targetTriangles,
        effectiveGridResolution: 264,
        textureSize: 2048,
        sculpt,
        referenceImages: buildReferencePayload(),
        clips: ['idle', 'walk', 'kneel', 'head_turn', 'reach', 'surge'],
      });
      setBuildResult(result);
      setStatusMessage(
        `Forged "${result.report.name}" (${result.report.triangleCount.toLocaleString()} tris · ${result.report.boneCount} bones · ${result.report.clipCount} clips · glTF-Validator: ${result.report.gltfValidation.numErrors} errors) in ${result.report.compileTimeMs} ms.`
      );
      return result;
    } catch (err) {
      setBuildError(
        err instanceof Error
          ? err.message
          : 'Character Forge build failed unexpectedly.'
      );
      setStatusMessage(null);
      return null;
    } finally {
      setBuilding(false);
    }
  };

  const handleBuildAndMountInWorld = async (framing: 'face' | 'full') => {
    setMounting(true);
    setBuildError(null);
    try {
      const res = buildResult ?? (await handleBuildCharacter());
      if (!res) return;
      await onMountForgedGlbToWorldSlot({
        markId: targetMarkId,
        glbBlob: res.glbBlob,
        characterName: res.report.name,
        clipName: targetClip,
        cameraFraming: framing,
      });
      onClose();
    } catch (err) {
      setBuildError(
        err instanceof Error
          ? err.message
          : 'Failed to mount rigged .GLB into WorldViewport.'
      );
    } finally {
      setMounting(false);
    }
  };

  const handleDownloadGlb = () => {
    if (!buildResult) return;
    const slug =
      buildResult.report.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '') || 'hero_character';
    const url = URL.createObjectURL(buildResult.glbBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}_rigged_2048.glb`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleExportZeroApiStyleWorkflow = () => {
    const refNames = uploadedSlotList.map((m) => refImagesBySlot[m.slot]!.name);
    const bundle = buildAutoStyleSwitchWorkflow({
      engineId: styleEngine,
      styleTitle: lockedStyleTitle,
      styleLockPrompt: lockedStylePrompt,
      subjectDescription: `${name}: ${prompt}`,
      sourceImageName: refNames[0] || 'character_turnaround_front.png',
      referenceImageNames: refNames.slice(1, 3),
    });
    const blob = new Blob([JSON.stringify(bundle.promptGraph, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${bundle.pipelineId}_${name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    setStatusMessage(
      `Exported zero-API ComfyUI 48 GB style-switch graph (${
        styleEngine === 'qwen_image_edit_style_48gb'
          ? 'Qwen-Image-Edit 2511 20B'
          : 'FLUX.1 Kontext Dev'
      }) locked to "${lockedStyleTitle}".`
    );
  };

  const activeComputePathLabel = buildResult
    ? `${
        buildResult.report.meshingBackend === 'webgpu-compute-256'
          ? 'WebGPU WGSL 264³ Sparse Compute'
          : 'WebGL2 / CPU 264³ Sparse Compute'
      } · ${
        buildResult.report.clothBackend === 'webgpu-pbd'
          ? 'WebGPU PBD Cloth'
          : 'CPU PBD Cloth'
      }`
    : browserWebGpuSupported
      ? 'WebGPU WGSL 264³ Sparse Compute Ready'
      : 'WebGL2 / CPU 264³ Sparse Compute Active (No WebGPU Adapter Detected)';

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="character-forge-modal-title"
      data-testid="character-forge-modal"
      data-theme="dark"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 overflow-y-auto"
    >
      <div className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-2xl bg-[#0F1219] border border-slate-700/90 text-slate-100 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-800 bg-[#141822]">
          <div>
            <h2
              id="character-forge-modal-title"
              className="font-display text-base font-bold text-slate-100"
            >
              Organic Hero Character Forge — 264³ SDF · 79-Bone Rig · PBD Cloth &amp; Hair
            </h2>
            <p
              data-testid="character-forge-compute-backend"
              className="text-xs font-mono-tabular text-slate-400 mt-0.5"
            >
              Active Path: {activeComputePathLabel} · UV Albedo: 2048×2048 PNG · Validator: glTF 2.0 Strict
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleLoadElvenQueenPreset}
              className="h-8 px-3 rounded-lg bg-amber-500/15 border border-amber-400/50 text-amber-200 hover:bg-amber-500/25 text-xs font-semibold cursor-pointer"
            >
              Load Elven Queen Sample
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Organic Hero Character Forge"
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column (7 cols): Identity, Sculpt Detail Layer & 1-4 Reference Camera Projection */}
          <div className="lg:col-span-7 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <FormField
                id="cf-character-name"
                label="Character Name"
                labelClassName="block text-xs font-semibold text-slate-300"
                required
                error={nameValidation.error}
                className="sm:col-span-6 space-y-1"
              >
                {(controlProps) => (
                  <input
                    ref={nameValidation.inputRef}
                    {...controlProps}
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (nameValidation.error) nameValidation.clearError();
                    }}
                    className="w-full min-h-[44px] px-3 rounded-lg bg-[#090B10] border border-border-control text-xs text-slate-100 studio-focus-ring"
                  />
                )}
              </FormField>
              <div className="sm:col-span-6 space-y-1">
                <label
                  htmlFor="cf-triangle-budget"
                  className="flex items-center justify-between text-xs font-semibold text-slate-300"
                >
                  <span>Target Triangle Budget</span>
                  <span className="font-mono-tabular text-amber-300">
                    {targetTriangles.toLocaleString()} tris
                  </span>
                </label>
                <input
                  id="cf-triangle-budget"
                  type="range"
                  min={42000}
                  max={78000}
                  step={2000}
                  value={targetTriangles}
                  onChange={(e) => setTargetTriangles(Number(e.target.value))}
                  className="studio-slider w-full"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="cf-character-prompt"
                className="block text-xs font-semibold text-slate-300"
              >
                Organic Character &amp; Costume Specification
              </label>
              <textarea
                id="cf-character-prompt"
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-border-control text-xs text-slate-100 leading-relaxed studio-focus-ring"
              />
            </div>

            {/* Sculpt Detail Layer Controls */}
            <div className="rounded-xl bg-[#141822] border border-slate-800 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-slate-200">
                  Sculpt Detail Layer (Facial Relief, 5-Finger Hands, Silk Gown Pleats &amp; Twin Braids)
                </h3>
                <div className="flex items-center gap-3 text-xs">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sculpt.twinFrontBraids}
                      onChange={(e) =>
                        setSculpt((s) => ({
                          ...s,
                          twinFrontBraids: e.target.checked,
                        }))
                      }
                    />
                    <span>Twin Front Braids</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sculpt.crownCirclet}
                      onChange={(e) =>
                        setSculpt((s) => ({
                          ...s,
                          crownCirclet: e.target.checked,
                        }))
                      }
                    />
                    <span>Royal Circlet</span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="flex justify-between text-slate-400">
                    <span>Eye Socket &amp; Lid</span>
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round(sculpt.eyeDepth * 100)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0.3}
                    max={1}
                    step={0.02}
                    value={sculpt.eyeDepth}
                    onChange={(e) =>
                      setSculpt((s) => ({
                        ...s,
                        eyeDepth: Number(e.target.value),
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </label>

                <label className="space-y-1">
                  <span className="flex justify-between text-slate-400">
                    <span>Nose Prominence</span>
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round(sculpt.noseProminence * 100)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0.3}
                    max={1}
                    step={0.02}
                    value={sculpt.noseProminence}
                    onChange={(e) =>
                      setSculpt((s) => ({
                        ...s,
                        noseProminence: Number(e.target.value),
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </label>

                <label className="space-y-1">
                  <span className="flex justify-between text-slate-400">
                    <span>Parted Lips</span>
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round(sculpt.lipFullness * 100)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0.3}
                    max={1}
                    step={0.02}
                    value={sculpt.lipFullness}
                    onChange={(e) =>
                      setSculpt((s) => ({
                        ...s,
                        lipFullness: Number(e.target.value),
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </label>

                <label className="space-y-1">
                  <span className="flex justify-between text-slate-400">
                    <span>Elven Ear Taper</span>
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round(sculpt.earPointiness * 100)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={sculpt.earPointiness}
                    onChange={(e) =>
                      setSculpt((s) => ({
                        ...s,
                        earPointiness: Number(e.target.value),
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </label>

                <label className="space-y-1">
                  <span className="flex justify-between text-slate-400">
                    <span>Silk Gown Flare</span>
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round(sculpt.gownFlare * 100)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0.3}
                    max={1}
                    step={0.02}
                    value={sculpt.gownFlare}
                    onChange={(e) =>
                      setSculpt((s) => ({
                        ...s,
                        gownFlare: Number(e.target.value),
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </label>

                <label className="space-y-1">
                  <span className="flex justify-between text-slate-400">
                    <span>Gown Fold Depth</span>
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round(sculpt.gownFoldDepth * 100)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0.2}
                    max={1}
                    step={0.02}
                    value={sculpt.gownFoldDepth}
                    onChange={(e) =>
                      setSculpt((s) => ({
                        ...s,
                        gownFoldDepth: Number(e.target.value),
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-slate-800/80 text-xs">
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-slate-400">Skin</span>
                  <input
                    type="color"
                    aria-label="Skin tone color"
                    value={sculpt.skinToneHex}
                    onChange={(e) =>
                      setSculpt((s) => ({ ...s, skinToneHex: e.target.value }))
                    }
                    className="w-6 h-6 rounded border border-border-control bg-transparent cursor-pointer studio-focus-ring"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-slate-400">Silk Gown</span>
                  <input
                    type="color"
                    aria-label="Silk gown color"
                    value={sculpt.gownSilkHex}
                    onChange={(e) =>
                      setSculpt((s) => ({ ...s, gownSilkHex: e.target.value }))
                    }
                    className="w-6 h-6 rounded border border-border-control bg-transparent cursor-pointer studio-focus-ring"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-slate-400">
                    Gold Trim<span className="sr-only"> color</span>
                  </span>
                  <input
                    type="color"
                    value={sculpt.gownTrimHex}
                    onChange={(e) =>
                      setSculpt((s) => ({ ...s, gownTrimHex: e.target.value }))
                    }
                    className="w-6 h-6 rounded border border-border-control bg-transparent cursor-pointer studio-focus-ring"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-slate-400">
                    Hair / Braids<span className="sr-only"> color</span>
                  </span>
                  <input
                    type="color"
                    value={sculpt.hairHex}
                    onChange={(e) =>
                      setSculpt((s) => ({ ...s, hairHex: e.target.value }))
                    }
                    className="w-6 h-6 rounded border border-border-control bg-transparent cursor-pointer studio-focus-ring"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-slate-400">Iris</span>
                  <input
                    type="color"
                    aria-label="Eye iris color"
                    value={sculpt.eyeIrisHex}
                    onChange={(e) =>
                      setSculpt((s) => ({ ...s, eyeIrisHex: e.target.value }))
                    }
                    className="w-6 h-6 rounded border border-border-control bg-transparent cursor-pointer studio-focus-ring"
                  />
                </label>
              </div>
            </div>

            {/* 1-4 Reference Image UV Projection & Camera Alignment Controls */}
            <div className="rounded-xl bg-[#141822] border border-slate-800 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-slate-200">
                    1–4 Reference Image Projection → 2048² UV Albedo Baker
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Project Front, Side, Back, and 3/4 reference sheets with per-camera alignment onto non-overlapping UV islands.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleLoad4ViewSampleReferences}
                  className="h-7 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-slate-200 cursor-pointer"
                >
                  Load 4-View Sample Sheets
                </button>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleUploadReferenceFile}
                className="hidden"
                aria-label={`Upload ${activeRefSlot} reference image`}
              />

              <div
                role="group"
                aria-label="Reference camera view slots"
                className="grid grid-cols-2 sm:grid-cols-4 gap-2"
              >
                {VIEW_SLOT_META.map(({ slot, label, hint }) => {
                  const active = activeRefSlot === slot;
                  const img = refImagesBySlot[slot];
                  return (
                    <ToggleButton
                      key={slot}
                      pressed={active}
                      onClick={() => setActiveRefSlot(slot)}
                      className={`p-2 rounded-lg border text-left transition-colors cursor-pointer studio-focus-ring ${
                        active
                          ? 'bg-[#1D2433] border-2 border-sky-400 text-slate-100'
                          : 'bg-[#090B10] border-slate-800 text-slate-400 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-bold text-slate-200">
                          {active && <span aria-hidden="true">✓ </span>}
                          {label}
                        </span>
                        {img && (
                          <span className="text-[10px] font-mono-tabular text-emerald-400">
                            Ready
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-400 truncate mt-0.5">
                        {img ? img.name : hint}
                      </p>
                    </ToggleButton>
                  );
                })}
              </div>

              {/* Active Camera Alignment Controls */}
              <div className="rounded-lg bg-[#090B10] border border-slate-800 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">
                    {activeRefSlot.toUpperCase()} Camera Alignment
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[var(--color-accent-sky)] text-[var(--color-accent-sky-on-fill)] hover:brightness-105 text-[11px] font-semibold cursor-pointer"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span>
                        {refImagesBySlot[activeRefSlot]
                          ? 'Replace Image'
                          : 'Upload Image'}
                      </span>
                    </button>
                    {refImagesBySlot[activeRefSlot] && (
                      <button
                        type="button"
                        onClick={() =>
                          setRefImagesBySlot((prev) => {
                            const next = { ...prev };
                            delete next[activeRefSlot];
                            return next;
                          })
                        }
                        aria-label={`Remove ${activeRefSlot} reference image`}
                        className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        updateActiveCamera(
                          DEFAULT_REFERENCE_CAMERAS[activeRefSlot]
                        )
                      }
                      className="h-7 px-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] cursor-pointer"
                    >
                      Reset Cam
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-[11px]">
                  <label className="space-y-0.5">
                    <span className="flex justify-between text-slate-400">
                      <span>Yaw (°)</span>
                      <span className="font-mono-tabular text-slate-200">
                        {activeCam.yawDeg}°
                      </span>
                    </span>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={1}
                      value={activeCam.yawDeg}
                      onChange={(e) =>
                        updateActiveCamera({ yawDeg: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="flex justify-between text-slate-400">
                      <span>Pitch (°)</span>
                      <span className="font-mono-tabular text-slate-200">
                        {activeCam.pitchDeg}°
                      </span>
                    </span>
                    <input
                      type="range"
                      min={-35}
                      max={35}
                      step={1}
                      value={activeCam.pitchDeg}
                      onChange={(e) =>
                        updateActiveCamera({ pitchDeg: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="flex justify-between text-slate-400">
                      <span>FOV (°)</span>
                      <span className="font-mono-tabular text-slate-200">
                        {activeCam.fovDeg}°
                      </span>
                    </span>
                    <input
                      type="range"
                      min={14}
                      max={55}
                      step={1}
                      value={activeCam.fovDeg}
                      onChange={(e) =>
                        updateActiveCamera({ fovDeg: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="flex justify-between text-slate-400">
                      <span>Offset X</span>
                      <span className="font-mono-tabular text-slate-200">
                        {activeCam.offsetX.toFixed(2)}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={-0.5}
                      max={0.5}
                      step={0.01}
                      value={activeCam.offsetX}
                      onChange={(e) =>
                        updateActiveCamera({ offsetX: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="flex justify-between text-slate-400">
                      <span>Offset Y</span>
                      <span className="font-mono-tabular text-slate-200">
                        {activeCam.offsetY.toFixed(2)}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={-0.5}
                      max={0.5}
                      step={0.01}
                      value={activeCam.offsetY}
                      onChange={(e) =>
                        updateActiveCamera({ offsetY: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="flex justify-between text-slate-400">
                      <span>Projection Scale</span>
                      <span className="font-mono-tabular text-slate-200">
                        {activeCam.scale.toFixed(2)}×
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0.5}
                      max={1.75}
                      step={0.02}
                      value={activeCam.scale}
                      onChange={(e) =>
                        updateActiveCamera({ scale: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column (5 cols): Build Action, Report, 2048² Albedo Preview, Tea-Ride Mount & Zero-API ComfyUI Style Switch */}
          <div className="lg:col-span-5 space-y-4">
            {/* Primary Forge Action */}
            <div className="rounded-xl bg-[#141822] border border-amber-500/40 p-4 space-y-3">
              <button
                type="button"
                disabled={building || mounting}
                onClick={() => void handleBuildCharacter()}
                className="w-full h-11 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                <span>
                  {building
                    ? 'Forging 264³ Mesh, 79-Bone Rig & PBD Cloth...'
                    : 'Build Rigged Hero .GLB'}
                </span>
              </button>

              <StatusRegion variant="alert" collapseWhenEmpty>
                {buildError && (
                  <p className="text-xs font-medium text-red-400 bg-red-950/50 border border-red-800 rounded-lg px-3 py-2">
                    {buildError}
                  </p>
                )}
              </StatusRegion>

              <StatusRegion variant="status" collapseWhenEmpty>
                {statusMessage && !buildError && (
                  <p className="text-xs text-emerald-300 leading-relaxed">
                    {statusMessage}
                  </p>
                )}
              </StatusRegion>

              {/* Build Telemetry & 2048² UV Albedo Preview */}
              {buildResult && (
                <div
                  data-testid="character-forge-report"
                  className="rounded-lg bg-[#090B10] border border-slate-800 p-3 space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-100">
                      {buildResult.report.name}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono-tabular text-emerald-400 font-semibold">
                      <Check className="w-3.5 h-3.5" />
                      glTF-Validator: {buildResult.report.gltfValidation.numErrors}{' '}
                      errors
                    </span>
                  </div>

                  <p className="font-mono-tabular text-[11px] text-slate-300">
                    {buildResult.report.triangleCount.toLocaleString()} tris ·{' '}
                    {buildResult.report.boneCount} bones ·{' '}
                    {buildResult.report.clipCount} clips ·{' '}
                    {buildResult.report.textureWidth}×
                    {buildResult.report.textureHeight} UV PNG ·{' '}
                    {(buildResult.report.byteLength / (1024 * 1024)).toFixed(2)}{' '}
                    MB
                  </p>

                  <p className="font-mono-tabular text-[11px] text-slate-400">
                    Facial Relief: Nose +
                    {(
                      buildResult.report.facialReliefMetrics
                        .noseTipOverCheekM * 1000
                    ).toFixed(1)}
                    mm · Eye Socket{' '}
                    {(
                      buildResult.report.facialReliefMetrics.eyeSocketDepthM *
                      1000
                    ).toFixed(1)}
                    mm · Lips{' '}
                    {(
                      buildResult.report.facialReliefMetrics.lipCreaseDepthM *
                      1000
                    ).toFixed(1)}
                    mm · Walk Gown Sway{' '}
                    {(
                      buildResult.report.physicsMetrics
                        .walkGownMaxDisplacementM * 100
                    ).toFixed(1)}
                    cm
                  </p>

                  <div className="flex items-center gap-3 pt-1">
                    {buildResult.albedoPreviewDataUrl && (
                      <img
                        src={buildResult.albedoPreviewDataUrl}
                        alt="Baked 2048x2048 UV Albedo Texture Preview"
                        className="w-16 h-16 rounded-lg border border-slate-700 object-cover shrink-0"
                      />
                    )}
                    <div className="space-y-1.5 flex-1 min-w-0">
                      <p className="text-[11px] text-slate-400 truncate">
                        Clips: {buildResult.report.clipNames.join(', ')}
                      </p>
                      <button
                        type="button"
                        onClick={handleDownloadGlb}
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download Rigged .GLB</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Mount into Tea-Ride WorldViewport Slot */}
            <div className="rounded-xl bg-[#141822] border border-slate-800 p-4 space-y-3">
              <h3 className="text-xs font-bold text-slate-200">
                Stage in Tea-Ride 3D WorldViewport (THREE.AnimationMixer)
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-400">Character Cast Slot</span>
                  <select
                    value={targetMarkId}
                    onChange={(e) => setTargetMarkId(e.target.value)}
                    className="w-full min-h-[44px] px-2.5 rounded-lg bg-[#090B10] border border-border-control text-xs text-slate-100 studio-focus-ring"
                  >
                    {CAST_SLOT_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400">Active Animation Clip</span>
                  <select
                    value={targetClip}
                    onChange={(e) =>
                      setTargetClip(e.target.value as HumanoidClipName)
                    }
                    className="w-full min-h-[44px] px-2.5 rounded-lg bg-[#090B10] border border-border-control text-xs text-slate-100 studio-focus-ring"
                  >
                    {CLIP_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={building || mounting}
                  onClick={() => void handleBuildAndMountInWorld('full')}
                  className="h-9 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Load &amp; Play in World</span>
                </button>
                <button
                  type="button"
                  disabled={building || mounting}
                  onClick={() => void handleBuildAndMountInWorld('face')}
                  className="h-9 px-3 rounded-lg bg-[var(--color-accent-sky)] text-[var(--color-accent-sky-on-fill)] hover:brightness-105 disabled:opacity-60 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span>Load &amp; Inspect Face Close-Up</span>
                </button>
              </div>

              {onTriggerMissingGlbGuard && (
                <button
                  type="button"
                  onClick={() => {
                    onTriggerMissingGlbGuard(targetMarkId);
                    onClose();
                  }}
                  className="w-full h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-medium text-slate-300 cursor-pointer"
                >
                  Test Strict Missing-.GLB Guard (CHARACTER_GLB_REQUIRED) on Slot
                </button>
              )}
            </div>

            {/* Zero-API ComfyUI Style Switch (Replaces Paid Nano Banana Pro) */}
            <div className="rounded-xl bg-[#141822] border border-slate-800 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-slate-200">
                  Zero-API ComfyUI Turnaround Style Switch (48 GB RunPod)
                </h3>
                <span className="text-[11px] font-mono-tabular text-amber-300">
                  $0 API Cost
                </span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Restyles turnaround reference sheets to match{' '}
                <strong className="text-slate-200">{lockedStyleTitle}</strong>{' '}
                locally in ComfyUI without paid Gemini / Nano Banana Pro calls.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Zero-API ComfyUI Style Engine"
                  value={styleEngine}
                  onChange={(e) =>
                    setStyleEngine(e.target.value as ZeroApiStyleEngineId)
                  }
                  className="flex-1 min-w-[180px] min-h-[44px] px-2.5 rounded-lg bg-[#090B10] border border-border-control text-xs text-slate-100 studio-focus-ring"
                >
                  <option value="qwen_image_edit_style_48gb">
                    Qwen-Image-Edit 2511 (20B BF16 · 3-Image Lock)
                  </option>
                  <option value="flux_kontext_style_48gb">
                    FLUX.1 Kontext Dev (BF16 · Fast Style Transfer)
                  </option>
                </select>
                <button
                  type="button"
                  onClick={handleExportZeroApiStyleWorkflow}
                  className="h-8 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 cursor-pointer whitespace-nowrap"
                >
                  Export ComfyUI Style .JSON
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export const CharacterForgeModal = React.memo(CharacterForgeModalImpl);
CharacterForgeModal.displayName = 'CharacterForgeModal';
