import {
  WFC_MANIFEST_SCHEMA_VERSION,
  type InteriorMappingSpec,
  type WfcPlacedModule,
  type WfcRotationStep,
  type WfcSeedManifest,
  type WfcSocketSet,
  type WfcTileRule,
} from '../../shared/WfcSeedManifest';
import { createSeededRng, hashString } from '../math/prng';

export const DEFAULT_AIRBASE_RULES: readonly WfcTileRule[] = [
  {
    tileId: 'empty-field',
    category: 'empty',
    weight: 3.0,
    sockets: { posX: 'grass', negX: 'grass', posZ: 'grass', negZ: 'grass' },
    supportsInteriorMapping: false,
    maxInstances: null,
  },
  {
    tileId: 'road-straight',
    category: 'road',
    weight: 1.6,
    sockets: { posX: 'grass', negX: 'grass', posZ: 'road', negZ: 'road' },
    supportsInteriorMapping: false,
    maxInstances: null,
  },
  {
    tileId: 'runway-strip',
    category: 'runway',
    weight: 1.2,
    sockets: { posX: 'road', negX: 'grass', posZ: 'runway', negZ: 'runway' },
    supportsInteriorMapping: false,
    maxInstances: 6,
  },
  {
    tileId: 'hangar-bay',
    category: 'hangar',
    weight: 1.1,
    sockets: { posX: 'road', negX: 'grass', posZ: 'grass', negZ: 'grass' },
    supportsInteriorMapping: true,
    maxInstances: 4,
  },
  {
    tileId: 'control-tower',
    category: 'tower',
    weight: 0.7,
    sockets: { posX: 'road', negX: 'grass', posZ: 'grass', negZ: 'grass' },
    supportsInteriorMapping: true,
    maxInstances: 2,
  },
  {
    tileId: 'fuel-depot',
    category: 'fuel',
    weight: 0.9,
    sockets: { posX: 'grass', negX: 'road', posZ: 'grass', negZ: 'grass' },
    supportsInteriorMapping: false,
    maxInstances: 3,
  },
];

interface OrientedVariant {
  readonly rule: WfcTileRule;
  readonly rotationStep: WfcRotationStep;
  readonly sockets: WfcSocketSet;
}

/** Rotates sockets clockwise around +Y (looking down from +Y toward XZ ground plane). */
export function rotateSockets(
  sockets: WfcSocketSet,
  rotationStep: WfcRotationStep,
): WfcSocketSet {
  switch (rotationStep) {
    case 0:
      return sockets;
    case 1:
      return {
        posX: sockets.negZ,
        posZ: sockets.posX,
        negX: sockets.posZ,
        negZ: sockets.negX,
      };
    case 2:
      return {
        posX: sockets.negX,
        negX: sockets.posX,
        posZ: sockets.negZ,
        negZ: sockets.posZ,
      };
    case 3:
      return {
        posX: sockets.posZ,
        posZ: sockets.negX,
        negX: sockets.negZ,
        negZ: sockets.posX,
      };
  }
}

function buildVariants(rules: readonly WfcTileRule[]): OrientedVariant[] {
  const variants: OrientedVariant[] = [];
  for (const rule of rules) {
    const seen = new Set<string>();
    for (let r = 0; r < 4; r++) {
      const rot = r as WfcRotationStep;
      const s = rotateSockets(rule.sockets, rot);
      const key = `${rule.tileId}:${s.posX}|${s.negX}|${s.posZ}|${s.negZ}`;
      if (seen.has(key)) continue;
      seen.add(key);
      variants.push({ rule, rotationStep: rot, sockets: s });
    }
  }
  return variants;
}

function defaultInteriorSpec(rule: WfcTileRule, seed: number, idx: number): InteriorMappingSpec | null {
  if (!rule.supportsInteriorMapping) return null;
  if (rule.category === 'hangar') {
    return {
      roomDepthMeters: 36,
      roomWidthMeters: 28,
      roomHeightMeters: 14,
      atlasIndex: (seed + idx) & 3,
      emissiveWindowRatio: 0.35,
    };
  }
  return {
    roomDepthMeters: 12,
    roomWidthMeters: 12,
    roomHeightMeters: 4.5,
    atlasIndex: 2 + ((seed + idx) & 1),
    emissiveWindowRatio: 0.72,
  };
}

