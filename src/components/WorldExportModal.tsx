import { useRef, useState } from 'react';
import { Camera, Cloud, Download, Film, X } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { StatusRegion } from './ui/StatusRegion';
import { ControlVideoPreview } from './ui/ControlVideoPreview';
import type { Wan22ShotPack } from '../world/cinemaStageStudio';
import type { CompiledWorld } from '../world/terrainSolver';
import { computeWorldTokenEconomy } from '../world/swgWire';
import {
  downloadWorldBlueprintJSON,
  downloadWorldHeightmapPNG,
} from '../world/worldExporters';
import type { WorldGenome } from '../world/worldGenome';
import type {
  BlockingPassMode,
  RecordBlockingVideoOptions,
} from './WorldViewport';

interface WorldExportModalProps {
  open: boolean;
  onClose: () => void;
  world: WorldGenome;
  compiled: CompiledWorld;
  latestShotPack: Wan22ShotPack | null;
  onCaptureShotPack: () => Wan22ShotPack | null;
  onCaptureShotPackWithControlVideo?: (opts: {
    durationSec: number;
    downloadControlVideo: boolean;
    onProgress: (pct: number) => void;
  }) => Promise<Wan22ShotPack | null>;
  onSendShotPackToCloudGpu: (pack: Wan22ShotPack) => void;
  onExportGLB: (filename: string) => Promise<void>;
  onRecordVideo: (
    options: RecordBlockingVideoOptions
  ) => Promise<{ byteLength: number; durationSec: number; mimeType: string }>;
}

const PASS_OPTIONS: { id: BlockingPassMode; label: string }[] = [
  { id: 'pbr', label: 'Full Color' },
  { id: 'aov_depth_normal', label: 'Depth+Normal AOV' },
  { id: 'depth_blocking', label: 'Z-Depth' },
  { id: 'clay_blocking', label: 'Clay' },
];

const DURATION_OPTIONS = [4, 6, 8];

export async function executeWorldGlbExport(
  onExportGLB: WorldExportModalProps['onExportGLB'],
  filename: string
): Promise<{ statusMessage: string | null; errorMessage: string | null }> {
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
          : 'GLB export failed. Ensure the 3D cinema viewport is ready.',
    };
  }
}

