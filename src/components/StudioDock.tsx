import React, { useEffect, useRef, useState } from 'react';
import { Tab, TabList, TabPanel, Tabs } from './ui/Tabs';
import { ToggleButton } from './ui/ToggleButton';
import { IconButton } from './ui/IconButton';
import { CompactPillButton } from './ui/CompactPillButton';
import { ColorSwatchButton } from './ui/ColorSwatchButton';
import { StatusRegion } from './ui/StatusRegion';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  Gamepad2,
  Globe,
  ImagePlus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Scissors,
  Shuffle,
  Stamp,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { SEED_ARCHETYPES } from '../engine/archetypes';
import type { ImportedGlbAsset } from '../engine/importedGlbStore';
import type { KineticMotionMode, KineticRigConfig } from '../engine/kineticRig';
import { evolveLatentOffspring, type LatentOffspring } from '../engine/latentSpace';
import type { CompiledAssembly } from '../engine/meshCompiler';
import type {
  CoEvolutionResult,
  PhysicsObjective,
  PhysicsReport,
} from '../engine/physicsSolver';
import {
  DEFAULT_LATENT_MODULATORS,
  MATERIAL_SWATCHES,
  type CrossSectionType,
  type GlobalCompilerMode,
  type LatentModulators,
  type SemanticGenome,
  type SemanticPart,
  type StudioBackdropPreset,
  type ViewportShadingMode,
} from '../engine/semanticGenome';
import {
  computeTokenEconomy,
  encodeSmgWire,
  parseSmgWireStrict,
  type SmgWireValidationError,
} from '../engine/smgWire';
import { LatentManifoldPad } from './LatentManifoldPad';
import type { CameraPreset } from './StudioViewport';
import type { DockTab } from './TopBar';

import { buildDecimatedLodGenome } from '../engine/gameMeshOptimizer';
import type {
  ActiveRendererBackend,
  RendererBackendPreference,
  WebGpuProbeReport,
  WgslRelaxResult,
} from '../engine/webgpuEngine';

export interface ReferenceImagePayload {
  mimeType: string;
  data: string; // base64 without data: prefix
  previewUrl: string;
  name: string;
}

interface StudioDockProps {
  activeTab: DockTab;
  onSelectTab?: (tab: DockTab) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  genome: SemanticGenome;
  assembly: CompiledAssembly;
  modulators: LatentModulators;
  onChangeModulators: (next: LatentModulators) => void;
  onResetModulators: () => void;
  compilerMode: GlobalCompilerMode;
  onChangeCompilerMode: (mode: GlobalCompilerMode) => void;
  shadingMode: ViewportShadingMode;
  onChangeShadingMode: (mode: ViewportShadingMode) => void;
  backdrop: StudioBackdropPreset;
  onChangeBackdrop: (backdrop: StudioBackdropPreset) => void;
  showSkeleton: boolean;
  onToggleSkeleton: () => void;
  selectedPartId: string | null;
  onSelectPart: (partId: string | null) => void;
  selectedNodeIdx: number;
  onSelectNodeIdx: (idx: number) => void;
  onReplaceGenome: (genome: SemanticGenome, nextModulators?: LatentModulators) => void;
  onSampleLatent: (coords: [number, number]) => void;
  latentBlendSummary: string;
  onCameraPreset: (preset: CameraPreset) => void;
  onSynthesize: (
    prompt: string,
    mode: 'generate' | 'mutate',
    referenceImage?: ReferenceImagePayload | null
  ) => Promise<void>;
  synthesizing: boolean;
  synthError: string | null;
  lastSynthMeta: { latencyMs: number; outputTokens: number } | null;
  physicsReport: PhysicsReport;
  showPhysicsOverlay: boolean;
  onTogglePhysicsOverlay: () => void;
  onCoEvolvePhysics: (objective: PhysicsObjective) => void;
  lastCoEvolve: CoEvolutionResult | null;
  kineticConfig: KineticRigConfig;
  onChangeKineticConfig: (next: KineticRigConfig) => void;
  onToggleKineticPlay: () => void;
  onBakeKineticPose: () => void;
  onStageInWorld: () => void;
  onSendToGameEngine: () => void;
  importedGlb: ImportedGlbAsset | null;
  glbImportError: string | null;
  onImportGlbFile: (file: File) => Promise<void>;
  onClearImportedGlb: () => void;
  rendererBackend?: RendererBackendPreference;
  activeRendererBackend?: ActiveRendererBackend;
  webGpuReport?: WebGpuProbeReport | null;
  onChangeRendererBackend?: (pref: RendererBackendPreference) => void;
  gpuFlowField?: boolean;
  onToggleGpuFlowField?: () => void;
  onRunWgslRelax?: () => Promise<WgslRelaxResult | null>;
  onOpenCharacterForge?: () => void;
}

const PROFILES: CrossSectionType[] = [
  'circle',
  'oval',
  'box',
  'hex',
  'airfoil',
  'diamond',
  'crescent',
];

const RADIAL_OPTIONS = [1, 3, 4, 5, 6, 8];

