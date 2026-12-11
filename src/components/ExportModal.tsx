import { useRef, useState } from 'react';
import { Download, Film, X } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { StatusRegion } from './ui/StatusRegion';
import type { CompiledAssembly } from '../engine/meshCompiler';
import type { SemanticGenome } from '../engine/semanticGenome';
import {
  serializeAssemblyToOBJ,
  serializeAssemblyToSTL,
  serializeGenomeToJSON,
  triggerFileDownload,
} from '../engine/exporters';
import { buildGameReadyAssetPack } from '../engine/gameMeshOptimizer';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  genome: SemanticGenome;
  assembly: CompiledAssembly;
  onExportGLB: (filename: string) => Promise<void>;
  onExportAnimatedGLB: (
    filename: string
  ) => Promise<{ boneCount: number; clipCount: number; byteLength: number } | undefined>;
}

export interface GlbExportFeedback {
  statusMessage: string | null;
  errorMessage: string | null;
}

export async function executeAssetAnimatedGlbExport(
  onExportAnimatedGLB: ExportModalProps['onExportAnimatedGLB'],
  filename: string
): Promise<GlbExportFeedback> {
  try {
    const info = await onExportAnimatedGLB(filename);
    if (!info) {
      return {
        statusMessage: null,
        errorMessage:
          'Animated GLB export did not produce a rigged mesh. Ensure the 3D viewport is ready.',
      };
    }
    const kb = Math.max(1, Math.round(info.byteLength / 1024));
    return {
      statusMessage: `Exported ${filename} (${info.boneCount} bones · ${info.clipCount} baked loops · ${kb} KB)`,
      errorMessage: null,
    };
  } catch (err: unknown) {
    return {
      statusMessage: null,
      errorMessage:
        err instanceof Error && err.message
          ? err.message
          : 'Animated GLB export failed. Try static GLB or OBJ.',
    };
  }
}

export async function executeAssetGlbExport(
  onExportGLB: ExportModalProps['onExportGLB'],
  filename: string
): Promise<GlbExportFeedback> {
  try {
    await onExportGLB(filename);
    return {
      statusMessage: `Exported ${filename}`,
      errorMessage: null,
    };
  } catch (err: unknown) {
    return {
      statusMessage: null,
      errorMessage:
        err instanceof Error && err.message
          ? err.message
          : 'GLB export failed. Try OBJ or STL.',
    };
  }
}

