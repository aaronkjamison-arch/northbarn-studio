import { useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Cloud,
  Copy,
  Download,
  Film,
  Mic,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  UserCheck,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Accessible2DPad } from './a11y/Accessible2DPad';
import { IconButton } from './ui/IconButton';
import { CompactPillButton } from './ui/CompactPillButton';
import { ToggleButton } from './ui/ToggleButton';
import type { ImportedGlbAsset } from '../engine/importedGlbStore';
import {
  BEAT_FX_PRESETS,
  getStageHalfBounds,
  INDOOR_ROOM_PRESETS,
  type BeatFxPresetId,
  type IndoorRoomPresetId,
  type StageCastMark,
} from '../world/cinemaStageStudio';
import {
  createDefaultMusicVideoFilmProject,
  createDialogueSceneFilmProject,
  duplicateFilmScene,
  evaluateFilmProjectAtTime,
  getSceneStartOffsetSec,
  getTotalFilmDurationSec,
  type FilmActorDirection,
  type FilmCameraPresetId,
  type FilmCharacterAction,
  type FilmDirectorProject,
  type FilmDirectorScene,
  type FilmGazeTarget,
  type FilmMelodyContour,
  type FilmVocalMode,
} from '../world/filmDirectorStudio';
import {
  useCinemaActiveSceneIndex,
  useCinemaPlayheadSec,
} from '../world/cinemaPlayheadStore';
import type { BlockingPassMode } from './WorldViewport';

interface FilmDirectorPanelProps {
  project: FilmDirectorProject;
  onChangeProject: (next: FilmDirectorProject) => void;
  playing: boolean;
  onTogglePlay: () => void;
  onSeekPlayhead: (sec: number) => void;
  stageMarks: StageCastMark[];
  markGlbSlots?: Record<string, ImportedGlbAsset>;
  onOpenCharacterForge?: (targetMarkId?: string) => void;
  onBakeSceneToRealismOverlay: (sceneId: string) => Promise<void>;
  onExportDirectedMovie: (options: {
    scope: 'active_scene' | 'full_film';
    passMode: BlockingPassMode;
  }) => Promise<void>;
  recordingMovie: boolean;
  recordingPct: number;
  isDarkSky: boolean;
  storageError?: string | null;
  persistenceBlocked?: boolean;
  hasCorruptBackup?: boolean;
  onExportCorruptBackup?: () => void;
  onConfirmOverwriteStorage?: () => void;
}

const CAMERA_PRESETS: { id: FilmCameraPresetId; label: string; summary: string }[] = [
  {
    id: 'vocal_closeup_push',
    label: 'Vocal Close-Up Push',
    summary: 'Intimate push-in on singer/speaker face (VACE 0.62)',
  },
  {
    id: 'two_shot_dolly',
    label: 'Two-Shot Tracking Dolly',
    summary: 'Lateral tracking dolly framing Lead & Co-Star',
  },
  {
    id: 'over_shoulder_talk',
    label: 'Over-Shoulder Dialogue',
    summary: 'Narrative OTS conversation shot on active speaker',
  },
  {
    id: 'chorus_crane_rise',
    label: 'Chorus Crane Rise',
    summary: 'Sweeping full-stage performance crane lift (VACE 0.82)',
  },
  {
    id: 'orbit_hero_arc',
    label: 'Hero Orbit Arc',
    summary: '100° wrap-around cinema arc around focal performer',
  },
  {
    id: 'custom_keyframes',
    label: 'Custom Keyframes',
    summary: 'Exact user Start [X,Y,Z] -> End [X,Y,Z] camera rail',
  },
];

const CHARACTER_ACTIONS: { id: FilmCharacterAction; label: string }[] = [
  { id: 'sing_perform', label: 'Sing / Perform' },
  { id: 'talk_gesture', label: 'Talk & Gesture' },
  { id: 'walk', label: 'Walk Path' },
  { id: 'turn_to_partner', label: 'Turn to Partner' },
  { id: 'reach', label: 'Dramatic Reach' },
  { id: 'kneel', label: 'Kneel Pose' },
  { id: 'surge', label: 'Choreo Surge' },
  { id: 'idle', label: 'Natural Stand' },
];

const GAZE_TARGETS: { id: FilmGazeTarget; label: string }[] = [
  { id: 'camera', label: 'Camera Lens' },
  { id: 'partner', label: 'Co-Star / Partner' },
  { id: 'path', label: 'Walk Direction' },
  { id: 'forward', label: 'Body Forward' },
];

const MELODY_CONTOURS: { id: FilmMelodyContour; label: string }[] = [
  { id: 'pop_hook', label: 'Pop Hook Rise' },
  { id: 'ballad_sustain', label: 'Ballad Sustain' },
  { id: 'duet_harmony', label: 'Harmony 3rd/5th' },
  { id: 'rap_staccato', label: 'Rhythmic Cadence' },
  { id: 'natural_speech', label: 'Natural Speech' },
];

function FilmTimelineScrubber({
  project,
  totalSec,
  onSeekPlayhead,
}: {
  project: FilmDirectorProject;
  totalSec: number;
  onSeekPlayhead: (sec: number) => void;
}) {
  const playheadSec = useCinemaPlayheadSec();
  const activeSceneIndex = useCinemaActiveSceneIndex(project);
  const sceneCount = Math.max(1, project.scenes.length);

  return (
    <div className="flex-1 flex flex-col gap-0.5 min-w-0">
      <div className="flex items-center justify-between text-[10px] font-mono-tabular">
        <span className="text-[var(--color-accent-sky)] font-semibold truncate">
          Cut {activeSceneIndex + 1}/{sceneCount}
        </span>
        <span>
          {playheadSec.toFixed(1)}s / {totalSec.toFixed(1)}s
        </span>
      </div>
      <input
        type="range"
        aria-label="Master film timeline scrubber"
        min={0}
        max={totalSec}
        step={0.05}
        value={Math.min(totalSec, playheadSec)}
        onChange={(e) => onSeekPlayhead(parseFloat(e.target.value))}
        className="studio-slider w-full"
      />
    </div>
  );
}

