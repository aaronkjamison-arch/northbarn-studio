import React, { useId, useRef } from 'react';
import { StatusRegion } from './StatusRegion';

const SAFE_CAPTION_TRACK_URL_RE =
  /^\/api\/film\/[a-zA-Z0-9_-]{2,80}\/master\/(master-captions|master-16x9|master-9x16)\.vtt(?:\?v=[a-zA-Z0-9._:%-]+)?$/;

export function isSafeCaptionTrackUrl(url: unknown): url is string {
  return typeof url === 'string' && SAFE_CAPTION_TRACK_URL_RE.test(url);
}

export interface StarterCaptionSceneTiming {
  beatNumber: number;
  title: string;
  startSec: number;
  endSec: number;
}

function formatWebVttTimestamp(totalSec: number): string {
  const safeSec = Number.isFinite(totalSec) ? Math.max(0, totalSec) : 0;
  const totalMs = Math.round(safeSec * 1000);
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const seconds = Math.floor((totalMs % 60_000) / 1000);
  const millis = totalMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

/**
 * Generates an editable starter WebVTT template from real `filmScenes` beat
 * timestamps for manual caption authoring. Never written to disk automatically.
 */
export function buildStarterWebVttTemplate(
  scenes: ReadonlyArray<StarterCaptionSceneTiming>
): string {
  const lines: string[] = [
    'WEBVTT',
    '',
    'NOTE Replace each placeholder line below with verified dialogue, lyrics, and non-speech audio cues before uploading.',
    '',
  ];

  const sorted = [...scenes].sort((a, b) => a.startSec - b.startSec);
  for (const scene of sorted) {
    const start = Math.max(0, Number(scene.startSec) || 0);
    const end = Math.max(start + 0.5, Number(scene.endSec) || start + 5);
    const safeTitle = scene.title.replace(/[\r\n]+/g, ' ').trim() || `Beat ${scene.beatNumber}`;
    lines.push(
      `${formatWebVttTimestamp(start)} --> ${formatWebVttTimestamp(end)}`
    );
    lines.push(
      `[Beat ${scene.beatNumber}: ${safeTitle} — replace with verified dialogue & audio cues]`
    );
    lines.push('');
  }

  return lines.join('\n');
}

export interface MasterVideoPlayerProps {
  src: string;
  label: string;
  aspect: '16:9' | '9:16';
  captionUrl?: string | null;
  captionFileName?: string | null;
  captionUploading?: boolean;
  captionError?: string | null;
  onUploadCaptions?: (file: File) => void | Promise<void>;
  onDownloadStarterTemplate?: () => void;
  videoClassName?: string;
  videoFrameClassName?: string;
  containerClassName?: string;
  compact?: boolean;
}

/**
 * Accessible stitched master MP4 player implementing WCAG 2.2 SC 1.2.2
 * (Technique G87):
 * - Attaches `<track kind="captions" ... />` ONLY when a verified local `.vtt`
 *   sidecar exists on disk.
 * - Surfaces an honest `No captions uploaded` notice, `.vtt` upload control,
 *   and WCAG F8 accuracy verification reminder when captions are absent.
 */
export const MasterVideoPlayer: React.FC<MasterVideoPlayerProps> = ({
  src,
  label,
  aspect,
  captionUrl,
  captionFileName,
  captionUploading = false,
  captionError = null,
  onUploadCaptions,
  onDownloadStarterTemplate,
  videoClassName = 'w-full aspect-video rounded-lg bg-black border border-[var(--border-hairline)]',
  videoFrameClassName,
  containerClassName = 'space-y-2',
  compact = false,
}) => {
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const verifiedCaptionUrl = isSafeCaptionTrackUrl(captionUrl)
    ? captionUrl
    : null;

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file && onUploadCaptions) {
      void onUploadCaptions(file);
    }
  };

  const videoElement = (
    <video
      controls
      src={src}
      aria-label={label}
      className={videoClassName}
    >
      {verifiedCaptionUrl && (
        <track
          kind="captions"
          src={verifiedCaptionUrl}
          srcLang="en"
          label="English captions"
          default
        />
      )}
    </video>
  );

  return (
    <div className={containerClassName}>
      {videoFrameClassName ? (
        <div className={videoFrameClassName}>{videoElement}</div>
      ) : (
        videoElement
      )}

      <div className="rounded-lg bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            {verifiedCaptionUrl ? (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[var(--color-status-ok-bg)] border border-[var(--color-status-healthy)]/60 text-[11px] font-bold text-[var(--color-status-ok-ink)]">
                CC Ready · {captionFileName ?? 'English captions (.vtt)'}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-[11px] font-bold text-[var(--color-ink-primary)]">
                No captions uploaded
              </span>
            )}
            <p className="text-[11px] text-[var(--color-text-muted)]">
              {verifiedCaptionUrl
                ? 'Verify dialogue and music cues match the stitched master after re-stitching.'
                : 'Upload a verified WebVTT (.vtt) file with accurate dialogue and music cues.'}
            </p>
          </div>

          {onUploadCaptions && (
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                ref={fileInputRef}
                id={fileInputId}
                type="file"
                accept=".vtt,text/vtt"
                aria-label={`Upload WebVTT captions (.vtt) for ${aspect} master`}
                onChange={handleFileChange}
                className="sr-only"
              />
              <button
                type="button"
                disabled={captionUploading}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[var(--color-surface-canvas)] border border-[var(--color-accent-sky)]/70 hover:border-[var(--color-accent-sky)] text-[11px] font-bold text-[var(--color-accent-sky-ink)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                {captionUploading
                  ? 'Uploading .vtt…'
                  : verifiedCaptionUrl
                    ? 'Replace .vtt'
                    : 'Upload .vtt Captions'}
              </button>
              {onDownloadStarterTemplate && !compact && (
                <button
                  type="button"
                  onClick={onDownloadStarterTemplate}
                  className="min-h-[44px] min-w-[44px] px-2.5 rounded-lg bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)] text-[11px] font-semibold text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  Starter .vtt Template
                </button>
              )}
            </div>
          )}
        </div>

        <StatusRegion variant="alert" collapseWhenEmpty>
          {captionError && (
            <div className="rounded bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] px-2.5 py-1.5 text-[11px] text-[var(--color-status-danger-ink)]">
              {captionError}
            </div>
          )}
        </StatusRegion>
      </div>
    </div>
  );
};
