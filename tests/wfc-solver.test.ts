import { describe, expect, it } from 'vitest';
import type { WfcTileRule } from '../shared/WfcSeedManifest';
import { solveWfcAirbase, validateWfcManifestSockets } from '../src/wfc/solver';

describe('Wave Function Collapse airbase solver', () => {
  it('solves deterministically with zero socket mismatches and interior-mapped buildings', () => {
    const a = solveWfcAirbase({
      id: 'base-a',
      seed: 2026,
      revision: 1,
      baseName: 'ALPHA',
      gridWidth: 6,
      gridDepth: 6,
      cellSizeMeters: 48,
    });
    const b = solveWfcAirbase({
      id: 'base-a',
      seed: 2026,
      revision: 1,
      baseName: 'ALPHA',
      gridWidth: 6,
      gridDepth: 6,
      cellSizeMeters: 48,
    });

    expect(a.solved).toBe(true);
    expect(a.modules.length).toBe(36);
    expect(a.manifestHash).toBe(b.manifestHash);
    expect(validateWfcManifestSockets(a)).toBe(true);
  });

  it('falls back deterministically without infinite loops on contradictory rule sets', () => {
    const impossibleWithUniform: readonly WfcTileRule[] = [
      {
        tileId: 'safe-pad',
        category: 'empty',
        weight: 1,
        sockets: { posX: 'g', negX: 'g', posZ: 'g', negZ: 'g' },
        supportsInteriorMapping: false,
        maxInstances: 1,
      },
      {
        tileId: 'mismatch-x',
        category: 'hangar',
        weight: 1,
        sockets: { posX: 'a', negX: 'b', posZ: 'c', negZ: 'd' },
        supportsInteriorMapping: true,
        maxInstances: null,
      },
    ];
    const manifest = solveWfcAirbase({
      id: 'fallback-test',
      seed: 99,
      revision: 1,
      baseName: 'FALLBACK',
      gridWidth: 4,
      gridDepth: 4,
      cellSizeMeters: 32,
      tileRules: impossibleWithUniform,
      maxBacktracks: 4,
    });
    expect(manifest.solved).toBe(true);
    expect(manifest.modules.length).toBe(16);
    expect(validateWfcManifestSockets(manifest)).toBe(true);
  });
});
