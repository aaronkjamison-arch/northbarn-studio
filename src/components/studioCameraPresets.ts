export type CameraPreset =
  | 'studio'
  | 'front'
  | 'side'
  | 'top'
  | 'left'
  | 'right'
  | 'back'
  | 'three_quarter'
  | 'closeup';

/**
 * Maps a 6-View 3D Rig angle label from JarvisSideSnapDock to a StudioViewport CameraPreset.
 */
export function mapRigAngleLabelToCameraPreset(angle: string): CameraPreset {
  switch (angle.trim().toLowerCase()) {
    case 'front':
      return 'front';
    case 'left side':
    case 'left':
      return 'left';
    case 'right side':
    case 'right':
      return 'right';
    case 'back':
      return 'back';
    case '3/4 hero':
    case 'three_quarter':
      return 'three_quarter';
    case 'close-up':
    case 'closeup':
      return 'closeup';
    case 'side':
      return 'side';
    case 'top':
      return 'top';
    default:
      return 'studio';
  }
}