export function ExportModal({
  open,
  onClose,
  genome,
  assembly,
  onExportGLB,
  onExportAnimatedGLB,
}: ExportModalProps) {
  const [busyFormat, setBusyFormat] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useDialogA11y({ open, onClose, containerRef: dialogRef });

  if (!open) return null;

  const baseSlug =
    genome.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'loom3d-mesh';

  const gamePack = buildGameReadyAssetPack(genome, undefined, assembly);

  const handleGameReadyPack = () => {
    const payload = {
      format: 'Loom3D Game-Ready Auto-LOD + Physics Collider Pack v1',
      assetName: gamePack.assetName,
      engineBudgetStatus: gamePack.engineBudgetStatus,
      colliders: gamePack.colliders,
      lods: gamePack.lods.map((tier) => ({
        level: tier.level,
        label: tier.label,
        screenHeightThreshold: tier.screenHeightThreshold,
        triangleCount: tier.triangleCount,
        vertexCount: tier.vertexCount,
        drawCallBatches: tier.drawCallBatches,
        reductionPct: tier.reductionPct,
        genome: tier.genome,
      })),
    };
    triggerFileDownload(
      new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      }),
      `${baseSlug}.lod.json`
    );
    setErrorMessage(null);
    setStatusMessage(
      `Exported ${baseSlug}.lod.json (LOD0 ${gamePack.lods[0].triangleCount} -> LOD2 ${gamePack.lods[2].triangleCount} tris + ${gamePack.colliders.compoundCapsules.length} colliders)`
    );
  };

  const handleAnimatedGLB = async () => {
    setBusyFormat('rigged-glb');
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const result = await executeAssetAnimatedGlbExport(
        onExportAnimatedGLB,
        `${baseSlug}-rigged.glb`
      );
      setStatusMessage(result.statusMessage);
      setErrorMessage(result.errorMessage);
    } finally {
      setBusyFormat(null);
    }
  };

  const handleGLB = async () => {
    setBusyFormat('glb');
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const result = await executeAssetGlbExport(onExportGLB, `${baseSlug}.glb`);
      setStatusMessage(result.statusMessage);
      setErrorMessage(result.errorMessage);
    } finally {
      setBusyFormat(null);
    }
  };

  const handleOBJ = () => {
    const content = serializeAssemblyToOBJ(assembly, genome.name);
    triggerFileDownload(
      new Blob([content], { type: 'text/plain;charset=utf-8' }),
      `${baseSlug}.obj`
    );
    setErrorMessage(null);
    setStatusMessage(`Exported ${baseSlug}.obj`);
  };

  const handleSTL = () => {
    const content = serializeAssemblyToSTL(assembly, genome.name);
    triggerFileDownload(
      new Blob([content], { type: 'text/plain;charset=utf-8' }),
      `${baseSlug}.stl`
    );
    setErrorMessage(null);
    setStatusMessage(`Exported ${baseSlug}.stl`);
  };

  const handleSMG = () => {
    const content = serializeGenomeToJSON(genome);
    triggerFileDownload(
      new Blob([content], { type: 'application/json;charset=utf-8' }),
      `${baseSlug}.smg.json`
    );
    setErrorMessage(null);
    setStatusMessage(`Exported ${baseSlug}.smg.json`);
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl p-6 text-slate-900">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="export-modal-title" className="font-display text-lg font-semibold">
              Export 3D Asset
            </h2>
            <p className="mt-1 text-xs text-slate-600 font-mono-tabular">
              {genome.name} · {assembly.parts.length} parts ·{' '}
              {assembly.totalVertices.toLocaleString()} verts ·{' '}
              {assembly.totalTriangles.toLocaleString()} tris
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export dialog"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Game Engine Auto-LOD & Physics Collider Telemetry */}
        <div className="mt-4 rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs space-y-1.5">
          <div className="flex items-center justify-between font-semibold text-slate-900">
            <span>Auto-LOD Chain &amp; Physics Colliders</span>
            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-mono-tabular">
              {gamePack.engineBudgetStatus}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5 font-mono-tabular text-[11px] text-slate-700">
            <div className="rounded bg-white border border-slate-200 px-2 py-1">
              LOD0: {gamePack.lods[0].triangleCount.toLocaleString()}t
            </div>
            <div className="rounded bg-white border border-slate-200 px-2 py-1">
              LOD1: {gamePack.lods[1].triangleCount.toLocaleString()}t (-
              {gamePack.lods[1].reductionPct}%)
            </div>
            <div className="rounded bg-white border border-slate-200 px-2 py-1">
              LOD2: {gamePack.lods[2].triangleCount.toLocaleString()}t (-
              {gamePack.lods[2].reductionPct}%)
            </div>
          </div>
          <div className="text-[11px] font-mono-tabular text-slate-600">
            Root Capsule r={gamePack.colliders.rootCapsule.radius}m · h=
            {gamePack.colliders.rootCapsule.height}m ·{' '}
            {gamePack.colliders.compoundCapsules.length} compound limb capsules
          </div>
        </div>

        <div className="mt-3.5 grid grid-cols-1 gap-2.5">
          <button
            type="button"
            onClick={handleGameReadyPack}
            className="flex items-center justify-between px-4 py-3 rounded-xl bg-emerald-700 text-white hover:bg-emerald-800 transition-colors text-left cursor-pointer"
          >
            <div>
              <div className="text-sm font-medium">
                Download Game-Ready LOD + Collider Pack (.lod.json)
              </div>
              <div className="text-xs text-emerald-100">
                LOD0/LOD1/LOD2 decimated meshes + Capsule &amp; AABB colliders
              </div>
            </div>
            <Download className="w-4 h-4 shrink-0" />
          </button>
          <button
            type="button"
            onClick={handleAnimatedGLB}
            disabled={busyFormat !== null}
            className="flex items-center justify-between px-4 py-3 rounded-xl bg-blue-600 text-white hover:bg-blue-700 transition-colors text-left cursor-pointer disabled:opacity-60"
          >
            <div>
              <div className="text-sm font-medium">
                {busyFormat === 'rigged-glb'
                  ? 'Baking Armature & Loops...'
                  : 'Download Animated Rigged GLB'}
              </div>
              <div className="text-xs text-blue-100">
                Auto-weighted Skeleton + Walk, Flight, Breathe &amp; Surge clips
              </div>
            </div>
            <Film className="w-4 h-4 shrink-0" />
          </button>

          <button
            type="button"
            onClick={handleGLB}
            disabled={busyFormat !== null}
            className="flex items-center justify-between px-4 py-3 rounded-xl bg-slate-900 text-white hover:bg-slate-800 transition-colors text-left cursor-pointer disabled:opacity-60"
          >
            <div>
              <div className="text-sm font-medium">Download Static GLB (glTF 2.0)</div>
              <div className="text-xs text-slate-300">
                Binary PBR mesh for Blender, Unreal Engine, Unity &amp; Web
              </div>
            </div>
            <Download className="w-4 h-4 shrink-0" />
          </button>

          <button
            type="button"
            onClick={handleOBJ}
            className="flex items-center justify-between px-4 py-3 rounded-xl border border-slate-200 hover:bg-slate-50 transition-colors text-left cursor-pointer"
          >
            <div>
              <div className="text-sm font-medium text-slate-900">Download Wavefront OBJ</div>
              <div className="text-xs text-slate-600">
                Multi-group quad-derived geometry with normals &amp; UVs
              </div>
            </div>
            <Download className="w-4 h-4 text-slate-600 shrink-0" />
          </button>

          <button
            type="button"
            onClick={handleSTL}
            className="flex items-center justify-between px-4 py-3 rounded-xl border border-slate-200 hover:bg-slate-50 transition-colors text-left cursor-pointer"
          >
            <div>
              <div className="text-sm font-medium text-slate-900">Download STL</div>
              <div className="text-xs text-slate-600">
                Watertight faceted surface for 3D printing &amp; CAD slicers
              </div>
            </div>
            <Download className="w-4 h-4 text-slate-600 shrink-0" />
          </button>

          <button
            type="button"
            onClick={handleSMG}
            className="flex items-center justify-between px-4 py-3 rounded-xl border border-slate-200 hover:bg-slate-50 transition-colors text-left cursor-pointer"
          >
            <div>
              <div className="text-sm font-medium text-slate-900">
                Download Semantic Genome (.smg.json)
              </div>
              <div className="text-xs text-slate-600">
                AI-native node-and-bone latent representation
              </div>
            </div>
            <Download className="w-4 h-4 text-slate-600 shrink-0" />
          </button>
        </div>

        <StatusRegion variant="status" collapseWhenEmpty>
          {statusMessage && (
            <p className="mt-4 text-xs font-medium text-emerald-700 font-mono-tabular">
              {statusMessage}
            </p>
          )}
        </StatusRegion>
        <StatusRegion variant="alert" collapseWhenEmpty>
          {errorMessage && (
            <p className="mt-4 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
              {errorMessage}
            </p>
          )}
        </StatusRegion>
      </div>
    </div>
  );
}
