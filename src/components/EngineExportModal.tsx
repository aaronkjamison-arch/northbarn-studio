import { useRef, useState } from 'react';
import { useDialogA11y } from '../hooks/useDialogA11y';
import type { EcsPlayabilityAudit } from '../ecs-engine/ecsSim';
import {
  computeEcsTokenEconomy,
  encodeEcsWire,
  type EcsGameGenome,
} from '../ecs-engine/ecsWire';
import type { TrainedAiPolicy } from '../physics-engine/aiTrainer';
import {
  AGE_COACHING_TIERS,
  SIGNATURE_HBHL_PLAYS,
  buildEuhBrainExports,
  type AgeCoachingTierId,
  type HbhlClubBlueprint,
  type HbhlPlay,
} from '../physics-engine/hbhlData';
import {
  computeGameTokenEconomy,
  encodeSpgWire,
  type PhysicsGameGenome,
} from '../physics-engine/spgWire';
import type { EngineRuntimeMode } from './EngineDock';

interface EngineExportModalProps {
  open: boolean;
  onClose: () => void;
  engineMode: EngineRuntimeMode;
  ecsGenome: EcsGameGenome;
  ecsAudit: EcsPlayabilityAudit | null;
  genome: PhysicsGameGenome;
  activePolicy: TrainedAiPolicy;
  activeClub: HbhlClubBlueprint;
  activePlay: HbhlPlay;
  ageTierId: AgeCoachingTierId;
  onExportGLB: (filename: string) => Promise<void>;
}

