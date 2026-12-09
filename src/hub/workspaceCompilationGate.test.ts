import test from 'node:test';
import assert from 'node:assert/strict';
import { getWorkspaceCompilationFlags } from './workspaceCompilationGate';
import { resolveEcsExportPlayabilityAudit } from '../components/EngineExportModal';
import { ECS_GAME_CARTRIDGES } from '../ecs-engine/ecsWire';

test('disables both 3D compilation flags for hub and engine workspaces when export modals are closed', () => {
  assert.deepEqual(
    getWorkspaceCompilationFlags({
      workspace: 'hub',
      assetExportOpen: false,
      worldExportOpen: false,
    }),
    {
      needsAssetCompilation: false,
      needsWorldCompilation: false,
    }
  );

  assert.deepEqual(
    getWorkspaceCompilationFlags({
      workspace: 'engine',
      assetExportOpen: false,
      worldExportOpen: false,
    }),
    {
      needsAssetCompilation: false,
      needsWorldCompilation: false,
    }
  );
});

test('enables only asset compilation in asset workspace when export modals are closed', () => {
  assert.deepEqual(
    getWorkspaceCompilationFlags({
      workspace: 'asset',
      assetExportOpen: false,
      worldExportOpen: false,
    }),
    {
      needsAssetCompilation: true,
      needsWorldCompilation: false,
    }
  );
});

test('enables only world compilation in world workspace when export modals are closed', () => {
  assert.deepEqual(
    getWorkspaceCompilationFlags({
      workspace: 'world',
      assetExportOpen: false,
      worldExportOpen: false,
    }),
    {
      needsAssetCompilation: false,
      needsWorldCompilation: true,
    }
  );
});

test('enables matching compilation flag when asset or world export modal is open', () => {
  assert.deepEqual(
    getWorkspaceCompilationFlags({
      workspace: 'hub',
      assetExportOpen: true,
      worldExportOpen: false,
    }),
    {
      needsAssetCompilation: true,
      needsWorldCompilation: false,
    }
  );

  assert.deepEqual(
    getWorkspaceCompilationFlags({
      workspace: 'hub',
      assetExportOpen: false,
      worldExportOpen: true,
    }),
    {
      needsAssetCompilation: false,
      needsWorldCompilation: true,
    }
  );

  assert.deepEqual(
    getWorkspaceCompilationFlags({
      workspace: 'engine',
      assetExportOpen: true,
      worldExportOpen: true,
    }),
    {
      needsAssetCompilation: true,
      needsWorldCompilation: true,
    }
  );

  assert.deepEqual(
    getWorkspaceCompilationFlags({
      workspace: 'asset',
      assetExportOpen: false,
      worldExportOpen: true,
    }),
    {
      needsAssetCompilation: true,
      needsWorldCompilation: true,
    }
  );

  assert.deepEqual(
    getWorkspaceCompilationFlags({
      workspace: 'world',
      assetExportOpen: true,
      worldExportOpen: false,
    }),
    {
      needsAssetCompilation: true,
      needsWorldCompilation: true,
    }
  );
});

test('keeps compilation disabled for unknown or non-3D workspace modes unless export modal is open', () => {
  for (const workspace of ['film', 'game', 'app', '', 'unknown']) {
    assert.deepEqual(
      getWorkspaceCompilationFlags({
        workspace,
        assetExportOpen: false,
        worldExportOpen: false,
      }),
      {
        needsAssetCompilation: false,
        needsWorldCompilation: false,
      }
    );
  }
});

test('resolveEcsExportPlayabilityAudit computes playability audit lazily when ecsAudit is null in hbhl mode', () => {
  const starterGenome = ECS_GAME_CARTRIDGES[0]!;
  const computed = resolveEcsExportPlayabilityAudit(starterGenome, null);
  assert.ok(computed !== null && typeof computed === 'object');
  assert.equal(computed.status, 'PASS');
  assert.ok(Array.isArray(computed.notes));

  // Returns existing cached audit instance without recomputing when already present
  const reused = resolveEcsExportPlayabilityAudit(starterGenome, computed);
  assert.equal(reused, computed);
});