/** Validates socket compatibility across every adjacent cell pair in a solved manifest. */
export function validateWfcManifestSockets(manifest: WfcSeedManifest): boolean {
  if (!manifest.solved) return false;
  if (manifest.modules.length !== manifest.gridWidth * manifest.gridHeight * manifest.gridDepth) {
    return false;
  }
  const ruleMap = new Map<string, WfcTileRule>();
  for (const r of manifest.tileRules) ruleMap.set(r.tileId, r);

  const cellMap = new Map<string, { module: WfcPlacedModule; sockets: WfcSocketSet }>();
  for (const m of manifest.modules) {
    const rule = ruleMap.get(m.tileId);
    if (!rule) return false;
    cellMap.set(`${m.gridX},${m.gridY},${m.gridZ}`, {
      module: m,
      sockets: rotateSockets(rule.sockets, m.rotationStep),
    });
  }

  for (const entry of cellMap.values()) {
    const { gridX: x, gridY: y, gridZ: z } = entry.module;
    const right = cellMap.get(`${x + 1},${y},${z}`);
    if (right && entry.sockets.posX !== right.sockets.negX) return false;
    const forward = cellMap.get(`${x},${y},${z + 1}`);
    if (forward && entry.sockets.posZ !== forward.sockets.negZ) return false;
  }
  return true;
}

function hashManifestModules(modules: readonly WfcPlacedModule[], seed: number): string {
  const sig = modules
    .map((m) => `${m.gridX},${m.gridY},${m.gridZ}:${m.tileId}@${m.rotationStep}`)
    .join(';');
  return hashString(`${seed}|${sig}`);
}