function SceneSequencerGrid({
  project,
  activeSceneId,
  isDarkSky,
  subtleSurface,
  onSelectScene,
}: {
  project: FilmDirectorProject;
  activeSceneId: string;
  isDarkSky: boolean;
  subtleSurface: string;
  onSelectScene: (sceneId: string) => void;
}) {
  const activeSceneIndex = useCinemaActiveSceneIndex(project);

  return (
    <div
      role="group"
      aria-label="Scene cuts"
      className="grid grid-cols-2 gap-1.5"
    >
      {project.scenes.map((sc, idx) => {
        const isSelected = sc.id === activeSceneId;
        const isLivePlaying = activeSceneIndex === idx;
        return (
          <ToggleButton
            key={sc.id}
            pressed={isSelected}
            onClick={() => onSelectScene(sc.id)}
            className={`px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer studio-focus-ring ${
              isSelected
                ? isDarkSky
                  ? 'bg-slate-100 text-slate-950 border-2 border-slate-100'
                  : 'bg-slate-900 text-white border-2 border-slate-900'
                : isLivePlaying
                  ? 'border-sky-400/80 bg-sky-500/10'
                  : subtleSurface
            }`}
          >
            <div className="flex items-center justify-between text-[10px] font-mono-tabular opacity-80">
              <span>
                {isSelected && <span aria-hidden="true">✓ </span>}
                CUT {idx + 1}
              </span>
              <span>
                {sc.durationSec.toFixed(1)}s · {sc.camera.focalLengthMm}mm
              </span>
            </div>
            <div className="text-[11px] font-semibold truncate mt-0.5">
              {sc.title.replace(/^Scene \d+\s*·\s*|^Shot \d+\s*·\s*/i, '')}
            </div>
          </ToggleButton>
        );
      })}
    </div>
  );
}

function LiveActorPlayheadOverlay({
  project,
  activeScene,
  halfWidthM,
  halfDepthM,
}: {
  project: FilmDirectorProject;
  activeScene: FilmDirectorScene;
  halfWidthM: number;
  halfDepthM: number;
}) {
  const playheadSec = useCinemaPlayheadSec();
  const liveFrame = evaluateFilmProjectAtTime(project, playheadSec);
  if (liveFrame.scene.id !== activeScene.id) {
    return null;
  }

  return (
    <g>
      {activeScene.actors.map((act) => {
        if (!act.enabled) return null;
        const liveAct = liveFrame.actors[act.markId];
        const sx = 12 + ((act.startX / halfWidthM + 1) * 0.5) * 132;
        const sz = 12 + ((act.startZ / halfDepthM + 1) * 0.5) * 78;
        const lx = liveAct
          ? 12 + ((liveAct.x / halfWidthM + 1) * 0.5) * 132
          : sx;
        const lz = liveAct
          ? 12 + ((liveAct.z / halfDepthM + 1) * 0.5) * 78
          : sz;
        return (
          <circle
            key={act.markId}
            cx={lx}
            cy={lz}
            r="6.8"
            fill="none"
            stroke="#ffffff"
            strokeWidth="1.1"
          />
        );
      })}
    </g>
  );
}

function FilmVaceLockBadge({ project }: { project: FilmDirectorProject }) {
  const playheadSec = useCinemaPlayheadSec();
  const liveFrame = evaluateFilmProjectAtTime(project, playheadSec);

  return (
    <span className="text-[10px] font-mono-tabular text-[var(--color-status-healthy)]">
      VACE Lock {liveFrame.recommendedVaceStrength.toFixed(2)}
    </span>
  );
}