export function StudioDock({
  activeTab,
  onSelectTab,
  collapsed,
  onToggleCollapsed,
  genome,
  assembly,
  modulators,
  onChangeModulators,
  onResetModulators,
  compilerMode,
  onChangeCompilerMode,
  shadingMode,
  onChangeShadingMode,
  backdrop,
  onChangeBackdrop,
  showSkeleton,
  onToggleSkeleton,
  selectedPartId,
  onSelectPart,
  selectedNodeIdx,
  onSelectNodeIdx,
  onReplaceGenome,
  onSampleLatent,
  latentBlendSummary,
  onCameraPreset,
  onSynthesize,
  synthesizing,
  synthError,
  lastSynthMeta,
  physicsReport,
  showPhysicsOverlay,
  onTogglePhysicsOverlay,
  onCoEvolvePhysics,
  lastCoEvolve,
  kineticConfig,
  onChangeKineticConfig,
  onToggleKineticPlay,
  onBakeKineticPose,
  onStageInWorld,
  onSendToGameEngine,
  importedGlb,
  glbImportError,
  onImportGlbFile,
  onClearImportedGlb,
  rendererBackend = 'auto',
  activeRendererBackend = 'webgl2',
  webGpuReport,
  onChangeRendererBackend,
  gpuFlowField = false,
  onToggleGpuFlowField,
  onRunWgslRelax,
  onOpenCharacterForge,
}: StudioDockProps) {
  const glbFileInputRef = useRef<HTMLInputElement | null>(null);
  const [prompt, setPrompt] = useState('');
  const [synthMode, setSynthMode] = useState<'generate' | 'mutate'>('generate');
  const [referenceImage, setReferenceImage] = useState<ReferenceImagePayload | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [validationMsg, setValidationMsg] = useState<string | null>(null);
  const [offspringSeed, setOffspringSeed] = useState(0);
  const [offspring, setOffspring] = useState<LatentOffspring[]>([]);
  const [anatomySubView, setAnatomySubView] = useState<'nodes' | 'wire'>('nodes');
  const [physicsSubView, setPhysicsSubView] = useState<'physics' | 'rig'>('physics');
  const [wireDraft, setWireDraft] = useState('');
  const [wireCompileErrors, setWireCompileErrors] = useState<SmgWireValidationError[]>([]);
  const [wireCopied, setWireCopied] = useState(false);
  const [relaxNote, setRelaxNote] = useState<string | null>(null);

  const isDark = backdrop === 'foundry';

  const tokenEconomy = computeTokenEconomy(
    genome,
    assembly.totalVertices,
    assembly.totalTriangles
  );

  // Sync wire editor draft when genome changes
  useEffect(() => {
    setWireDraft(encodeSmgWire(genome));
    setWireCompileErrors([]);
  }, [genome]);

  const activePart: SemanticPart | undefined =
    genome.parts.find((p) => p.id === selectedPartId) ?? genome.parts[0];

  useEffect(() => {
    if (activePart && selectedNodeIdx >= activePart.nodes.length) {
      onSelectNodeIdx(0);
    }
  }, [activePart, selectedNodeIdx, onSelectNodeIdx]);

  const handleAttachReferenceImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setValidationMsg('Please upload a PNG, JPG, or WebP sketch or photo.');
      return;
    }
    setValidationMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      // Downscale large images cleanly via offscreen canvas so multimodal upload is instant
      const img = new Image();
      img.onload = () => {
        const maxSide = 896;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          const outUrl = canvas.toDataURL('image/jpeg', 0.86);
          const base64 = outUrl.split(',')[1] ?? '';
          setReferenceImage({
            mimeType: 'image/jpeg',
            data: base64,
            previewUrl: outUrl,
            name: file.name,
          });
        }
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSubmitPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() && !referenceImage) {
      setValidationMsg('Enter a concept or attach a reference sketch before synthesizing.');
      return;
    }
    setValidationMsg(null);
    await onSynthesize(prompt.trim(), synthMode, referenceImage);
  };

  const handleEvolveZeroToken = () => {
    const nextSeed = offspringSeed + 1;
    setOffspringSeed(nextSeed);
    setOffspring(evolveLatentOffspring(genome, modulators, nextSeed));
  };

  const updateActivePart = (updater: (part: SemanticPart) => SemanticPart) => {
    if (!activePart) return;
    const nextParts = genome.parts.map((p) =>
      p.id === activePart.id ? updater(structuredClone(p)) : p
    );
    onReplaceGenome({ ...genome, parts: nextParts });
  };

  const addCarveCutPart = () => {
    const core =
      genome.parts.find((p) => p.booleanOp !== 'subtract' && p.role === 'core') ??
      genome.parts[0];
    const centerNode = core?.nodes[Math.floor((core.nodes.length - 1) / 2)];
    const cx = centerNode?.pos[0] ?? 0;
    const cy = centerNode?.pos[1] ?? 1.0;
    const cz = centerNode?.pos[2] ?? 0;
    const r = Math.max(0.08, Math.min(0.28, (centerNode?.radius ?? 0.25) * 0.62));
    const cutId = `carve_${Date.now().toString(36).slice(-4)}`;
    const newCutter: SemanticPart = {
      id: cutId,
      name: 'Boolean Carve Cut',
      role: 'sensor',
      mirrorX: false,
      topology: 'sdf_smooth',
      booleanOp: 'subtract',
      blendSmoothness: 0.06,
      material: { color: '#ef4444', roughness: 0.4, metalness: 0.1 },
      nodes: [
        { id: `${cutId}_0`, pos: [cx, cy, cz - r * 2.2], radius: r, aspect: 1.0, profile: 'oval' },
        { id: `${cutId}_1`, pos: [cx, cy, cz + r * 2.2], radius: r, aspect: 1.0, profile: 'oval' },
      ],
    };
    onReplaceGenome({ ...genome, parts: [...genome.parts, newCutter] });
    onSelectPart(cutId);
    onSelectNodeIdx(0);
    if (!showSkeleton) {
      onToggleSkeleton();
    }
  };

  const deleteActivePart = () => {
    if (!activePart || genome.parts.length <= 1) return;
    const nextParts = genome.parts.filter((p) => p.id !== activePart.id);
    onSelectPart(nextParts[0]?.id ?? null);
    onSelectNodeIdx(0);
    onReplaceGenome({ ...genome, parts: nextParts });
  };

  const addNodeToActivePart = () => {
    if (!activePart || activePart.nodes.length >= 10) return;
    updateActivePart((p) => {
      const last = p.nodes[p.nodes.length - 1];
      const prev = p.nodes[p.nodes.length - 2] ?? last;
      const dx = (last.pos[0] - prev.pos[0]) * 0.65;
      const dy = (last.pos[1] - prev.pos[1]) * 0.65 || 0.25;
      const dz = (last.pos[2] - prev.pos[2]) * 0.65;
      p.nodes.push({
        id: `${p.id}_n${p.nodes.length}`,
        pos: [
          Number((last.pos[0] + dx).toFixed(2)),
          Number((last.pos[1] + dy).toFixed(2)),
          Number((last.pos[2] + dz).toFixed(2)),
        ],
        radius: Number(Math.max(0.03, last.radius * 0.78).toFixed(3)),
        aspect: last.aspect ?? 1,
        profile: last.profile ?? 'circle',
        sharpness: last.sharpness ?? 0.2,
      });
      return p;
    });
    onSelectNodeIdx(activePart.nodes.length);
  };

  const handleApplyWire = () => {
    const parsed = parseSmgWireStrict(wireDraft, genome.name);
    if (!parsed.ok) {
      setWireCompileErrors(parsed.errors);
      return;
    }
    setWireCompileErrors([]);
    onReplaceGenome(parsed.genome);
  };

  const handleCopyWire = async () => {
    try {
      await navigator.clipboard.writeText(wireDraft);
      setWireCopied(true);
      setTimeout(() => setWireCopied(false), 1600);
    } catch {
      // Clipboard API unavailable in restricted iframe
    }
  };

  const panelBg = isDark
    ? 'bg-[#1b1f27]/96 border-slate-700/85 text-slate-100'
    : 'bg-white/96 border-slate-200/95 text-slate-900';

  const mutedText = isDark ? 'text-slate-400' : 'text-slate-500';
  const subtleSurface = isDark
    ? 'bg-[#232833] border-slate-700/80'
    : 'bg-slate-50 border-slate-200/90';

  const sidebarTabs: { id: DockTab; label: string }[] = [
    { id: 'synthesize', label: 'Synthesize' },
    { id: 'latent', label: 'Latent Space' },
    { id: 'anatomy', label: 'Anatomy' },
    { id: 'physics', label: 'Physics & Rig' },
    { id: 'render', label: 'Render' },
  ];

  if (collapsed) {
    return (
      <aside
        aria-label="Sculpt and Rig Controls (Collapsed)"
        className={`w-full h-11 md:w-12 md:h-full border-t md:border-t-0 md:border-r flex md:flex-col items-center justify-between md:justify-start px-3 md:px-0 md:py-3 gap-2 shrink-0 ${panelBg}`}
      >
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-expanded={false}
          title="Expand Sculpt & Rig Sidebar [H]"
          className={`flex items-center gap-1.5 px-2.5 py-1.5 md:p-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${subtleSurface}`}
        >
          <ChevronRight className="w-4 h-4" aria-hidden="true" />
          <span className="md:sr-only">Show Controls</span>
          <span className="sr-only"> for studio</span>
        </button>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Sculpt and Rig Controls"
      className={`w-full md:w-[396px] xl:w-[424px] h-[45vh] md:h-full border-t md:border-t-0 md:border-r flex flex-col overflow-hidden shrink-0 ${panelBg}`}
    >
      {/* Sidebar Header */}
      <div
        className={`px-4 py-2.5 border-b flex items-center justify-between gap-2 shrink-0 ${
          isDark ? 'border-slate-800' : 'border-slate-200'
        }`}
      >
        <span className="text-xs font-semibold tracking-tight truncate">
          Sculpt &amp; Rig Controls
        </span>
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-expanded={true}
          aria-label="Hide studio controls"
          title="Collapse Sidebar [H]"
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${subtleSurface}`}
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>Hide</span>
        </button>
      </div>

      {/* Sidebar Section Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(next) => onSelectTab?.(next as DockTab)}
      >
      {onSelectTab && (
        <TabList
          aria-label="Sculpt inspector sections"
          className={`px-3 py-2 border-b flex flex-wrap gap-1 shrink-0 ${
            isDark ? 'border-slate-800/90' : 'border-slate-200/90'
          }`}
        >
          {sidebarTabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <Tab
                key={t.id}
                value={t.id}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? isDark
                      ? 'bg-slate-100 text-slate-950 font-semibold'
                      : 'bg-slate-900 text-white font-semibold'
                    : mutedText
                }`}
              >
                {t.label}
              </Tab>
            );
          })}
        </TabList>
      )}

      {/* Scrollable Sidebar Controls Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4">
        {/* TAB 1: SYNTHESIZE (AI SMG-Wire + Zero-Token Offspring + Seed Archetypes) */}
        <TabPanel value="synthesize" className="flex flex-col gap-3">
            <form
              onSubmit={handleSubmitPrompt}
              className="flex flex-wrap items-center gap-2"
            >
                <div
                  className={`flex items-center p-0.5 rounded-lg border shrink-0 ${subtleSurface}`}
                  role="group"
                  aria-label="Synthesis mode"
                >
                  <ToggleButton
                    pressed={synthMode === 'generate'}
                    onClick={() => setSynthMode('generate')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap studio-focus-ring ${
                      synthMode === 'generate'
                        ? isDark
                          ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                          : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                        : mutedText
                    }`}
                  >
                    {synthMode === 'generate' && (
                      <span aria-hidden="true">✓ </span>
                    )}
                    New Form
                  </ToggleButton>
                  <ToggleButton
                    pressed={synthMode === 'mutate'}
                    onClick={() => setSynthMode('mutate')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap studio-focus-ring ${
                      synthMode === 'mutate'
                        ? isDark
                          ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                          : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                        : mutedText
                    }`}
                  >
                    {synthMode === 'mutate' && (
                      <span aria-hidden="true">✓ </span>
                    )}
                    Evolve Current
                  </ToggleButton>
                </div>

                <label htmlFor="loom-prompt-input" className="sr-only">
                  Describe a 3D form or morphogenetic transformation
                </label>
                <input
                  id="loom-prompt-input"
                  type="text"
                  value={prompt}
                  onChange={(e) => {
                    setPrompt(e.target.value);
                    if (validationMsg) setValidationMsg(null);
                  }}
                  placeholder={
                    referenceImage
                      ? 'Optional note for sketch tracing (e.g., carve hollow visor & brushed bronze)...'
                      : synthMode === 'generate'
                        ? 'Describe any 3D form or attach a sketch (e.g., mech helmet with carved visor)...'
                        : 'Describe how to evolve this sculpture (e.g., carve intake vents & swept wings)...'
                  }
                  className={`flex-1 min-w-[180px] h-9 px-3.5 text-sm font-medium rounded-lg border border-border-control placeholder:font-normal placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-blue-600 ${
                    isDark
                      ? 'bg-[#14171d] text-slate-100'
                      : 'bg-white text-slate-900'
                  }`}
                />

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleAttachReferenceImage}
                  className="hidden"
                  aria-label="Upload reference sketch or photo for Image-to-Wire"
                />

                {referenceImage ? (
                  <div
                    className={`flex items-center gap-1.5 min-h-[44px] pl-1 pr-2 rounded-lg border shrink-0 ${subtleSurface}`}
                  >
                    <img
                      src={referenceImage.previewUrl}
                      alt="Reference sketch"
                      className="w-7 h-7 rounded object-cover"
                    />
                    <span className="text-[11px] font-medium max-w-[72px] truncate">
                      {referenceImage.name}
                    </span>
                    <IconButton
                      onClick={() => setReferenceImage(null)}
                      aria-label="Remove reference image"
                      className="rounded hover:bg-slate-200/60"
                    >
                      <X className="w-3.5 h-3.5" />
                    </IconButton>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach a reference sketch or photo to trace directly into SMG-Wire"
                    className={`flex items-center gap-1.5 h-9 px-3 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      isDark
                        ? 'bg-[#232833] border-slate-700 text-slate-200 hover:bg-[#2c3342]'
                        : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    <span>Trace Image</span>
                  </button>
                )}

                <button
                  type="submit"
                  disabled={synthesizing}
                  className="h-9 px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {synthesizing
                    ? 'Synthesizing...'
                    : referenceImage
                      ? 'Trace to Wire'
                      : 'Synthesize'}
                </button>
              </form>

              <StatusRegion variant="alert" collapseWhenEmpty>
                {(validationMsg || synthError) && (
                  <p className="text-xs font-medium text-[var(--color-status-danger)]">
                    {validationMsg ?? synthError}
                  </p>
                )}
              </StatusRegion>

              {/* Seed Archetypes + Zero-Token Evolution + Stage in World Row */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label="Seed archetypes"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  <span className={`text-xs font-medium mr-1 ${mutedText}`}>Seeds:</span>
                  {SEED_ARCHETYPES.map((arch) => {
                    const isCurrent = genome.id === arch.id;
                    return (
                      <ToggleButton
                        key={arch.id}
                        pressed={isCurrent}
                        onClick={() => {
                          setOffspring([]);
                          onReplaceGenome(structuredClone(arch), {
                            ...DEFAULT_LATENT_MODULATORS,
                          });
                        }}
                        className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap studio-focus-ring ${
                          isCurrent
                            ? isDark
                              ? 'bg-slate-100 text-slate-950 border-2 border-slate-100 font-semibold underline underline-offset-2'
                              : 'bg-slate-900 text-white border-2 border-slate-900 font-semibold underline underline-offset-2'
                            : isDark
                              ? 'bg-[#232833] border-slate-700 text-slate-200 hover:bg-[#2c3342]'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {isCurrent && <span aria-hidden="true">✓ </span>}
                        {arch.name.split(' ')[0]}
                      </ToggleButton>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    ref={glbFileInputRef}
                    type="file"
                    accept=".glb,.gltf"
                    className="hidden"
                    aria-label="Import Blender GLB or GLTF mesh"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) {
                        await onImportGlbFile(file);
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => glbFileInputRef.current?.click()}
                    className={`flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      importedGlb
                        ? isDark
                          ? 'bg-amber-500/20 border-amber-400/60 text-amber-200 hover:bg-amber-500/30'
                          : 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                        : isDark
                          ? 'bg-[#232833] border-slate-700 text-slate-200 hover:bg-[#2c3342]'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                    title="Import any real .GLB or .GLTF mesh from Blender to stage in Cinema or play in Game Engine"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{importedGlb ? `GLB: ${importedGlb.name}` : 'Import .GLB'}</span>
                  </button>
                  {importedGlb && (
                    <button
                      type="button"
                      onClick={onClearImportedGlb}
                      aria-label="Clear imported GLB mesh"
                      className={`px-2 py-1 text-xs font-medium rounded-lg border cursor-pointer ${
                        isDark
                          ? 'bg-[#232833] border-slate-700 text-slate-300 hover:text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Clear GLB
                    </button>
                  )}
                  {onOpenCharacterForge && (
                    <button
                      type="button"
                      onClick={onOpenCharacterForge}
                      className={`flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                        isDark
                          ? 'bg-amber-500/20 border-amber-400/60 text-amber-200 hover:bg-amber-500/30'
                          : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                      }`}
                    >
                      <span>Character Forge</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleEvolveZeroToken}
                    className={`flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      isDark
                        ? 'bg-blue-500/15 border-blue-400/40 text-blue-300 hover:bg-blue-500/25'
                        : 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100'
                    }`}
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                    <span>Mutate 4 (0 Tokens)</span>
                  </button>
                  <button
                    type="button"
                    onClick={onStageInWorld}
                    className={`flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      isDark
                        ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300 hover:bg-emerald-500/25'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>Stage in World</span>
                  </button>
                  <button
                    type="button"
                    onClick={onSendToGameEngine}
                    className={`flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      isDark
                        ? 'bg-sky-500/15 border-sky-400/40 text-sky-300 hover:bg-sky-500/25'
                        : 'bg-sky-50 border-sky-200 text-sky-700 hover:bg-sky-100'
                    }`}
                  >
                    <Gamepad2 className="w-3.5 h-3.5" />
                    <span>Send to Game Engine</span>
                  </button>
                </div>
              </div>

              <StatusRegion variant="alert" collapseWhenEmpty>
                {glbImportError && (
                  <p className="text-xs font-medium text-[var(--color-status-danger)]">
                    {glbImportError}
                  </p>
                )}
              </StatusRegion>

              {/* Zero-Token Morphogenetic Offspring Strip */}
              {offspring.length > 0 && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  {offspring.map((child) => (
                    <button
                      key={child.id}
                      type="button"
                      onClick={() =>
                        onReplaceGenome(
                          structuredClone(child.genome),
                          child.modulators
                        )
                      }
                      className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                        isDark
                          ? 'bg-[#232833] border-slate-700 hover:border-blue-400'
                          : 'bg-slate-50 border-slate-200 hover:border-slate-900 hover:bg-white'
                      }`}
                    >
                      <div className="text-xs font-semibold truncate">{child.label}</div>
                      <div className={`text-[11px] truncate ${mutedText}`}>
                        {child.subtitle}
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {/* Quiet Unboxed Token Economy Line */}
              <div
                className={`flex flex-wrap items-center justify-between gap-2 pt-1 border-t text-xs font-mono-tabular ${
                  isDark ? 'border-slate-800 text-slate-400' : 'border-slate-100 text-slate-500'
                }`}
              >
                <span>
                  SMG-Wire: {tokenEconomy.wireTokens} tokens · {tokenEconomy.vsJsonSavingsPct}%
                  leaner than JSON · {tokenEconomy.vsObjCompressionX}× smaller than OBJ
                </span>
                <span>
                  {lastSynthMeta
                    ? `Last AI call: ${lastSynthMeta.outputTokens} tokens in ${(lastSynthMeta.latencyMs / 1000).toFixed(1)}s`
                    : `Local mesh compile: ${assembly.compileTimeMs}ms`}
                </span>
              </div>
        </TabPanel>

          {/* TAB 2: LATENT SPACE & NON-HUMAN MORPHOGENETIC FIELDS */}
          <TabPanel value="latent" className="flex flex-col gap-4">
              <div>
                <LatentManifoldPad
                  coords={genome.latentCoords}
                  onChange={onSampleLatent}
                  blendSummary={latentBlendSummary}
                  isDark={isDark}
                />
              </div>

              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">
                    Morphogenetic Field Operators
                  </span>
                  <CompactPillButton
                    onClick={onResetModulators}
                    className={`rounded-lg text-xs font-medium hover:underline ${mutedText}`}
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset Fields</span>
                  </CompactPillButton>
                </div>

                <div className="grid grid-cols-2 gap-x-5 gap-y-2.5">
                  <label className="flex flex-col gap-1">
                    <div className="flex justify-between text-xs">
                      <span className={mutedText}>Organic ↔ Faceted</span>
                      <span className="font-mono-tabular">
                        {modulators.organicHardness.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={modulators.organicHardness}
                      onChange={(e) =>
                        onChangeModulators({
                          ...modulators,
                          organicHardness: Number(e.target.value),
                        })
                      }
                      className="studio-slider w-full"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <div className="flex justify-between text-xs">
                      <span className={mutedText}>Slender ↔ Monolithic</span>
                      <span className="font-mono-tabular">
                        {modulators.massScale.toFixed(2)}×
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.65}
                      max={1.45}
                      step={0.05}
                      value={modulators.massScale}
                      onChange={(e) =>
                        onChangeModulators({
                          ...modulators,
                          massScale: Number(e.target.value),
                        })
                      }
                      className="studio-slider w-full"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <div className="flex justify-between text-xs">
                      <span className={mutedText}>Harmonic Eigen-Field</span>
                      <span className="font-mono-tabular">
                        {Math.round(modulators.harmonicAmp * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.04}
                      value={modulators.harmonicAmp}
                      onChange={(e) =>
                        onChangeModulators({
                          ...modulators,
                          harmonicAmp: Number(e.target.value),
                        })
                      }
                      className="studio-slider w-full"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <div className="flex justify-between text-xs">
                      <span className={mutedText}>Helical Torsion</span>
                      <span className="font-mono-tabular">
                        {modulators.helicalTwist.toFixed(2)} rad
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-2.2}
                      max={2.2}
                      step={0.1}
                      value={modulators.helicalTwist}
                      onChange={(e) =>
                        onChangeModulators({
                          ...modulators,
                          helicalTwist: Number(e.target.value),
                        })
                      }
                      className="studio-slider w-full"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <div className="flex justify-between text-xs">
                      <span className={mutedText}>Explode Anatomy</span>
                      <span className="font-mono-tabular">
                        {Math.round(modulators.explodeAmount * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={modulators.explodeAmount}
                      onChange={(e) =>
                        onChangeModulators({
                          ...modulators,
                          explodeAmount: Number(e.target.value),
                        })
                      }
                      className="studio-slider w-full"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <div className="flex justify-between text-xs">
                      <span className={mutedText}>Asymmetric Tension</span>
                      <span className="font-mono-tabular">
                        {Math.round(modulators.symmetryBreak * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={modulators.symmetryBreak}
                      onChange={(e) =>
                        onChangeModulators({
                          ...modulators,
                          symmetryBreak: Number(e.target.value),
                        })
                      }
                      className="studio-slider w-full"
                    />
                  </label>
                </div>

                {/* Radial C_n Symmetry & Golden-Angle Fractal Branching */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`text-xs ${mutedText}`}>Radial Fold:</span>
                    <div
                      className={`flex flex-wrap items-center p-0.5 rounded-lg border ${subtleSurface}`}
                    >
                      {RADIAL_OPTIONS.map((n) => (
                        <CompactPillButton
                          key={n}
                          aria-pressed={modulators.radialSymmetry === n}
                          onClick={() =>
                            onChangeModulators({ ...modulators, radialSymmetry: n })
                          }
                          className={`text-xs font-mono-tabular rounded-md transition-colors ${
                            modulators.radialSymmetry === n
                              ? isDark
                                ? 'bg-slate-100 text-slate-950 font-semibold'
                                : 'bg-slate-900 text-white font-semibold'
                              : mutedText
                          }`}
                        >
                          {n === 1 ? 'Bi' : `${n}×`}
                        </CompactPillButton>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`text-xs ${mutedText}`}>Phyllotaxis:</span>
                    <div
                      className={`flex flex-wrap items-center p-0.5 rounded-lg border ${subtleSurface}`}
                    >
                      {[0, 1, 2].map((d) => (
                        <CompactPillButton
                          key={d}
                          aria-pressed={modulators.fractalDepth === d}
                          onClick={() =>
                            onChangeModulators({ ...modulators, fractalDepth: d })
                          }
                          className={`text-xs rounded-md transition-colors ${
                            modulators.fractalDepth === d
                              ? isDark
                                ? 'bg-slate-100 text-slate-950 font-semibold'
                                : 'bg-slate-900 text-white font-semibold'
                              : mutedText
                          }`}
                        >
                          {d === 0 ? 'Off' : `L${d}`}
                        </CompactPillButton>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
          </TabPanel>

          {/* TAB 3: ANATOMY, NODES & SMG-WIRE PROTOCOL */}
          <TabPanel value="anatomy" className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <div
                  role="group"
                  aria-label="Anatomy sub-view"
                  className={`flex items-center p-0.5 rounded-lg border ${subtleSurface}`}
                >
                  <ToggleButton
                    pressed={anatomySubView === 'nodes'}
                    onClick={() => setAnatomySubView('nodes')}
                    className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer studio-focus-ring ${
                      anatomySubView === 'nodes'
                        ? isDark
                          ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                          : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                        : mutedText
                    }`}
                  >
                    {anatomySubView === 'nodes' && (
                      <span aria-hidden="true">✓ </span>
                    )}
                    Parts &amp; Nodes
                  </ToggleButton>
                  <ToggleButton
                    pressed={anatomySubView === 'wire'}
                    onClick={() => setAnatomySubView('wire')}
                    className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer studio-focus-ring ${
                      anatomySubView === 'wire'
                        ? isDark
                          ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                          : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                        : mutedText
                    }`}
                  >
                    {anatomySubView === 'wire' && (
                      <span aria-hidden="true">✓ </span>
                    )}
                    SMG-Wire Protocol
                  </ToggleButton>
                </div>

                <div className="flex items-center gap-2">
                  {showSkeleton && (
                    <span className={`hidden sm:inline text-[11px] ${mutedText}`}>
                      Drag joints in 3D · Drag amber ring to scale radius
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={addCarveCutPart}
                    className={`flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer transition-colors whitespace-nowrap ${
                      isDark
                        ? 'bg-rose-500/15 border-rose-400/40 text-rose-300 hover:bg-rose-500/25'
                        : 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'
                    }`}
                  >
                    <Scissors className="w-3 h-3" />
                    <span>+ Carve Cut</span>
                  </button>
                  <ToggleButton
                    pressed={showSkeleton}
                    onClick={onToggleSkeleton}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer transition-colors whitespace-nowrap studio-focus-ring ${
                      showSkeleton
                        ? 'bg-blue-600 text-white border-2 border-blue-300 font-semibold underline underline-offset-2'
                        : isDark
                          ? 'bg-[#232833] border-slate-700 text-slate-200'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    {showSkeleton && <span aria-hidden="true">✓ </span>}
                    3D Skeleton Drag
                  </ToggleButton>
                </div>
              </div>

              {anatomySubView === 'nodes' && activePart && (
                <div className="flex flex-col gap-3.5">
                  {/* Parts selector column */}
                  <div
                    role="group"
                    aria-label="Sculpt parts"
                    className="grid grid-cols-2 gap-1.5 max-h-44 overflow-y-auto pr-1"
                  >
                    {genome.parts.map((part) => {
                      const isSel = part.id === activePart.id;
                      const isCut = part.booleanOp === 'subtract';
                      return (
                        <ToggleButton
                          key={part.id}
                          pressed={isSel}
                          onClick={() => {
                            onSelectPart(part.id);
                            onSelectNodeIdx(0);
                          }}
                          className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-left cursor-pointer border transition-colors studio-focus-ring ${
                            isSel
                              ? isCut
                                ? 'bg-rose-600 text-white border-2 border-rose-300'
                                : isDark
                                  ? 'bg-blue-600/20 border-2 border-blue-400 text-white'
                                  : 'bg-slate-900 text-white border-2 border-slate-900'
                              : isCut
                                ? isDark
                                  ? 'bg-rose-950/40 border-rose-800/70 text-rose-200 hover:bg-rose-950/70'
                                  : 'bg-rose-50/70 border-rose-200 text-rose-800 hover:bg-rose-100/70'
                                : isDark
                                  ? 'bg-[#232833] border-slate-700/70 text-slate-300 hover:bg-[#2b3140]'
                                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <span className="truncate font-medium">
                            {isSel && <span aria-hidden="true">✓ </span>}
                            {isCut ? `− ${part.name}` : part.name}
                          </span>
                          <span className="font-mono-tabular opacity-75 ml-2 shrink-0">
                            {isCut ? 'CARVE' : `${part.nodes.length}n · ${part.mirrorX ? '2×' : '1×'}`}
                          </span>
                        </ToggleButton>
                      );
                    })}
                  </div>

                  {/* Active part & node controls */}
                  <div className="flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold">{activePart.name}</span>
                        <CompactPillButton
                          onClick={() =>
                            updateActivePart((p) => ({
                              ...p,
                              booleanOp: p.booleanOp === 'subtract' ? 'add' : 'subtract',
                              topology:
                                p.booleanOp === 'subtract' ? p.topology : 'sdf_smooth',
                            }))
                          }
                          className={`text-[11px] font-medium rounded border ${
                            activePart.booleanOp === 'subtract'
                              ? 'bg-rose-600 text-white border-rose-600'
                              : subtleSurface
                          }`}
                        >
                          {activePart.booleanOp === 'subtract' ? 'Carve Cut (−)' : 'Solid (+)'}
                        </CompactPillButton>
                        <CompactPillButton
                          aria-pressed={activePart.mirrorX}
                          onClick={() =>
                            updateActivePart((p) => ({ ...p, mirrorX: !p.mirrorX }))
                          }
                          className={`text-[11px] font-medium rounded border ${
                            activePart.mirrorX
                              ? 'bg-blue-600 text-white border-blue-600'
                              : subtleSurface
                          }`}
                        >
                          Mirror X
                        </CompactPillButton>
                        {activePart.booleanOp !== 'subtract' && (
                          <CompactPillButton
                            onClick={() =>
                              updateActivePart((p) => ({
                                ...p,
                                topology:
                                  p.topology === 'sdf_smooth' ? 'loft' : 'sdf_smooth',
                              }))
                            }
                            className={`text-[11px] font-medium rounded border ${subtleSurface}`}
                          >
                            {activePart.topology === 'sdf_smooth'
                              ? 'Smooth SDF'
                              : 'Quad Loft'}
                          </CompactPillButton>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <CompactPillButton
                          onClick={addNodeToActivePart}
                          className={`text-xs rounded border ${subtleSurface}`}
                        >
                          <Plus className="w-3 h-3" />
                          <span>Node</span>
                        </CompactPillButton>
                        <IconButton
                          onClick={deleteActivePart}
                          disabled={genome.parts.length <= 1}
                          aria-label={`Delete part ${activePart.name}`}
                          className="rounded border border-slate-200 text-slate-500 hover:text-red-600 disabled:opacity-40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </IconButton>
                      </div>
                    </div>

                    {/* Material Swatches */}
                    {activePart.booleanOp !== 'subtract' && (
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-xs mr-1 ${mutedText}`}>Finish:</span>
                        {MATERIAL_SWATCHES.map((sw) => (
                          <ColorSwatchButton
                            key={sw.id}
                            color={sw.color}
                            selected={
                              activePart.material.color.toLowerCase() ===
                              sw.color.toLowerCase()
                            }
                            onClick={() =>
                              updateActivePart((p) => ({
                                ...p,
                                material: {
                                  color: sw.color,
                                  roughness: sw.roughness,
                                  metalness: sw.metalness,
                                  clearcoat: sw.clearcoat,
                                },
                              }))
                            }
                            title={sw.label}
                            aria-label={`Apply ${sw.label} material to ${activePart.name}`}
                          />
                        ))}
                      </div>
                    )}

                    {/* Spine Node Selector + Radius/Profile/Y Sliders */}
                    {activePart.nodes[selectedNodeIdx] && (
                      <div className="flex flex-col gap-2 pt-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`text-xs ${mutedText}`}>Spine:</span>
                          {activePart.nodes.map((node, ni) => (
                            <CompactPillButton
                              key={node.id}
                              aria-pressed={selectedNodeIdx === ni}
                              onClick={() => onSelectNodeIdx(ni)}
                              className={`text-xs font-mono-tabular rounded border ${
                                selectedNodeIdx === ni
                                  ? 'bg-blue-600 text-white border-blue-600'
                                  : subtleSurface
                              }`}
                            >
                              N{ni + 1}
                            </CompactPillButton>
                          ))}
                          <select
                            aria-label="Node cross-section profile"
                            value={activePart.nodes[selectedNodeIdx].profile ?? 'circle'}
                            onChange={(e) =>
                              updateActivePart((p) => {
                                p.nodes[selectedNodeIdx].profile = e.target
                                  .value as CrossSectionType;
                                return p;
                              })
                            }
                            className={`ml-auto min-h-[44px] text-xs px-2 py-0.5 rounded border cursor-pointer ${subtleSurface}`}
                          >
                            {PROFILES.map((pr) => (
                              <option key={pr} value={pr}>
                                Profile: {pr}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="grid grid-cols-3 gap-3">
                          <label className="flex flex-col gap-0.5">
                            <span className={`text-[11px] font-mono-tabular ${mutedText}`}>
                              Radius {activePart.nodes[selectedNodeIdx].radius.toFixed(2)}m
                            </span>
                            <input
                              type="range"
                              min={0.03}
                              max={0.85}
                              step={0.01}
                              value={activePart.nodes[selectedNodeIdx].radius}
                              onChange={(e) =>
                                updateActivePart((p) => {
                                  p.nodes[selectedNodeIdx].radius = Number(e.target.value);
                                  return p;
                                })
                              }
                              className="studio-slider w-full"
                            />
                          </label>

                          <label className="flex flex-col gap-0.5">
                            <span className={`text-[11px] font-mono-tabular ${mutedText}`}>
                              X {activePart.nodes[selectedNodeIdx].pos[0].toFixed(2)}m
                            </span>
                            <input
                              type="range"
                              min={-2.0}
                              max={2.0}
                              step={0.04}
                              value={activePart.nodes[selectedNodeIdx].pos[0]}
                              onChange={(e) =>
                                updateActivePart((p) => {
                                  p.nodes[selectedNodeIdx].pos[0] = Number(e.target.value);
                                  return p;
                                })
                              }
                              className="studio-slider w-full"
                            />
                          </label>

                          <label className="flex flex-col gap-0.5">
                            <span className={`text-[11px] font-mono-tabular ${mutedText}`}>
                              Y {activePart.nodes[selectedNodeIdx].pos[1].toFixed(2)}m
                            </span>
                            <input
                              type="range"
                              min={0.0}
                              max={3.4}
                              step={0.04}
                              value={activePart.nodes[selectedNodeIdx].pos[1]}
                              onChange={(e) =>
                                updateActivePart((p) => {
                                  p.nodes[selectedNodeIdx].pos[1] = Number(e.target.value);
                                  return p;
                                })
                              }
                              className="studio-slider w-full"
                            />
                          </label>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {anatomySubView === 'wire' && (
                <div className="flex flex-col gap-2">
                  <textarea
                    aria-label="SMG-Wire symbolic mesh genome code"
                    aria-invalid={wireCompileErrors.length > 0}
                    value={wireDraft}
                    onChange={(e) => setWireDraft(e.target.value)}
                    rows={5}
                    className={`w-full rounded-xl border p-2.5 text-xs font-mono-tabular resize-none ${
                      wireCompileErrors.length > 0
                        ? 'border-rose-500/70 focus-visible:outline-2 focus-visible:outline-rose-500'
                        : 'border-border-control focus-visible:outline-2 focus-visible:outline-blue-600'
                    } ${
                      isDark
                        ? 'bg-[#12151b] text-slate-200'
                        : 'bg-slate-50 text-slate-800'
                    }`}
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-mono-tabular ${mutedText}`}>
                      {tokenEconomy.wireTokens} tokens ({tokenEconomy.vsObjCompressionX}× denser
                      than OBJ)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyWire}
                        className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${subtleSurface}`}
                      >
                        {wireCopied ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{wireCopied ? 'Copied' : 'Copy Wire'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleApplyWire}
                        className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
                      >
                        Compile Wire
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <StatusRegion variant="alert" collapseWhenEmpty>
                {wireCompileErrors.length > 0 && (
                  <div
                    data-testid="smg-wire-validation-errors"
                    className={`rounded-lg border p-3 flex flex-col gap-2 ${
                      isDark
                        ? 'bg-rose-950/40 border-rose-500/30'
                        : 'bg-rose-50 border-rose-300'
                    }`}
                  >
                    <div
                      className={`flex items-center gap-2 text-xs font-semibold ${
                        isDark ? 'text-rose-300' : 'text-rose-700'
                      }`}
                    >
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 ${
                          isDark ? 'text-rose-400' : 'text-rose-600'
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        Compile blocked: {wireCompileErrors.length} validation{' '}
                        {wireCompileErrors.length === 1 ? 'error' : 'errors'}
                      </span>
                    </div>
                    <div
                      className={`flex flex-col gap-1.5 text-[11px] font-mono-tabular leading-snug ${
                        isDark ? 'text-rose-200/90' : 'text-rose-900'
                      }`}
                    >
                      {wireCompileErrors.map((err, idx) => (
                        <div
                          key={`${err.line}-${err.section}-${err.field}-${idx}`}
                          className={`rounded border px-2 py-1.5 ${
                            isDark
                              ? 'bg-rose-950/50 border-rose-500/20'
                              : 'bg-white/80 border-rose-200'
                          }`}
                        >
                          {err.line > 0
                            ? `Line ${err.line} (${err.section}: ${err.field}): ${err.message}`
                            : `(${err.section}: ${err.field}): ${err.message}`}
                        </div>
                      ))}
                    </div>
                    <p className={`text-[11px] ${mutedText}`}>
                      Active asset {genome.name} was not changed.
                    </p>
                  </div>
                )}
              </StatusRegion>
          </TabPanel>

          {/* TAB 4: ZERO-TOKEN PHYSICS CO-EVOLUTION & SEMANTIC AUTO-RIG */}
          <TabPanel value="physics" className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <div
                  role="group"
                  aria-label="Physics sub-view"
                  className={`flex items-center p-0.5 rounded-lg border ${subtleSurface}`}
                >
                  <ToggleButton
                    pressed={physicsSubView === 'physics'}
                    onClick={() => setPhysicsSubView('physics')}
                    className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap studio-focus-ring ${
                      physicsSubView === 'physics'
                        ? isDark
                          ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                          : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                        : mutedText
                    }`}
                  >
                    {physicsSubView === 'physics' && (
                      <span aria-hidden="true">✓ </span>
                    )}
                    Physics Co-Evolution
                  </ToggleButton>
                  <ToggleButton
                    pressed={physicsSubView === 'rig'}
                    onClick={() => setPhysicsSubView('rig')}
                    className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap studio-focus-ring ${
                      physicsSubView === 'rig'
                        ? isDark
                          ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                          : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                        : mutedText
                    }`}
                  >
                    {physicsSubView === 'rig' && (
                      <span aria-hidden="true">✓ </span>
                    )}
                    Semantic Auto-Rig
                  </ToggleButton>
                </div>

                <div className="flex items-center gap-2">
                  <ToggleButton
                    pressed={showPhysicsOverlay}
                    onClick={onTogglePhysicsOverlay}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer transition-colors whitespace-nowrap studio-focus-ring ${
                      showPhysicsOverlay
                        ? 'bg-emerald-700 text-white border-2 border-emerald-300 font-semibold underline underline-offset-2'
                        : isDark
                          ? 'bg-[#232833] border-slate-700 text-slate-200'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    {showPhysicsOverlay && <span aria-hidden="true">✓ </span>}
                    Physics Overlay
                  </ToggleButton>
                </div>
              </div>

              {physicsSubView === 'physics' && (
                <div className="flex flex-col gap-3">
                  {/* Live Mechanics Readout Strip */}
                  <div
                    className={`grid grid-cols-2 gap-3 px-3 py-2 rounded-xl border ${subtleSurface}`}
                  >
                    <div>
                      <div className={`text-[11px] ${mutedText}`}>Stability</div>
                      <div
                        className={`text-sm font-semibold font-mono-tabular ${
                          physicsReport.isStaticallyStable &&
                          physicsReport.maxCantileverStress <= 1.0
                            ? isDark
                              ? 'text-emerald-400'
                              : 'text-emerald-700'
                            : isDark
                              ? 'text-amber-400'
                              : 'text-amber-700'
                        }`}
                      >
                        {physicsReport.stabilityScore}/100{' '}
                        <span className="text-[11px] font-normal">
                          {!physicsReport.isStaticallyStable
                            ? 'Tipping'
                            : physicsReport.maxCantileverStress > 1.0
                              ? 'Overstressed'
                              : 'Stable'}
                        </span>
                      </div>
                    </div>

                    <div>
                      <div className={`text-[11px] ${mutedText}`}>CoM Offset</div>
                      <div className="text-sm font-semibold font-mono-tabular">
                        {physicsReport.comOffsetM.toFixed(2)}m
                      </div>
                    </div>

                    <div>
                      <div className={`text-[11px] ${mutedText}`}>Peak Cantilever Stress</div>
                      <div
                        className={`text-sm font-semibold font-mono-tabular ${
                          physicsReport.maxCantileverStress > 0.85
                            ? isDark
                              ? 'text-amber-400'
                              : 'text-amber-700'
                            : ''
                        }`}
                      >
                        {physicsReport.maxCantileverStress.toFixed(2)}×
                      </div>
                    </div>

                    <div>
                      <div className={`text-[11px] ${mutedText}`}>Mass · Aero Margin</div>
                      <div className="text-sm font-semibold font-mono-tabular">
                        {physicsReport.totalMassKg}kg ·{' '}
                        {physicsReport.aeroPitchMarginM >= 0 ? '+' : ''}
                        {physicsReport.aeroPitchMarginM.toFixed(2)}m
                      </div>
                    </div>
                  </div>

                  {/* 4 One-Click Differentiable Co-Evolution Solvers */}
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        {
                          id: 'balance',
                          title: 'Balance & Ground',
                          desc: 'Center CoM inside hull',
                        },
                        {
                          id: 'structural',
                          title: 'Reinforce Load',
                          desc: 'Cut cantilever bending',
                        },
                        {
                          id: 'aerodynamic',
                          title: 'Aero Flight Trim',
                          desc: 'Align CoP aft of CoM',
                        },
                        {
                          id: 'bio_gait',
                          title: 'Athletic Stance',
                          desc: 'Lower CoM & flex gait',
                        },
                      ] as const
                    ).map((goal) => (
                      <button
                        key={goal.id}
                        type="button"
                        onClick={() => onCoEvolvePhysics(goal.id)}
                        className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                          isDark
                            ? 'bg-[#232833] border-slate-700 hover:border-blue-400 text-slate-100'
                            : 'bg-slate-50 border-slate-200 hover:border-slate-900 hover:bg-white text-slate-900'
                        }`}
                      >
                        <div className="text-xs font-semibold">{goal.title}</div>
                        <div className={`text-[11px] truncate ${mutedText}`}>
                          {goal.desc}
                        </div>
                      </button>
                    ))}
                  </div>

                  {/* Quiet Unboxed Solver Delta / Legend Line */}
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 pt-1 border-t text-xs font-mono-tabular ${
                      isDark
                        ? 'border-slate-800 text-slate-400'
                        : 'border-slate-100 text-slate-500'
                    }`}
                  >
                    <StatusRegion variant="status" as="span" collapseWhenEmpty>
                      {lastCoEvolve && (
                        <>
                          Co-evolved ({lastCoEvolve.objective}): stability{' '}
                          {lastCoEvolve.before.stabilityScore} →{' '}
                          {lastCoEvolve.after.stabilityScore} · stress{' '}
                          {lastCoEvolve.before.maxCantileverStress.toFixed(2)} →{' '}
                          {lastCoEvolve.after.maxCantileverStress.toFixed(2)} in{' '}
                          {lastCoEvolve.elapsedMs}ms
                        </>
                      )}
                    </StatusRegion>
                    {!lastCoEvolve && (
                      <span>
                        Hull = ground footprint · Green orb = CoM · Cyan = CoP · Rings = bending load
                      </span>
                    )}
                    <span>0 LLM tokens</span>
                  </div>
                </div>
              )}

              {physicsSubView === 'rig' && (
                <div className="flex flex-col gap-3">
                  {/* Motion Mode Selector + Play/Pause + Bake Pose */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div
                      className={`flex items-center p-0.5 rounded-lg border ${subtleSurface}`}
                      role="group"
                      aria-label="Kinetic motion mode"
                    >
                      {(
                        [
                          ['rest', 'Rest'],
                          ['breathe', 'Breathe'],
                          ['walk', 'Bio-Walk'],
                          ['flight', 'Flight'],
                          ['surge', 'Kinetic Surge'],
                        ] as [KineticMotionMode, string][]
                      ).map(([modeId, label]) => {
                        const active = kineticConfig.mode === modeId;
                        return (
                          <ToggleButton
                            key={modeId}
                            pressed={active}
                            onClick={() =>
                              onChangeKineticConfig({
                                ...kineticConfig,
                                mode: modeId,
                                playing: modeId !== 'rest',
                              })
                            }
                            className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors studio-focus-ring ${
                              active
                                ? isDark
                                  ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                                  : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                                : mutedText
                            }`}
                          >
                            {active && <span aria-hidden="true">✓ </span>}
                            {label}
                          </ToggleButton>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={kineticConfig.mode === 'rest'}
                        onClick={onToggleKineticPlay}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-45 cursor-pointer whitespace-nowrap"
                      >
                        {kineticConfig.playing ? (
                          <>
                            <Pause className="w-3.5 h-3.5" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5" />
                            <span>Play</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={kineticConfig.mode === 'rest'}
                        onClick={onBakeKineticPose}
                        className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border disabled:opacity-45 cursor-pointer whitespace-nowrap ${
                          isDark
                            ? 'bg-[#232833] border-slate-700 text-slate-100 hover:border-blue-400'
                            : 'bg-slate-50 border-slate-300 text-slate-900 hover:bg-white'
                        }`}
                      >
                        <Stamp className="w-3.5 h-3.5" />
                        <span>Bake Pose to Mesh</span>
                      </button>
                    </div>
                  </div>

                  {/* Phase Scrub, Tempo, Amplitude Sliders */}
                  <div className="grid grid-cols-1 gap-3">
                    <label className="flex flex-col gap-1">
                      <div className="flex justify-between text-xs">
                        <span className={mutedText}>Phase Scrub</span>
                        <span className="font-mono-tabular">
                          {Math.round((kineticConfig.phase * 180) / Math.PI)}°
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={6.28}
                        step={0.05}
                        value={kineticConfig.phase}
                        onChange={(e) =>
                          onChangeKineticConfig({
                            ...kineticConfig,
                            mode:
                              kineticConfig.mode === 'rest'
                                ? 'walk'
                                : kineticConfig.mode,
                            playing: false,
                            phase: Number(e.target.value),
                          })
                        }
                        className="studio-slider w-full"
                      />
                    </label>

                    <label className="flex flex-col gap-1">
                      <div className="flex justify-between text-xs">
                        <span className={mutedText}>Tempo</span>
                        <span className="font-mono-tabular">
                          {kineticConfig.speed.toFixed(1)}×
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.3}
                        max={2.2}
                        step={0.1}
                        value={kineticConfig.speed}
                        onChange={(e) =>
                          onChangeKineticConfig({
                            ...kineticConfig,
                            speed: Number(e.target.value),
                          })
                        }
                        className="studio-slider w-full"
                      />
                    </label>

                    <label className="flex flex-col gap-1">
                      <div className="flex justify-between text-xs">
                        <span className={mutedText}>Articulation Energy</span>
                        <span className="font-mono-tabular">
                          {Math.round(kineticConfig.amplitude * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.2}
                        max={1.8}
                        step={0.05}
                        value={kineticConfig.amplitude}
                        onChange={(e) =>
                          onChangeKineticConfig({
                            ...kineticConfig,
                            amplitude: Number(e.target.value),
                          })
                        }
                        className="studio-slider w-full"
                      />
                    </label>
                  </div>

                  {/* Quiet Zero-Weight Rigging Metadata Line */}
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 pt-1 border-t text-xs font-mono-tabular ${
                      isDark
                        ? 'border-slate-800 text-slate-400'
                        : 'border-slate-100 text-slate-500'
                    }`}
                  >
                    <span>
                      Zero-weight semantic auto-rig · Bound to {assembly.parts.length} anatomical
                      pivots
                    </span>
                    <span>Instant pose bake &amp; GLB export ready</span>
                  </div>
                </div>
              )}
          </TabPanel>

          {/* TAB 5: RENDER, COMPILER ENGINE & CAMERA */}
          <TabPanel value="render" className="flex flex-col gap-4">
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <span className={`text-xs font-medium ${mutedText}`}>
                    Mesh Compiler
                  </span>
                  <div
                    role="group"
                    aria-label="Mesh compiler mode"
                    className={`flex items-center p-0.5 rounded-lg border ${subtleSurface}`}
                  >
                    {(
                      [
                        ['hybrid', 'Hybrid'],
                        ['loft', 'Quad Loft'],
                        ['sdf_smooth', 'Smooth SDF'],
                      ] as const
                    ).map(([id, label]) => {
                      const active = compilerMode === id;
                      return (
                        <ToggleButton
                          key={id}
                          pressed={active}
                          onClick={() => onChangeCompilerMode(id)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap studio-focus-ring ${
                            active
                              ? isDark
                                ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                                : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                              : mutedText
                          }`}
                        >
                          {active && <span aria-hidden="true">✓ </span>}
                          {label}
                        </ToggleButton>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className={`text-xs font-medium ${mutedText}`}>Shading</span>
                  <div
                    role="group"
                    aria-label="Viewport shading mode"
                    className={`flex items-center p-0.5 rounded-lg border ${subtleSurface}`}
                  >
                    {(
                      [
                        ['pbr', 'Studio PBR'],
                        ['clay', 'Clay'],
                        ['wireframe', 'Wireframe'],
                        ['normal', 'Normals'],
                      ] as const
                    ).map(([id, label]) => {
                      const active = shadingMode === id;
                      return (
                        <ToggleButton
                          key={id}
                          pressed={active}
                          onClick={() => onChangeShadingMode(id)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap studio-focus-ring ${
                            active
                              ? isDark
                                ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                                : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                              : mutedText
                          }`}
                        >
                          {active && <span aria-hidden="true">✓ </span>}
                          {label}
                        </ToggleButton>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <span className={`text-xs font-medium ${mutedText}`}>Studio</span>
                  <div
                    role="group"
                    aria-label="Studio backdrop"
                    className={`flex items-center p-0.5 rounded-lg border ${subtleSurface}`}
                  >
                    {(
                      [
                        ['gallery', 'Gallery'],
                        ['foundry', 'Foundry'],
                        ['warm_atelier', 'Atelier'],
                      ] as const
                    ).map(([id, label]) => {
                      const active = backdrop === id;
                      return (
                        <ToggleButton
                          key={id}
                          pressed={active}
                          onClick={() => onChangeBackdrop(id)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap studio-focus-ring ${
                            active
                              ? isDark
                                ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                                : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                              : mutedText
                          }`}
                        >
                          {active && <span aria-hidden="true">✓ </span>}
                          {label}
                        </ToggleButton>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className={`text-xs font-medium ${mutedText}`}>
                    Camera &amp; Rig
                  </span>
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        ['studio', '3/4'],
                        ['front', 'Front'],
                        ['side', 'Side'],
                        ['top', 'Top'],
                      ] as const
                    ).map(([preset, label]) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => onCameraPreset(preset)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer ${subtleSurface}`}
                      >
                        {label}
                      </button>
                    ))}
                    <ToggleButton
                      pressed={showSkeleton}
                      onClick={onToggleSkeleton}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap studio-focus-ring ${
                        showSkeleton
                          ? 'bg-blue-600 text-white border-2 border-blue-300 font-semibold underline underline-offset-2'
                          : subtleSurface
                      }`}
                    >
                      {showSkeleton && <span aria-hidden="true">✓ </span>}
                      X-Ray
                    </ToggleButton>
                  </div>
                </div>
              </div>

              {/* Row 2: WebGPU / WGSL Compute Mesh Relax + Blender-Free Auto-LOD Retopology */}
              <div
                className={`pt-2.5 border-t flex flex-wrap items-center justify-between gap-2 ${
                  isDark ? 'border-slate-800' : 'border-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-xs font-medium ${mutedText}`}>
                    GPU Engine:
                  </span>
                  {onChangeRendererBackend && (
                    <div
                      role="group"
                      aria-label="3D Renderer Backend"
                      className={`flex items-center p-0.5 rounded-lg border ${subtleSurface}`}
                    >
                      {(
                        [
                          ['auto', 'Auto'],
                          ['webgpu', 'WebGPU'],
                          ['webgl2', 'WebGL2'],
                        ] as const
                      ).map(([pref, label]) => {
                        const active = rendererBackend === pref;
                        return (
                          <ToggleButton
                            key={pref}
                            pressed={active}
                            onClick={() => onChangeRendererBackend(pref)}
                            className={`px-2 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap studio-focus-ring ${
                              active
                                ? isDark
                                  ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                                  : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                                : mutedText
                            }`}
                          >
                            {active && <span aria-hidden="true">✓ </span>}
                            {label}
                          </ToggleButton>
                        );
                      })}
                    </div>
                  )}

                  <span
                    className={`px-2 py-1 rounded-md text-[11px] font-mono-tabular border ${
                      activeRendererBackend === 'webgpu'
                        ? 'bg-[var(--color-status-ok-bg)] border-[var(--color-status-healthy)]/50 text-[var(--color-status-healthy)]'
                        : subtleSurface
                    }`}
                  >
                    Active: {activeRendererBackend.toUpperCase()}
                    {webGpuReport?.supported
                      ? ` · ${webGpuReport.adapterLabel}`
                      : ''}
                  </span>

                  {onRunWgslRelax && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await onRunWgslRelax();
                        if (res) {
                          setRelaxNote(
                            `Taubin Relax: ${res.vertexCount.toLocaleString()} verts in ${res.elapsedMs}ms (${res.executedOn})`
                          );
                        }
                      }}
                      className="px-2.5 py-1 text-xs font-medium rounded-lg bg-[var(--color-accent-sky)] text-[var(--color-accent-sky-on-fill)] hover:brightness-105 cursor-pointer whitespace-nowrap"
                    >
                      WGSL Relax
                    </button>
                  )}

                  {onToggleGpuFlowField && activeRendererBackend === 'webgpu' && (
                    <ToggleButton
                      pressed={Boolean(gpuFlowField)}
                      onClick={onToggleGpuFlowField}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap studio-focus-ring ${
                        gpuFlowField
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : subtleSurface
                      }`}
                    >
                      {gpuFlowField && <span aria-hidden="true">✓ </span>}
                      TSL Flow
                    </ToggleButton>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`text-xs font-medium ${mutedText}`}>
                    Auto-LOD Retopo:
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = buildDecimatedLodGenome(genome, 'LOD1');
                      onReplaceGenome(next);
                      setRelaxNote('Decimated mesh to LOD1 Game Mid-Poly.');
                    }}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${subtleSurface}`}
                  >
                    LOD1 Retopo
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = buildDecimatedLodGenome(genome, 'LOD2');
                      onReplaceGenome(next);
                      setRelaxNote('Decimated mesh to LOD2 Crowd/Mobile.');
                    }}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${subtleSurface}`}
                  >
                    LOD2 Mobile
                  </button>
                  <StatusRegion variant="status" as="span" collapseWhenEmpty>
                    {relaxNote && (
                      <span className="text-[11px] font-mono-tabular text-[var(--color-accent-sky)]">
                        {relaxNote}
                      </span>
                    )}
                  </StatusRegion>
                </div>
              </div>
          </TabPanel>
      </div>
      </Tabs>
    </aside>
  );
}