/** Deterministic seeded Wave Function Collapse solver on +X / -X / +Z / -Z sockets. */
export function solveWfcAirbase(options: {
  readonly id: string;
  readonly seed: number;
  readonly revision: number;
  readonly baseName: string;
  readonly gridWidth: number;
  readonly gridDepth: number;
  readonly cellSizeMeters: number;
  readonly worldOriginMeters?: readonly [number, number, number] | undefined;
  readonly tileRules?: readonly WfcTileRule[] | undefined;
  readonly maxBacktracks?: number | undefined;
}): WfcSeedManifest {
  const width = Math.max(2, Math.min(24, Math.floor(options.gridWidth)));
  const depth = Math.max(2, Math.min(24, Math.floor(options.gridDepth)));
  const cellCount = width * depth;
  const origin = options.worldOriginMeters ?? [0, 0, 0];
  const rules = options.tileRules ?? DEFAULT_AIRBASE_RULES;
  const variants = buildVariants(rules);
  const maxAttempts = Math.max(1, Math.min(64, options.maxBacktracks ?? 12));

  const trySolveOnce = (attemptSeed: number): number[] | null => {
    const rng = createSeededRng(attemptSeed);
    const domains: number[][] = Array.from({ length: cellCount }, () =>
      variants.map((_, i) => i),
    );
    const counts = new Map<string, number>();

    const propagate = (queue: number[]): boolean => {
      while (queue.length > 0) {
        const idx = queue.pop();
        if (idx === undefined) continue;
        const cx = idx % width;
        const cz = Math.floor(idx / width);
        const curDom = domains[idx];
        if (!curDom || curDom.length === 0) return false;

        const neighbors: { nx: number; nz: number; dir: 'posX' | 'negX' | 'posZ' | 'negZ'; opp: 'posX' | 'negX' | 'posZ' | 'negZ' }[] = [
          { nx: cx + 1, nz: cz, dir: 'posX', opp: 'negX' },
          { nx: cx - 1, nz: cz, dir: 'negX', opp: 'posX' },
          { nx: cx, nz: cz + 1, dir: 'posZ', opp: 'negZ' },
          { nx: cx, nz: cz - 1, dir: 'negZ', opp: 'posZ' },
        ];

        for (const n of neighbors) {
          if (n.nx < 0 || n.nx >= width || n.nz < 0 || n.nz >= depth) continue;
          const nIdx = n.nz * width + n.nx;
          const nDom = domains[nIdx];
          if (!nDom) continue;

          const allowed = new Set<string>();
          for (const vi of curDom) {
            const v = variants[vi];
            if (v) allowed.add(v.sockets[n.dir]);
          }
          const filtered = nDom.filter((vi) => {
            const v = variants[vi];
            return v !== undefined && allowed.has(v.sockets[n.opp]);
          });
          if (filtered.length === 0) return false;
          if (filtered.length < nDom.length) {
            domains[nIdx] = filtered;
            queue.push(nIdx);
          }
        }
      }
      return true;
    };

    for (let step = 0; step < cellCount; step++) {
      let bestIdx = -1;
      let bestEntropy = Infinity;
      let tieCount = 0;
      for (let i = 0; i < cellCount; i++) {
        const d = domains[i];
        if (!d || d.length === 0) return null;
        if (d.length === 1) continue;
        if (d.length < bestEntropy) {
          bestEntropy = d.length;
          bestIdx = i;
          tieCount = 1;
        } else if (d.length === bestEntropy) {
          tieCount += 1;
          if (rng.next() < 1 / tieCount) {
            bestIdx = i;
          }
        }
      }
      if (bestIdx === -1) break;

      const dom = domains[bestIdx];
      if (!dom || dom.length === 0) return null;

      // Filter by maxInstances when alternative choices exist.
      const eligible = dom.filter((vi) => {
        const v = variants[vi];
        if (!v) return false;
        const limit = v.rule.maxInstances;
        if (limit === null) return true;
        return (counts.get(v.rule.tileId) ?? 0) < limit;
      });
      const pool = eligible.length > 0 ? eligible : dom;

      let totalWeight = 0;
      for (const vi of pool) {
        totalWeight += Math.max(0.01, variants[vi]?.rule.weight ?? 0.01);
      }
      let pick = rng.range(0, totalWeight);
      let chosen = pool[0] ?? 0;
      for (const vi of pool) {
        pick -= Math.max(0.01, variants[vi]?.rule.weight ?? 0.01);
        if (pick <= 0) {
          chosen = vi;
          break;
        }
      }

      const chosenVariant = variants[chosen];
      if (chosenVariant) {
        counts.set(
          chosenVariant.rule.tileId,
          (counts.get(chosenVariant.rule.tileId) ?? 0) + 1,
        );
      }
      domains[bestIdx] = [chosen];
      if (!propagate([bestIdx])) return null;
    }

    const result: number[] = [];
    for (let i = 0; i < cellCount; i++) {
      const d = domains[i];
      if (!d || d.length !== 1 || d[0] === undefined) return null;
      result.push(d[0]);
    }
    return result;
  };

  let solvedIndices: number[] | null = null;
  let attempts = 0;
  for (let a = 0; a < maxAttempts; a++) {
    attempts = a + 1;
    solvedIndices = trySolveOnce((options.seed + Math.imul(a, 2654435761)) >>> 0);
    if (solvedIndices !== null) break;
  }

  let solved = solvedIndices !== null;
  // Deterministic safe fallback if contradictory rule set exhausts maxBacktracks.
  const modules: WfcPlacedModule[] = [];
  if (solvedIndices !== null) {
    for (let z = 0; z < depth; z++) {
      for (let x = 0; x < width; x++) {
        const idx = z * width + x;
        const vi = solvedIndices[idx] ?? 0;
        const variant = variants[vi];
        if (!variant) {
          solved = false;
          continue;
        }
        modules.push({
          instanceId: `${options.id}:${x}_${z}`,
          tileId: variant.rule.tileId,
          category: variant.rule.category,
          gridX: x,
          gridY: 0,
          gridZ: z,
          rotationStep: variant.rotationStep,
          worldPositionMeters: [
            origin[0] + (x - width * 0.5 + 0.5) * options.cellSizeMeters,
            origin[1],
            origin[2] + (z - depth * 0.5 + 0.5) * options.cellSizeMeters,
          ],
          interior: defaultInteriorSpec(variant.rule, options.seed, idx),
        });
      }
    }
  } else {
    // Emit a guaranteed-valid empty preset if a compatible uniform tile exists.
    const uniformRule = rules.find(
      (r) =>
        r.sockets.posX === r.sockets.negX &&
        r.sockets.posZ === r.sockets.negZ &&
        r.sockets.posX === r.sockets.posZ,
    );
    if (uniformRule) {
      solved = true;
      for (let z = 0; z < depth; z++) {
        for (let x = 0; x < width; x++) {
          const idx = z * width + x;
          modules.push({
            instanceId: `${options.id}:fb_${x}_${z}`,
            tileId: uniformRule.tileId,
            category: uniformRule.category,
            gridX: x,
            gridY: 0,
            gridZ: z,
            rotationStep: 0,
            worldPositionMeters: [
              origin[0] + (x - width * 0.5 + 0.5) * options.cellSizeMeters,
              origin[1],
              origin[2] + (z - depth * 0.5 + 0.5) * options.cellSizeMeters,
            ],
            interior: defaultInteriorSpec(uniformRule, options.seed, idx),
          });
        }
      }
    }
  }

  return {
    schemaVersion: WFC_MANIFEST_SCHEMA_VERSION,
    id: options.id,
    seed: options.seed,
    revision: options.revision,
    baseName: options.baseName,
    gridWidth: width,
    gridHeight: 1,
    gridDepth: depth,
    cellSizeMeters: options.cellSizeMeters,
    worldOriginMeters: [origin[0], origin[1], origin[2]],
    maxBacktracks: maxAttempts,
    solverAttempts: attempts,
    solved,
    tileRules: rules,
    modules,
    manifestHash: hashManifestModules(modules, options.seed),
  };
}
