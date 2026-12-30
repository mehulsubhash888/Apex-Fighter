import type { HydraulicErosionParams, TerrainChunkMeta } from '../../shared/TerrainChunkMeta';
import type { WfcSeedManifest, WfcTileRule } from '../../shared/WfcSeedManifest';
import type { WorldBiome } from '../sim/worldEvents';
import { generateErodedTerrainChunk } from '../terrain/erosion';
import { solveWfcAirbase } from '../wfc/solver';

export interface AirbasePlateauSpec {
  readonly centerX: number;
  readonly centerZ: number;
  readonly halfWidthMeters: number;
  readonly halfDepthMeters: number;
  readonly blendMarginMeters: number;
  readonly heightMeters: number;
}

export interface TerrainBakeRequest {
  readonly kind: 'bake-terrain';
  readonly requestId: number;
  readonly id: string;
  readonly seed: number;
  readonly revision: number;
  readonly size: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly worldExtentMeters: number;
  readonly biome?: WorldBiome | undefined;
  readonly erosion?: HydraulicErosionParams | undefined;
  readonly airbasePlateau?: AirbasePlateauSpec | undefined;
  readonly departurePlateau?: AirbasePlateauSpec | undefined;
}

export interface WfcBakeRequest {
  readonly kind: 'bake-wfc';
  readonly requestId: number;
  readonly id: string;
  readonly seed: number;
  readonly revision: number;
  readonly baseName: string;
  readonly gridWidth: number;
  readonly gridDepth: number;
  readonly cellSizeMeters: number;
  readonly worldOriginMeters: readonly [number, number, number];
  readonly tileRules?: readonly WfcTileRule[] | undefined;
  readonly maxBacktracks?: number | undefined;
}

export type BakeWorkerRequest = TerrainBakeRequest | WfcBakeRequest;

export interface TerrainBakeResponse {
  readonly kind: 'terrain-baked';
  readonly requestId: number;
  readonly size: number;
  readonly heights: Float32Array;
  readonly meta: TerrainChunkMeta;
}

export interface WfcBakeResponse {
  readonly kind: 'wfc-baked';
  readonly requestId: number;
  readonly manifest: WfcSeedManifest;
}

export type BakeWorkerResponse = TerrainBakeResponse | WfcBakeResponse;

interface WorkerScopeLike {
  onmessage: ((ev: MessageEvent<BakeWorkerRequest>) => void) | null;
  postMessage(message: BakeWorkerResponse, transfer?: Transferable[]): void;
}

const workerScope = self as unknown as WorkerScopeLike;

workerScope.onmessage = (ev: MessageEvent<BakeWorkerRequest>) => {
  const req = ev.data;
  if (req.kind === 'bake-terrain') {
    const result = generateErodedTerrainChunk({
      id: req.id,
      seed: req.seed,
      revision: req.revision,
      size: req.size,
      chunkX: req.chunkX,
      chunkZ: req.chunkZ,
      worldExtentMeters: req.worldExtentMeters,
      biome: req.biome,
      erosion: req.erosion,
      airbasePlateau: req.airbasePlateau,
      departurePlateau: req.departurePlateau,
    });
    const response: TerrainBakeResponse = {
      kind: 'terrain-baked',
      requestId: req.requestId,
      size: result.size,
      heights: result.heights,
      meta: result.meta,
    };
    workerScope.postMessage(response, [result.heights.buffer]);
    return;
  }

  const manifest = solveWfcAirbase({
    id: req.id,
    seed: req.seed,
    revision: req.revision,
    baseName: req.baseName,
    gridWidth: req.gridWidth,
    gridDepth: req.gridDepth,
    cellSizeMeters: req.cellSizeMeters,
    worldOriginMeters: req.worldOriginMeters,
    tileRules: req.tileRules,
    maxBacktracks: req.maxBacktracks,
  });
  const response: WfcBakeResponse = {
    kind: 'wfc-baked',
    requestId: req.requestId,
    manifest,
  };
  workerScope.postMessage(response);
};