export function FilmDirectorPanel({
  project,
  onChangeProject,
  playing,
  onTogglePlay,
  onSeekPlayhead,
  stageMarks,
  markGlbSlots,
  onOpenCharacterForge,
  onBakeSceneToRealismOverlay,
  onExportDirectedMovie,
  recordingMovie,
  recordingPct,
  isDarkSky,
  storageError,
  persistenceBlocked = false,
  hasCorruptBackup = false,
  onExportCorruptBackup,
  onConfirmOverwriteStorage,
}: FilmDirectorPanelProps) {
  const [selectedActorMarkId, setSelectedActorMarkId] = useState<string>('mark_lead');
  const [waypointDragEndpoint, setWaypointDragEndpoint] = useState<'start' | 'end'>('end');
  const [exportPassMode, setExportPassMode] = useState<BlockingPassMode>('pbr');

  const mutedText = isDarkSky ? 'text-slate-400' : 'text-slate-500';
  const subtleSurface = isDarkSky
    ? 'bg-[#1f2431] border-slate-700/80'
    : 'bg-slate-50 border-slate-200/90';
  const controlSurface = isDarkSky
    ? 'bg-[#1f2431] border-border-control studio-focus-ring'
    : 'bg-slate-50 border-border-control studio-focus-ring';
  const cardSurface = isDarkSky
    ? 'bg-[#11151e] border-slate-800'
    : 'bg-slate-100/80 border-slate-200';

  const totalSec = getTotalFilmDurationSec(project);
  const activeScene: FilmDirectorScene =
    project.scenes.find((s) => s.id === project.selectedSceneId) ??
    project.scenes[0]!;

  const { halfWidthM, halfDepthM } = getStageHalfBounds(
    activeScene.stageMode,
    activeScene.roomId
  );

  const updateScene = (patch: Partial<FilmDirectorScene>) => {
    onChangeProject({
      ...project,
      scenes: project.scenes.map((s) =>
        s.id === activeScene.id ? { ...s, ...patch } : s
      ),
    });
  };

  const selectedActorDir: FilmActorDirection =
    activeScene.actors.find((a) => a.markId === selectedActorMarkId) ??
    activeScene.actors[0]!;

  const updateSelectedActor = (patch: Partial<FilmActorDirection>) => {
    updateScene({
      actors: activeScene.actors.map((a) =>
        a.markId === selectedActorDir.markId ? { ...a, ...patch } : a
      ),
    });
  };

  const handleSelectScene = (sceneId: string) => {
    onChangeProject({ ...project, selectedSceneId: sceneId });
    const startOffset = getSceneStartOffsetSec(project, sceneId);
    onSeekPlayhead(startOffset + 0.05);
  };

  const handleDeleteScene = (sceneId: string) => {
    if (project.scenes.length <= 1) return;
    const remaining = project.scenes.filter((s) => s.id !== sceneId);
    const nextSel = remaining[0]!.id;
    onChangeProject({
      ...project,
      selectedSceneId: nextSel,
      scenes: remaining,
    });
    onSeekPlayhead(0);
  };

  const handleMapCoordsChange = ([worldX, worldZ]: [number, number]) => {
    if (!selectedActorDir) return;
    if (waypointDragEndpoint === 'start') {
      updateSelectedActor({ enabled: true, startX: worldX, startZ: worldZ });
    } else {
      updateSelectedActor({ enabled: true, endX: worldX, endZ: worldZ });
    }
  };

  const activeWaypointCoords: [number, number] = selectedActorDir
    ? waypointDragEndpoint === 'start'
      ? [selectedActorDir.startX, selectedActorDir.startZ]
      : [selectedActorDir.endX, selectedActorDir.endZ]
    : [0, 0];

  const getMarkMeta = (markId: string) =>
    stageMarks.find((m) => m.id === markId) ?? {
      id: markId,
      roleLabel: markId.replace('mark_', ''),
      badgeColorHex: '#38bdf8',
    };

  return (
    <div className="flex flex-col gap-3.5" data-testid="film-director-panel">
      {(storageError || persistenceBlocked) && (
        <div
          role="alert"
          aria-live="assertive"
          data-testid="film-director-storage-alert"
          className={`p-3 rounded-xl border flex flex-col gap-2 ${
            isDarkSky
              ? 'bg-amber-950/60 border-amber-500/50 text-amber-100'
              : 'bg-amber-50 border-amber-300 text-amber-950'
          }`}
        >
          <div className="flex items-start gap-2">
            <AlertTriangle
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                isDarkSky ? 'text-amber-300' : 'text-amber-700'
              }`}
              aria-hidden="true"
            />
            <div className="flex flex-col gap-1 min-w-0">
              <span className="text-xs font-semibold">
                {persistenceBlocked
                  ? 'Auto-Save Paused — Unreadable Saved Project'
                  : 'Film Director Storage Warning'}
              </span>
              <p
                className={`text-[11px] leading-relaxed ${
                  isDarkSky ? 'text-amber-200/90' : 'text-amber-900'
                }`}
              >
                {storageError ??
                  'Saved Film Director project could not be loaded. Auto-save is paused to protect existing data.'}
              </p>
            </div>
          </div>
          {((hasCorruptBackup && onExportCorruptBackup) ||
            (persistenceBlocked && onConfirmOverwriteStorage)) && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {hasCorruptBackup && onExportCorruptBackup && (
                <CompactPillButton
                  onClick={onExportCorruptBackup}
                  className={`rounded-lg text-[11px] font-semibold border ${
                    isDarkSky
                      ? 'bg-amber-900/60 border-amber-400/60 text-amber-100 hover:bg-amber-800/70'
                      : 'bg-white border-amber-400 text-amber-950 hover:bg-amber-100'
                  }`}
                >
                  <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Export Raw Backup
                </CompactPillButton>
              )}
              {persistenceBlocked && onConfirmOverwriteStorage && (
                <CompactPillButton
                  onClick={onConfirmOverwriteStorage}
                  className={`rounded-lg text-[11px] font-semibold border ${
                    isDarkSky
                      ? 'bg-rose-950/70 border-rose-400/60 text-rose-100 hover:bg-rose-900/80'
                      : 'bg-rose-50 border-rose-400 text-rose-900 hover:bg-rose-100'
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Overwrite Saved Data
                </CompactPillButton>
              )}
            </div>
          )}
        </div>
      )}

      {/* 1. Template Switcher + Master Film Timeline Transport */}
      <div className={`p-3 rounded-xl border flex flex-col gap-2.5 ${cardSurface}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Film className="w-3.5 h-3.5 text-[var(--color-accent-sky)] shrink-0" />
            <span className="text-xs font-semibold truncate">{project.title}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <CompactPillButton
              aria-pressed={project.templateId === 'ai_pop_music_video'}
              onClick={() => {
                const next = createDefaultMusicVideoFilmProject();
                onChangeProject(next);
                onSeekPlayhead(0);
              }}
              className={`rounded text-[11px] font-medium border ${
                project.templateId === 'ai_pop_music_video'
                  ? 'bg-sky-400 text-slate-950 border-sky-400 font-semibold'
                  : subtleSurface
              }`}
            >
              Music Video
            </CompactPillButton>
            <CompactPillButton
              aria-pressed={project.templateId === 'narrative_dialogue'}
              onClick={() => {
                const next = createDialogueSceneFilmProject();
                onChangeProject(next);
                onSeekPlayhead(0);
              }}
              className={`rounded text-[11px] font-medium border ${
                project.templateId === 'narrative_dialogue'
                  ? 'bg-sky-400 text-slate-950 border-sky-400 font-semibold'
                  : subtleSurface
              }`}
            >
              Dialogue Cut
            </CompactPillButton>
          </div>
        </div>

        {/* Play / Scrub Master Film Timeline */}
        <div className="flex items-center gap-2">
          <CompactPillButton
            onClick={onTogglePlay}
            srContext="directed film"
            className={`gap-1.5 px-3 rounded-lg text-xs font-semibold shrink-0 ${
              playing
                ? 'bg-amber-400 text-slate-950'
                : isDarkSky
                  ? 'bg-white text-slate-950 hover:bg-slate-200'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
            }`}
          >
            {playing ? (
              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{playing ? 'Pause' : 'Play Film'}</span>
          </CompactPillButton>

          <FilmTimelineScrubber
            project={project}
            totalSec={totalSec}
            onSeekPlayhead={onSeekPlayhead}
          />

          <IconButton
            onClick={() =>
              onChangeProject({
                ...project,
                vocalGuideAudio: !project.vocalGuideAudio,
              })
            }
            aria-pressed={project.vocalGuideAudio}
            aria-label="Synthesized vocal formant and beat audio guide"
            title="Toggle synthesized vocal formant & beat audio guide"
            className={`p-1.5 rounded-lg border ${
              project.vocalGuideAudio
                ? isDarkSky
                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                  : 'bg-emerald-500/15 border-emerald-600 text-emerald-800'
                : subtleSurface
            }`}
          >
            {project.vocalGuideAudio ? (
              <Volume2 className="w-3.5 h-3.5" />
            ) : (
              <VolumeX className="w-3.5 h-3.5" />
            )}
          </IconButton>
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px]">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={project.showSubtitles}
              onChange={(e) =>
                onChangeProject({ ...project, showSubtitles: e.target.checked })
              }
              className="accent-sky-400"
            />
            <span>Live Lyrics / Subtitles</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={project.letterbox}
              onChange={(e) =>
                onChangeProject({ ...project, letterbox: e.target.checked })
              }
              className="accent-sky-400"
            />
            <span>2.39:1 Anamorphic Bars</span>
          </label>
        </div>
      </div>

      {/* 2. Multi-Scene Shot Sequencer Strip */}
      <div className={`p-3 rounded-xl border flex flex-col gap-2.5 ${cardSurface}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold">
            Scene Sequencer ({project.scenes.length} Cuts)
          </span>
          <div className="flex items-center gap-1">
            <CompactPillButton
              onClick={() => {
                const next = duplicateFilmScene(project, activeScene.id);
                onChangeProject(next);
                onSeekPlayhead(getSceneStartOffsetSec(next, next.selectedSceneId) + 0.05);
              }}
              className={`rounded-md text-[11px] font-medium border ${subtleSurface}`}
              title="Add new scene cut after current scene"
            >
              <Plus className="w-3 h-3" />
              <span>Add Cut</span>
            </CompactPillButton>
            {project.scenes.length > 1 && (
              <IconButton
                onClick={() => handleDeleteScene(activeScene.id)}
                aria-label="Delete active scene"
                className={`rounded-md border ${
                  isDarkSky ? 'text-rose-400' : 'text-rose-700'
                } ${subtleSurface}`}
                title="Delete current scene"
              >
                <Trash2 className="w-3 h-3" />
              </IconButton>
            )}
          </div>
        </div>

        <SceneSequencerGrid
          project={project}
          activeSceneId={activeScene.id}
          isDarkSky={isDarkSky}
          subtleSurface={subtleSurface}
          onSelectScene={handleSelectScene}
        />

        {/* Scene Title, Set Venue, Duration & BPM */}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <label className="col-span-2 flex flex-col gap-1">
            <span className={`text-[10px] uppercase tracking-wider ${mutedText}`}>
              Scene Cut Title
            </span>
            <input
              type="text"
              value={activeScene.title}
              onChange={(e) => updateScene({ title: e.target.value })}
              className={`px-2.5 py-1.5 rounded-lg border text-xs ${controlSurface}`}
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className={`text-[10px] uppercase tracking-wider ${mutedText}`}>
              3D Set / Venue
            </span>
            <select
              value={
                activeScene.stageMode === 'outdoor_world'
                  ? 'outdoor_world'
                  : activeScene.roomId
              }
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'outdoor_world') {
                  updateScene({ stageMode: 'outdoor_world' });
                } else {
                  updateScene({
                    stageMode: 'indoor_room',
                    roomId: val as IndoorRoomPresetId,
                  });
                }
              }}
              className={`px-2 py-1.5 rounded-lg border text-xs ${controlSurface}`}
            >
              {INDOOR_ROOM_PRESETS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} (Indoor)
                </option>
              ))}
              <option value="outdoor_world">Outdoor Terrain World</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className={`text-[10px] uppercase tracking-wider ${mutedText}`}>
              Atmosphere Beat FX
            </span>
            <select
              value={activeScene.beatFxPreset}
              onChange={(e) =>
                updateScene({ beatFxPreset: e.target.value as BeatFxPresetId })
              }
              className={`px-2 py-1.5 rounded-lg border text-xs ${controlSurface}`}
            >
              {BEAT_FX_PRESETS.map((fx) => (
                <option key={fx.id} value={fx.id}>
                  {fx.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-0.5">
            <div className="flex justify-between text-[11px]">
              <span className={mutedText}>Duration</span>
              <span className="font-mono-tabular">{activeScene.durationSec.toFixed(1)}s</span>
            </div>
            <input
              type="range"
              min={2}
              max={12}
              step={0.5}
              value={activeScene.durationSec}
              onChange={(e) =>
                updateScene({ durationSec: parseFloat(e.target.value) })
              }
              className="studio-slider w-full"
            />
          </label>

          <label className="flex flex-col gap-0.5">
            <div className="flex justify-between text-[11px]">
              <span className={mutedText}>Tempo</span>
              <span className="font-mono-tabular">{activeScene.bpm} BPM</span>
            </div>
            <input
              type="range"
              min={70}
              max={176}
              step={2}
              value={activeScene.bpm}
              onChange={(e) => {
                const bpm = parseInt(e.target.value, 10);
                updateScene({ bpm });
              }}
              className="studio-slider w-full"
            />
          </label>
        </div>
      </div>

      {/* 3. Character Movements, Waypoints, Singing & Talking Lip-Sync */}
      <div className={`p-3 rounded-xl border flex flex-col gap-2.5 ${cardSurface}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Mic className="w-3.5 h-3.5 text-[var(--color-accent-primary)]" />
            <span className="text-xs font-semibold">
              Character Blocking, Singing & Talking
            </span>
          </div>
          {onOpenCharacterForge && (
            <CompactPillButton
              onClick={() => onOpenCharacterForge(selectedActorDir.markId)}
              className={`rounded-md border text-[10px] font-semibold ${
                isDarkSky
                  ? 'bg-amber-400/15 border-amber-400/50 text-amber-300 hover:bg-amber-400/25'
                  : 'bg-amber-500/15 border-amber-600/60 text-amber-900 hover:bg-amber-500/25'
              }`}
            >
              Forge Rigged .GLB
            </CompactPillButton>
          )}
        </div>

        {/* Actor Slot Tabs */}
        <div
          role="group"
          aria-label="Scene cast actors"
          className="flex flex-wrap items-center gap-1"
        >
          {activeScene.actors.map((act) => {
            const meta = getMarkMeta(act.markId);
            const isSel = act.markId === selectedActorDir.markId;
            const hasGlb = Boolean(markGlbSlots?.[act.markId]);
            return (
              <ToggleButton
                key={act.markId}
                pressed={isSel}
                onClick={() => setSelectedActorMarkId(act.markId)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer studio-focus-ring ${
                  isSel
                    ? isDarkSky
                      ? 'bg-slate-100 text-slate-950 border-2 border-slate-100 font-semibold underline underline-offset-2'
                      : 'bg-slate-900 text-white border-2 border-slate-900 font-semibold underline underline-offset-2'
                    : subtleSurface
                }`}
              >
                {isSel && <span aria-hidden="true">✓</span>}
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-full"
                  style={{
                    backgroundColor: meta.badgeColorHex,
                    opacity: act.enabled ? 1 : 0.3,
                  }}
                />
                <span>{meta.roleLabel}</span>
                {act.vocalMode !== 'silent' && act.enabled && (
                  <span
                    className={`text-[9px] font-mono uppercase px-1 rounded ${
                      isSel
                        ? isDarkSky
                          ? 'bg-sky-200/70 text-sky-900'
                          : 'bg-sky-500/25 text-sky-200'
                        : 'bg-[var(--color-accent-sky-bg)] text-[var(--color-accent-sky)]'
                    }`}
                  >
                    {act.vocalMode === 'singing' ? 'SING' : 'TALK'}
                  </span>
                )}
                {hasGlb && (
                  <span
                    className={`text-[9px] font-mono font-bold ${
                      isSel
                        ? isDarkSky
                          ? 'text-emerald-800'
                          : 'text-emerald-200'
                        : 'text-[var(--color-status-healthy)]'
                    }`}
                  >
                    GLB
                  </span>
                )}
              </ToggleButton>
            );
          })}
        </div>

        {/* Interactive Start -> End Waypoint Blocking Floor Plan */}
        <div className="flex items-start gap-3">
          <div className="w-[156px] shrink-0">
              <Accessible2DPad
                groupLabel={`Scene blocking path for ${getMarkMeta(selectedActorDir.markId).roleLabel}`}
                padLabel={`Scene character ${waypointDragEndpoint} waypoint path map`}
                value={activeWaypointCoords}
                onChange={handleMapCoordsChange}
                xRange={[-halfWidthM, halfWidthM]}
                yRange={[-halfDepthM, halfDepthM]}
                xLabel="X (m)"
                yLabel="Z (m)"
                step={0.5}
                fineStep={0.1}
                largeStep={1.5}
                invertY={false}
                isDark={isDarkSky}
                padTestId="film-director-blocking-pad"
                valueText={`${getMarkMeta(selectedActorDir.markId).roleLabel} ${waypointDragEndpoint} waypoint: X ${activeWaypointCoords[0].toFixed(2)} meters, Z ${activeWaypointCoords[1].toFixed(2)} meters`}
                padClassName={`w-[156px] h-[106px] rounded-xl border border-border-control cursor-crosshair select-none touch-none overflow-hidden ${
                  isDarkSky ? 'bg-[#0b0f17]' : 'bg-white'
                }`}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 156 106"
                  className="w-full h-full pointer-events-none"
                >
                  <rect
                    x="8"
                    y="8"
                    width="140"
                    height="86"
                    fill="none"
                    stroke={isDarkSky ? '#334155' : '#cbd5e1'}
                    strokeWidth="1.5"
                    strokeDasharray="3 2"
                  />
                  <text
                    x="78"
                    y="102"
                    textAnchor="middle"
                    fill={isDarkSky ? '#94a3b8' : '#475569'}
                    fontSize="7.5"
                    fontFamily="monospace"
                  >
                    ▲ CAMERA FOURTH WALL (+Z)
                  </text>

                  {activeScene.actors.map((act) => {
                    const meta = getMarkMeta(act.markId);
                    const sx = 12 + ((act.startX / halfWidthM + 1) * 0.5) * 132;
                    const sz = 12 + ((act.startZ / halfDepthM + 1) * 0.5) * 78;
                    const ex = 12 + ((act.endX / halfWidthM + 1) * 0.5) * 132;
                    const ez = 12 + ((act.endZ / halfDepthM + 1) * 0.5) * 78;
                    const isSel = act.markId === selectedActorDir.markId;

                    return (
                      <g key={act.markId} opacity={act.enabled ? 1 : 0.2}>
                        <line
                          x1={sx}
                          y1={sz}
                          x2={ex}
                          y2={ez}
                          stroke={meta.badgeColorHex}
                          strokeWidth={isSel ? 2 : 1.2}
                          strokeDasharray="3 2"
                        />
                        {/* Start Mark (hollow ring) */}
                        <circle
                          cx={sx}
                          cy={sz}
                          r={isSel ? 4.2 : 3.2}
                          fill="#0b0f17"
                          stroke={meta.badgeColorHex}
                          strokeWidth="1.6"
                        />
                        {/* End Mark (filled target) */}
                        <circle
                          cx={ex}
                          cy={ez}
                          r={isSel ? 4.8 : 3.6}
                          fill={meta.badgeColorHex}
                        />
                        {/* Active waypoint focus halo */}
                        {isSel && (
                          <circle
                            cx={waypointDragEndpoint === 'start' ? sx : ex}
                            cy={waypointDragEndpoint === 'start' ? sz : ez}
                            r="7.5"
                            fill="none"
                            stroke="#38bdf8"
                            strokeWidth="1.5"
                          />
                        )}
                      </g>
                    );
                  })}
                  {/* Live Playhead Position */}
                  <LiveActorPlayheadOverlay
                    project={project}
                    activeScene={activeScene}
                    halfWidthM={halfWidthM}
                    halfDepthM={halfDepthM}
                  />
                </svg>
              </Accessible2DPad>
            </div>

          <div className="flex flex-col gap-1.5 min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <label className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedActorDir.enabled}
                  onChange={(e) =>
                    updateSelectedActor({ enabled: e.target.checked })
                  }
                  className="accent-sky-400"
                />
                <span>Active in Cut</span>
              </label>
            </div>

            <div
              role="group"
              aria-label="Waypoint drag endpoint"
              className="flex items-center gap-1"
            >
              <ToggleButton
                pressed={waypointDragEndpoint === 'start'}
                onClick={() => setWaypointDragEndpoint('start')}
                className={`flex-1 py-1 px-1.5 rounded text-[10px] font-medium border cursor-pointer studio-focus-ring ${
                  waypointDragEndpoint === 'start'
                    ? 'bg-sky-400 text-slate-950 border-2 border-sky-400 font-semibold underline underline-offset-2'
                    : subtleSurface
                }`}
              >
                {waypointDragEndpoint === 'start' && (
                  <span aria-hidden="true">✓ </span>
                )}
                ○ Drag Start
              </ToggleButton>
              <ToggleButton
                pressed={waypointDragEndpoint === 'end'}
                onClick={() => setWaypointDragEndpoint('end')}
                className={`flex-1 py-1 px-1.5 rounded text-[10px] font-medium border cursor-pointer studio-focus-ring ${
                  waypointDragEndpoint === 'end'
                    ? 'bg-sky-400 text-slate-950 border-2 border-sky-400 font-semibold underline underline-offset-2'
                    : subtleSurface
                }`}
              >
                {waypointDragEndpoint === 'end' && (
                  <span aria-hidden="true">✓ </span>
                )}
                ● Drag End
              </ToggleButton>
            </div>

            <button
              type="button"
              onClick={() =>
                updateSelectedActor({
                  endX: selectedActorDir.startX,
                  endZ: selectedActorDir.startZ,
                  endYawDeg: selectedActorDir.startYawDeg,
                })
              }
              className={`inline-flex items-center justify-center gap-1 py-1 px-2 rounded text-[10px] border cursor-pointer ${subtleSurface}`}
            >
              <Copy className="w-2.5 h-2.5" />
              <span>Hold Mark (Stationary)</span>
            </button>

            <span className="text-[10px] font-mono-tabular text-[var(--color-accent-sky)] truncate">
              ({selectedActorDir.startX},{selectedActorDir.startZ}) → (
              {selectedActorDir.endX},{selectedActorDir.endZ})m
            </span>
          </div>
        </div>

        {/* Action + Eye Gaze + Start/End Yaw */}
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <span className={`text-[10px] uppercase tracking-wider ${mutedText}`}>
              Body Movement
            </span>
            <select
              value={selectedActorDir.action}
              onChange={(e) =>
                updateSelectedActor({
                  action: e.target.value as FilmCharacterAction,
                })
              }
              className={`px-2 py-1.5 rounded-lg border text-xs ${controlSurface}`}
            >
              {CHARACTER_ACTIONS.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className={`text-[10px] uppercase tracking-wider ${mutedText}`}>
              Head / Eye Gaze
            </span>
            <select
              value={selectedActorDir.gazeTarget}
              onChange={(e) =>
                updateSelectedActor({
                  gazeTarget: e.target.value as FilmGazeTarget,
                })
              }
              className={`px-2 py-1.5 rounded-lg border text-xs ${controlSurface}`}
            >
              {GAZE_TARGETS.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-0.5">
            <div className="flex justify-between text-[10px]">
              <span className={mutedText}>Start Facing</span>
              <span className="font-mono-tabular">{selectedActorDir.startYawDeg}°</span>
            </div>
            <input
              type="range"
              min={-180}
              max={180}
              step={2}
              value={selectedActorDir.startYawDeg}
              onChange={(e) =>
                updateSelectedActor({ startYawDeg: parseInt(e.target.value, 10) })
              }
              className="studio-slider w-full"
            />
          </label>

          <label className="flex flex-col gap-0.5">
            <div className="flex justify-between text-[10px]">
              <span className={mutedText}>End Facing</span>
              <span className="font-mono-tabular">{selectedActorDir.endYawDeg}°</span>
            </div>
            <input
              type="range"
              min={-180}
              max={180}
              step={2}
              value={selectedActorDir.endYawDeg}
              onChange={(e) =>
                updateSelectedActor({ endYawDeg: parseInt(e.target.value, 10) })
              }
              className="studio-slider w-full"
            />
          </label>
        </div>

        {/* Vocal Performance & Phoneme-to-Viseme Lip-Sync Script */}
        <div className={`p-2.5 rounded-lg border flex flex-col gap-2 ${subtleSurface}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold flex items-center gap-1">
              <UserCheck className="w-3 h-3 text-[var(--color-accent-sky)]" />
              Lip-Sync Voice Mode
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {(['silent', 'talking', 'singing'] as FilmVocalMode[]).map((vm) => (
                <CompactPillButton
                  key={vm}
                  aria-pressed={selectedActorDir.vocalMode === vm}
                  onClick={() => updateSelectedActor({ vocalMode: vm })}
                  className={`rounded text-[10px] font-medium capitalize ${
                    selectedActorDir.vocalMode === vm
                      ? 'bg-sky-400 text-slate-950 font-semibold'
                      : 'opacity-75 hover:opacity-100'
                  }`}
                >
                  {vm}
                </CompactPillButton>
              ))}
            </div>
          </div>

          {selectedActorDir.vocalMode !== 'silent' && (
            <>
              <label className="flex flex-col gap-1">
                <span className={`text-[10px] ${mutedText}`}>
                  {selectedActorDir.vocalMode === 'singing'
                    ? 'Sung Lyrics (drives 79-bone Jaw, Lips, Breath & Pitch)'
                    : 'Spoken Dialogue Line (drives Jaw & Conversational Gestures)'}
                </span>
                <input
                  type="text"
                  value={selectedActorDir.scriptLine}
                  onChange={(e) =>
                    updateSelectedActor({ scriptLine: e.target.value })
                  }
                  placeholder={
                    selectedActorDir.vocalMode === 'singing'
                      ? 'Enter lyrics for this shot...'
                      : 'Enter dialogue for this shot...'
                  }
                  className={`px-2.5 py-1.5 rounded-md border border-border-control text-xs studio-focus-ring ${
                    isDarkSky
                      ? 'bg-[#0e131d] text-white'
                      : 'bg-white text-slate-900'
                  }`}
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-0.5">
                  <span className={`text-[10px] ${mutedText}`}>Vocal Phrasing</span>
                  <select
                    value={selectedActorDir.melodyContour}
                    onChange={(e) =>
                      updateSelectedActor({
                        melodyContour: e.target.value as FilmMelodyContour,
                      })
                    }
                    className={`px-2 py-1 rounded border border-border-control text-[11px] studio-focus-ring ${
                      isDarkSky
                        ? 'bg-[#0e131d]'
                        : 'bg-white'
                    }`}
                  >
                    {MELODY_CONTOURS.map((mc) => (
                      <option key={mc.id} value={mc.id}>
                        {mc.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-0.5">
                  <div className="flex justify-between text-[10px]">
                    <span className={mutedText}>Voice Pitch</span>
                    <span className="font-mono-tabular">
                      {Math.round(selectedActorDir.voicePitchHz)} Hz
                    </span>
                  </div>
                  <input
                    type="range"
                    min={110}
                    max={392}
                    step={4}
                    value={selectedActorDir.voicePitchHz}
                    onChange={(e) =>
                      updateSelectedActor({
                        voicePitchHz: parseFloat(e.target.value),
                      })
                    }
                    className="studio-slider w-full"
                  />
                </label>
              </div>
            </>
          )}
        </div>
      </div>

      {/* 4. Camera Choreography & Lens Movement */}
      <div className={`p-3 rounded-xl border flex flex-col gap-2.5 ${cardSurface}`}>
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold flex items-center gap-1.5">
            <Camera className="w-3.5 h-3.5 text-[var(--color-accent-sky)]" />
            Camera Movement & Lens
          </span>
          <FilmVaceLockBadge project={project} />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="col-span-2 flex flex-col gap-1">
            <span className={`text-[10px] uppercase tracking-wider ${mutedText}`}>
              Camera Rig Trajectory
            </span>
            <select
              value={activeScene.camera.preset}
              onChange={(e) =>
                updateScene({
                  camera: {
                    ...activeScene.camera,
                    preset: e.target.value as FilmCameraPresetId,
                  },
                })
              }
              className={`px-2.5 py-1.5 rounded-lg border text-xs ${controlSurface}`}
            >
              {CAMERA_PRESETS.map((cp) => (
                <option key={cp.id} value={cp.id}>
                  {cp.label} — {cp.summary}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className={`text-[10px] uppercase tracking-wider ${mutedText}`}>
              Primary Focus Actor
            </span>
            <select
              value={activeScene.camera.focusMarkId}
              onChange={(e) =>
                updateScene({
                  camera: {
                    ...activeScene.camera,
                    focusMarkId: e.target.value,
                  },
                })
              }
              className={`px-2 py-1.5 rounded-lg border text-xs ${controlSurface}`}
            >
              {stageMarks.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.roleLabel}
                </option>
              ))}
            </select>
          </label>

          <div className="flex flex-col gap-1">
            <span className={`text-[10px] uppercase tracking-wider ${mutedText}`}>
              Lens Start → End (mm)
            </span>
            <div className="grid grid-cols-2 gap-1">
              <select
                aria-label="Start lens focal length"
                value={activeScene.camera.focalLengthMm}
                onChange={(e) => {
                  const mm = parseInt(e.target.value, 10);
                  updateScene({
                    camera: {
                      ...activeScene.camera,
                      focalLengthMm: mm,
                    },
                  });
                }}
                className={`px-1.5 py-1.5 rounded-lg border text-xs font-mono-tabular ${controlSurface}`}
              >
                {[24, 35, 50, 85].map((mm) => (
                  <option key={mm} value={mm}>
                    {mm}mm
                  </option>
                ))}
              </select>
              <select
                aria-label="End lens focal length"
                value={activeScene.camera.endFocalLengthMm}
                onChange={(e) => {
                  const mm = parseInt(e.target.value, 10);
                  updateScene({
                    camera: {
                      ...activeScene.camera,
                      endFocalLengthMm: mm,
                    },
                  });
                }}
                className={`px-1.5 py-1.5 rounded-lg border text-xs font-mono-tabular ${controlSurface}`}
              >
                {[24, 35, 50, 85].map((mm) => (
                  <option key={mm} value={mm}>
                    → {mm}mm
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {activeScene.camera.preset === 'custom_keyframes' && (
          <div className="grid grid-cols-3 gap-1.5 pt-1 text-[10px]">
            {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
              <label key={`s-${axis}`} className="flex flex-col gap-0.5">
                <span className={mutedText}>Start Cam {axis}</span>
                <input
                  type="number"
                  step={0.2}
                  value={activeScene.camera.startPos[idx]}
                  onChange={(e) => {
                    const nextPos: [number, number, number] = [
                      ...activeScene.camera.startPos,
                    ];
                    nextPos[idx] = parseFloat(e.target.value) || 0;
                    updateScene({
                      camera: { ...activeScene.camera, startPos: nextPos },
                    });
                  }}
                  className={`px-2 py-1 rounded border font-mono-tabular ${controlSurface}`}
                />
              </label>
            ))}
            {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
              <label key={`e-${axis}`} className="flex flex-col gap-0.5">
                <span className={mutedText}>End Cam {axis}</span>
                <input
                  type="number"
                  step={0.2}
                  value={activeScene.camera.endPos[idx]}
                  onChange={(e) => {
                    const nextPos: [number, number, number] = [
                      ...activeScene.camera.endPos,
                    ];
                    nextPos[idx] = parseFloat(e.target.value) || 0;
                    updateScene({
                      camera: { ...activeScene.camera, endPos: nextPos },
                    });
                  }}
                  className={`px-2 py-1 rounded border font-mono-tabular ${controlSurface}`}
                />
              </label>
            ))}
          </div>
        )}
      </div>

      {/* 5. 3D Base -> AI Video Realism Overlay Pipeline */}
      <div className={`p-3 rounded-xl border flex flex-col gap-2.5 ${cardSurface}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold flex items-center gap-1.5">
            <Video className="w-3.5 h-3.5 text-[var(--color-status-healthy)]" />
            3D Base → Video Realism Overlay
          </span>
          <span className={`text-[10px] ${mutedText}`}>Wan 2.2 VACE / V2V</span>
        </div>

        <label className="flex flex-col gap-1">
          <span className={`text-[10px] ${mutedText}`}>
            Photorealism Overlay Style Prompt (sent with 3D Depth+Normal AOV video)
          </span>
          <textarea
            rows={2}
            value={activeScene.realismOverlayPrompt}
            onChange={(e) =>
              updateScene({ realismOverlayPrompt: e.target.value })
            }
            className={`px-2.5 py-1.5 rounded-lg border text-xs resize-none leading-snug ${controlSurface}`}
          />
        </label>

        <button
          type="button"
          disabled={recordingMovie}
          onClick={() => void onBakeSceneToRealismOverlay(activeScene.id)}
          className="w-full py-2 px-3 rounded-lg bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
        >
          <Cloud className="w-3.5 h-3.5" />
          <span>
            {recordingMovie
              ? `Baking 3D Base Pass (${recordingPct}%)...`
              : 'Bake Scene Base & Open Video Realism Tool'}
          </span>
        </button>

        <div className="grid grid-cols-2 gap-1.5 pt-0.5">
          <select
            aria-label="Base reel render pass"
            value={exportPassMode}
            onChange={(e) =>
              setExportPassMode(e.target.value as BlockingPassMode)
            }
            className={`px-2 py-1.5 rounded-lg border text-[11px] ${controlSurface}`}
          >
            <option value="pbr">3D Color Base (.webm)</option>
            <option value="aov_depth_normal">Depth+Normal VACE (.webm)</option>
            <option value="clay_blocking">Clay Structure (.webm)</option>
          </select>

          <button
            type="button"
            disabled={recordingMovie}
            onClick={() =>
              void onExportDirectedMovie({
                scope: 'full_film',
                passMode: exportPassMode,
              })
            }
            className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
              isDarkSky
                ? 'bg-white text-slate-950 hover:bg-slate-200 border-white'
                : 'bg-slate-900 text-white hover:bg-slate-800 border-slate-900'
            }`}
          >
            Render All {project.scenes.length} Cuts
          </button>
        </div>
      </div>
    </div>
  );
}