export function WorldExportModal({
  open,
  onClose,
  world,
  compiled,
  latestShotPack,
  onCaptureShotPack,
  onCaptureShotPackWithControlVideo,
  onSendShotPackToCloudGpu,
  onExportGLB,
  onRecordVideo,
}: WorldExportModalProps) {
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingVaceClip, setRecordingVaceClip] = useState(false);
  const [vaceClipPct, setVaceClipPct] = useState(0);
  const [recordPct, setRecordPct] = useState(0);
  const [passMode, setPassMode] = useState<BlockingPassMode>('aov_depth_normal');
  const [durationSec, setDurationSec] = useState<number>(4);
  const [recordNote, setRecordNote] = useState<string | null>(null);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [glbStatus, setGlbStatus] = useState<string | null>(null);
  const [glbError, setGlbError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useDialogA11y({
    open,
    onClose,
    canClose: !recording,
    containerRef: dialogRef,
  });

  if (!open) return null;

  const slug =
    world.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'loom3d_world';

  const econ = computeWorldTokenEconomy(world, compiled.totalTriangles);

  const handleGLB = async () => {
    setBusy(true);
    setGlbStatus(null);
    setGlbError(null);
    try {
      const result = await executeWorldGlbExport(onExportGLB, `${slug}.glb`);
      setGlbStatus(result.statusMessage);
      setGlbError(result.errorMessage);
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadShotPackJson = (pack: Wan22ShotPack) => {
    const blob = new Blob([pack.manifestJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}_wan22_shot_pack.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRecordWebM = async () => {
    setRecording(true);
    setRecordPct(0);
    setRecordError(null);
    setRecordNote(null);
    try {
      const suffix = passMode === 'pbr' ? 'blocking' : passMode;
      const res = await onRecordVideo({
        filename: `${slug}_${suffix}_${durationSec}s.webm`,
        durationSec,
        passMode,
        fps: 30,
        onProgress: (pct) => setRecordPct(pct),
      });
      const mb = (res.byteLength / (1024 * 1024)).toFixed(2);
      setRecordNote(
        `Saved ${res.durationSec}s WebM video (${mb} MB) — ready for Wan 2.2 VACE / Movie Studio.`
      );
    } catch (err) {
      setRecordError(
        err instanceof Error ? err.message : 'Failed to capture WebM video.'
      );
    } finally {
      setRecording(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-4">
      <button
        type="button"
        tabIndex={-1}
        disabled={recording}
        aria-label="Close export dialog backdrop"
        className="fixed inset-0 bg-slate-950/65 cursor-default"
        onClick={() => {
          if (!recording) onClose();
        }}
      />
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="world-export-title"
        data-theme="light"
        className="relative z-10 w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 text-slate-900 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="world-export-title"
              className="font-display text-lg font-semibold tracking-tight"
            >
              Export Movie, Wan 2.2 Shot Pack &amp; 3D Stage
            </h2>
            <p className="mt-0.5 text-xs font-mono-tabular text-text-muted">
              Blender-Free Cinema Export · {compiled.totalTriangles.toLocaleString()} tris
            </p>
          </div>
          <button
            type="button"
            disabled={recording}
            onClick={onClose}
            aria-label="Close export dialog"
            className="p-1.5 rounded-lg text-icon-subtle hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 1-Click Blender-Free Wan 2.2 Shot Pack + Continuous Depth+Normal AOV control_video */}
        <div className="mt-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-900">
                Wan 2.2 VACE Shot Pack + Continuous Depth/Normal control_video
              </div>
              <div className="text-[11px] text-text-muted">
                Frame-locks Start/End PNGs + 24fps Fused Depth+Normal AOV clip along [0.02..0.98] rail
              </div>
            </div>
            <button
              type="button"
              disabled={recording || recordingVaceClip}
              onClick={() => onCaptureShotPack()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border-control bg-white hover:bg-slate-100 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Snap PNGs</span>
            </button>
          </div>

          {onCaptureShotPackWithControlVideo && (
            <button
              type="button"
              disabled={recording || recordingVaceClip}
              onClick={async () => {
                setRecordingVaceClip(true);
                setVaceClipPct(0);
                setRecordError(null);
                try {
                  await onCaptureShotPackWithControlVideo({
                    durationSec,
                    downloadControlVideo: false,
                    onProgress: (pct) => setVaceClipPct(pct),
                  });
                } catch (err) {
                  setRecordError(
                    err instanceof Error
                      ? err.message
                      : 'Failed to record continuous Depth+Normal control_video.'
                  );
                } finally {
                  setRecordingVaceClip(false);
                }
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-60 text-xs font-semibold cursor-pointer"
            >
              <Film className="w-4 h-4 shrink-0" />
              <span>
                {recordingVaceClip
                  ? `Recording 24fps Depth+Normal control_video (${vaceClipPct}%)...`
                  : `Build VACE Pack + ${durationSec}s Continuous Depth+Normal control_video (.WebM)`}
              </span>
            </button>
          )}

          {latestShotPack && (
            <>
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    ['Start 0%', latestShotPack.startFrameDataUrl],
                    ['Mid 50%', latestShotPack.midFrameDataUrl],
                    ['End 100%', latestShotPack.endFrameDataUrl],
                    ['Depth+Normal', latestShotPack.aovDepthNormalDataUrl],
                  ] as const
                ).map(([label, src]) => (
                  <div
                    key={label}
                    className="rounded-lg overflow-hidden border border-slate-300 bg-slate-950"
                  >
                    <img
                      src={src}
                      alt={label}
                      referrerPolicy="no-referrer"
                      className="w-full h-14 object-cover"
                    />
                    <div className="px-1.5 py-0.5 text-[10px] font-mono-tabular text-slate-200 bg-slate-900 truncate">
                      {label}
                    </div>
                  </div>
                ))}
              </div>

              {(latestShotPack.controlVideoObjectUrl ||
                latestShotPack.controlVideoDataUrl) && (
                <div className="rounded-xl border border-emerald-300 bg-slate-950 p-2.5 flex flex-wrap items-center justify-between gap-3 text-slate-100">
                  <ControlVideoPreview
                    src={
                      (latestShotPack.controlVideoObjectUrl ??
                        latestShotPack.controlVideoDataUrl)!
                    }
                    label={`Control video preview (${
                      latestShotPack.controlVideoFilename ??
                      'depth_normal_control_video.webm'
                    })`}
                    videoClassName="h-16 aspect-video rounded-lg border border-slate-700 object-cover bg-black shrink-0"
                  />
                  <div className="flex-1 min-w-[160px]">
                    <div className="text-[11px] font-mono-tabular font-semibold text-emerald-300 truncate">
                      control_video:{' '}
                      {latestShotPack.controlVideoFilename ??
                        'depth_normal_control_video.webm'}
                    </div>
                    <div className="text-[10px] text-slate-300">
                      {latestShotPack.controlVideoFrameCount ?? 96} frames @{' '}
                      {latestShotPack.controlVideoFps ?? 24}fps · Bundled inside
                      Shot Pack JSON
                    </div>
                  </div>
                  <a
                    href={
                      latestShotPack.controlVideoObjectUrl ??
                      latestShotPack.controlVideoDataUrl
                    }
                    download={
                      latestShotPack.controlVideoFilename ??
                      `${slug}_depth_normal_control_video.webm`
                    }
                    className="min-h-[44px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  >
                    <Download className="w-3 h-3" />
                    <span>control_video</span>
                  </a>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onSendShotPackToCloudGpu(latestShotPack);
                    onClose();
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white hover:bg-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <span>
                    Queue in 48 GB GPU (VACE {latestShotPack.recommendedVaceStrength.toFixed(2)})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadShotPackJson(latestShotPack)}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-border-control bg-white hover:bg-slate-100 text-xs font-medium cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Shot Pack (.JSON)</span>
                </button>
              </div>
            </>
          )}
        </div>

        {/* Real WebM Blocking Video Recorder */}
        <div className="mt-4 pt-4 border-t border-slate-200">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-900">
              Temporal Blocking Video (.WebM)
            </span>
            <span className="text-[11px] font-mono-tabular text-text-muted">
              30 FPS · Camera Rail Sweep
            </span>
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Blocking render pass"
              className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-100 border border-border-control"
            >
              {PASS_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={recording}
                  onClick={() => setPassMode(opt.id)}
                  aria-pressed={passMode === opt.id}
                  className={`px-2 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    passMode === opt.id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div
              role="group"
              aria-label="Clip duration"
              className="flex items-center gap-1"
            >
              {DURATION_OPTIONS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  disabled={recording}
                  onClick={() => setDurationSec(sec)}
                  aria-pressed={durationSec === sec}
                  className={`px-2 py-1 rounded-md text-xs font-mono-tabular border cursor-pointer ${
                    durationSec === sec
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-border-control hover:border-slate-900'
                  }`}
                >
                  {sec}s
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={recording || busy}
            onClick={handleRecordWebM}
            className="mt-2.5 w-full flex items-center justify-between px-4 py-2.5 rounded-xl bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer text-left"
          >
            <div>
              <div className="text-sm font-semibold">
                {recording
                  ? `Recording Blocking Video (${recordPct}%)...`
                  : `Record ${durationSec}s ${
                      PASS_OPTIONS.find((p) => p.id === passMode)?.label ?? ''
                    } (.WebM)`}
              </div>
              <div className="text-xs text-blue-50">
                Sweeps active camera rail cleanly for Wan 2.2 VACE control_video
              </div>
            </div>
            <Film className="w-4 h-4 shrink-0" />
          </button>

          <StatusRegion variant="status" collapseWhenEmpty>
            {recordNote && (
              <p className="mt-2 text-xs font-medium text-emerald-700">
                {recordNote}
              </p>
            )}
          </StatusRegion>
          <StatusRegion variant="alert" collapseWhenEmpty>
            {recordError && (
              <p className="mt-2 text-xs font-medium text-rose-600">
                {recordError}
              </p>
            )}
          </StatusRegion>
        </div>

        {/* 3D World Scene & Heightmap Exports */}
        <div className="mt-4 pt-4 border-t border-slate-200 flex flex-col gap-2">
          <div>
            <button
              type="button"
              disabled={busy || recording}
              onClick={handleGLB}
              className="w-full flex items-center justify-between px-4 py-2.5 rounded-xl bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer text-left"
            >
              <div>
                <div className="text-sm font-medium">
                  {busy ? 'Packaging GLB Stage...' : 'Complete 3D Stage & Cast (.GLB)'}
                </div>
                <div className="text-xs text-slate-300">
                  Godot 4, Unreal &amp; Unity (indoor room or terrain, landmarks &amp; cast)
                </div>
              </div>
              <Download className="w-4 h-4 shrink-0" />
            </button>
            <StatusRegion variant="status" collapseWhenEmpty>
              {glbStatus && (
                <p className="mt-2 text-xs font-medium text-emerald-700 font-mono-tabular">
                  {glbStatus}
                </p>
              )}
            </StatusRegion>
            <StatusRegion variant="alert" collapseWhenEmpty>
              {glbError && (
                <p className="mt-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
                  {glbError}
                </p>
              )}
            </StatusRegion>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={recording}
              onClick={() => downloadWorldHeightmapPNG(compiled, `${slug}_heightmap.png`)}
              className="flex items-center justify-between px-3 py-2 rounded-xl border border-border-control hover:border-slate-900 hover:bg-slate-50 transition-colors cursor-pointer text-left"
            >
              <span className="text-xs font-medium">Heightmap (.PNG)</span>
              <Download className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            </button>

            <button
              type="button"
              disabled={recording}
              onClick={() => downloadWorldBlueprintJSON(world, compiled, `${slug}.swg.json`)}
              className="flex items-center justify-between px-3 py-2 rounded-xl border border-border-control hover:border-slate-900 hover:bg-slate-50 transition-colors cursor-pointer text-left"
            >
              <span className="text-xs font-medium">
                SWG-Wire ({econ.wireTokens} tok)
              </span>
              <Download className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