function downloadJsonFile(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function EngineExportModal({
  open,
  onClose,
  engineMode,
  ecsGenome,
  ecsAudit,
  genome,
  activePolicy,
  activeClub,
  activePlay,
  ageTierId,
  onExportGLB,
}: EngineExportModalProps) {
  const [busy, setBusy] = useState(false);
  const [busyHtml, setBusyHtml] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useDialogA11y({ open, onClose, containerRef: dialogRef });

  if (!open) return null;

  const activeName = engineMode === 'ecs' ? ecsGenome.name : genome.name;
  const slug =
    activeName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'loom3d_game';

  const spgEconomy = computeGameTokenEconomy(genome);
  const ecsEconomy = computeEcsTokenEconomy(ecsGenome);

  const euhExports = buildEuhBrainExports(
    SIGNATURE_HBHL_PLAYS,
    activePlay,
    activeClub,
    AGE_COACHING_TIERS[ageTierId],
    {
      gravityFt: Number((genome.physics.gravity * 3.28084).toFixed(1)),
      puckFriction: Number((genome.physics.glideFriction * 5.2).toFixed(2)),
      puckDrag: 0.0025,
      edgeGrip: genome.physics.lateralGrip,
      wallRestitution: genome.physics.wallRestitution,
      reactionMs: activePolicy.reactionDelayMs,
    }
  );

  const handleDownloadEcsBlueprint = () => {
    downloadJsonFile(`${slug}.ecs.json`, {
      format: 'Loom3D ECS-Wire v1 Universal 3D Game & Behavior Graph Blueprint',
      ecsWire: encodeEcsWire(ecsGenome),
      playabilityAudit: ecsAudit,
      godot4SceneSpec: {
        rootNode: 'Node3D',
        spaceType: ecsGenome.world.spaceType,
        gravityMps2: ecsGenome.world.gravity,
        cameraRig: ecsGenome.world.cameraRig,
        archetypePrefabs: ecsGenome.archetypes.map((a) => ({
          id: a.id,
          godotNodeType:
            a.body === 'static'
              ? 'StaticBody3D'
              : a.body === 'trigger'
                ? 'Area3D'
                : 'CharacterBody3D',
          silhouette: a.silhouette,
          controller: a.controller,
          aiBrain: a.aiBrain,
          weapon: a.weapon,
        })),
        behaviorSignalGraph: ecsGenome.rules.filter((r) => r.enabled),
      },
      ecsGenome,
    });
  };

  const handleDownloadSpgBlueprint = () => {
    downloadJsonFile(`${slug}.spg.json`, {
      format: 'Loom3D SPG-Wire v2 Physics Game Blueprint',
      spgWire: encodeSpgWire(genome),
      genome,
      certifiedFairPlayPolicy: activePolicy,
    });
  };

  const handleDownloadStandaloneHtmlGame = async () => {
    if (busyHtml) return;
    setBusyHtml(true);
    try {
      const { buildStandalonePlayable3DGameHtml } = await import(
        '../ecs-engine/standaloneGameExporter'
      );
      const html = buildStandalonePlayable3DGameHtml(ecsGenome);
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slug}_playable_3d_game.html`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setBusyHtml(false);
    }
  };

  const handleGlb = async () => {
    setBusy(true);
    try {
      await onExportGLB(`${slug}_world.glb`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="engine-export-modal-title"
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/75 p-4"
    >
      <div className="w-full max-w-lg rounded-xl bg-[#141a28] border border-slate-700 p-6 text-slate-100 shadow-2xl">
        <div className="flex items-start justify-between">
          <div>
            <h2 id="engine-export-modal-title" className="font-display text-lg font-bold">
              Export 3D Game, ECS Graph &amp; HBHL Data
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {engineMode === 'ecs'
                ? `${ecsGenome.name} · ${ecsGenome.genre} · ${ecsGenome.rules.filter((r) => r.enabled).length} Graph Rules`
                : `${genome.name} · ${activeClub.abbr} · ${AGE_COACHING_TIERS[ageTierId].label}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="text-slate-400 hover:text-white text-sm px-2 py-1 cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="mt-5 flex flex-col gap-2.5">
          <button
            type="button"
            disabled={busyHtml}
            onClick={handleDownloadStandaloneHtmlGame}
            className="w-full py-2.5 px-4 rounded-lg bg-emerald-500 text-slate-950 text-sm font-bold hover:bg-emerald-400 disabled:opacity-50 cursor-pointer text-left flex items-center justify-between"
          >
            <span>
              Download Standalone Playable 3D Web Game (.HTML)
            </span>
            <span className="text-xs font-mono-tabular text-slate-900">
              1-File Three.js
            </span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleGlb}
            className="w-full py-2.5 px-4 rounded-lg bg-white text-slate-950 text-sm font-semibold hover:bg-slate-200 disabled:opacity-50 cursor-pointer text-left flex items-center justify-between"
          >
            <span>
              {busy
                ? 'Packing 3D World GLB...'
                : `Download Active 3D ${engineMode === 'ecs' ? 'ECS World' : 'Arena'} & Actors (.GLB)`}
            </span>
            <span className="text-xs font-mono-tabular text-slate-600">
              glTF 2.0
            </span>
          </button>

          <button
            type="button"
            onClick={handleDownloadEcsBlueprint}
            className="w-full py-2.5 px-4 rounded-lg bg-sky-500/20 border border-sky-400/60 text-sky-100 text-sm font-medium hover:bg-sky-500/30 cursor-pointer text-left flex items-center justify-between"
          >
            <span>
              Download Universal ECS-Wire + Godot 4 Graph (.ecs.json)
            </span>
            <span className="text-xs font-mono-tabular text-sky-300">
              {ecsEconomy.wireTokens} tok
            </span>
          </button>

          <button
            type="button"
            onClick={handleDownloadSpgBlueprint}
            className="w-full py-2 px-4 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 text-xs font-medium hover:bg-slate-700 cursor-pointer text-left flex items-center justify-between"
          >
            <span>Download HBHL / SPG-Wire + Fair-Play Policy (.spg.json)</span>
            <span className="text-xs font-mono-tabular text-slate-400">
              {spgEconomy.wireTokens} tok
            </span>
          </button>
        </div>

        {/* Home Barn Hockey (EUH.Brain) 1:1 Drop-In JSON Exports */}
        <div className="mt-5 pt-4 border-t border-slate-800">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400 mb-2.5">
            Home Barn Hockey (EUH.Brain) Drop-In JSON · 200×85 ft
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() =>
                downloadJsonFile('aaron-plays.json', euhExports.aaronPlaysJson)
              }
              className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700/90 hover:border-emerald-400/70 text-left cursor-pointer transition-colors"
            >
              <div className="text-xs font-mono-tabular font-semibold text-white">
                aaron-plays.json
              </div>
              <div className="text-[10px] text-slate-400">
                Full 5-play book (feet)
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                downloadJsonFile('lab-play.json', euhExports.labPlayJson)
              }
              className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700/90 hover:border-emerald-400/70 text-left cursor-pointer transition-colors"
            >
              <div className="text-xs font-mono-tabular font-semibold text-white">
                lab-play.json
              </div>
              <div className="text-[10px] text-slate-400">
                Active play: {activePlay.id}
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                downloadJsonFile('coach-plan.json', euhExports.coachPlanJson)
              }
              className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700/90 hover:border-emerald-400/70 text-left cursor-pointer transition-colors"
            >
              <div className="text-xs font-mono-tabular font-semibold text-white">
                coach-plan.json
              </div>
              <div className="text-[10px] text-slate-400">
                {activeClub.abbr} · Whistle-only
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                downloadJsonFile(
                  'physics-dials.json',
                  euhExports.physicsDialsJson
                )
              }
              className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700/90 hover:border-emerald-400/70 text-left cursor-pointer transition-colors"
            >
              <div className="text-xs font-mono-tabular font-semibold text-white">
                physics-dials.json
              </div>
              <div className="text-[10px] text-slate-400">
                60 Hz EUH.Brain dials
              </div>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
