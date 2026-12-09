import type { StudioWorkspace } from '../components/TopBar';

export interface WorkspaceCompilationGateInput {
  workspace: StudioWorkspace | (string & {});
  assetExportOpen: boolean;
  worldExportOpen: boolean;
}

export interface WorkspaceCompilationFlags {
  needsAssetCompilation: boolean;
  needsWorldCompilation: boolean;
}

/**
 * Determines which heavy 3D compilation pipelines need to run for the current
 * workspace and export-dialog state so default `'hub'` and `'engine'` views
 * skip unnecessary 3D mesh, physics, terrain, and film computations.
 */
export function getWorkspaceCompilationFlags({
  workspace,
  assetExportOpen,
  worldExportOpen,
}: WorkspaceCompilationGateInput): WorkspaceCompilationFlags {
  return {
    needsAssetCompilation: workspace === 'asset' || assetExportOpen,
    needsWorldCompilation: workspace === 'world' || worldExportOpen,
  };
}
