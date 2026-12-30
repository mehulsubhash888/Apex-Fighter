import type { HydraulicErosionParams, TerrainChunkMeta } from '../../shared/TerrainChunkMeta';
import type { WfcSeedManifest } from '../../shared/WfcSeedManifest';
import type { WorldBiome } from '../sim/worldEvents';
import { generateErodedTerrainChunk } from '../terrain/erosion';
import { solveWfcAirbase } from '../wfc/solver';
import type {
  AirbasePlateauSpec,
  BakeWorkerRequest,
  BakeWorkerResponse,
  TerrainBakeResponse,
  WfcBakeResponse,
} from './bakeWorker';

export interface TerrainBakeResult {
  readonly size: number;
  readonly heights: Float32Array;
  readonly meta: TerrainChunkMeta;
}

/**
 * Offloads deterministic Hydraulic Erosion and Wave Function Collapse solving to a
 * module Web Worker, falling back cleanly to synchronous execution if Workers are unavailable.
 */
export class WorldBakeClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, (resp: BakeWorkerResponse) => void>();

  constructor() {
    if (typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(new URL('./bakeWorker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker.onmessage = (ev: MessageEvent<BakeWorkerResponse>) => {
          const resolver = this.pending.get(ev.data.requestId);
          if (!resolver) return;
          this.pending.delete(ev.data.requestId);
          resolver(ev.data);
        };
        this.worker.onerror = () => {
          this.worker?.terminate();
          this.worker = null;
        };
      } catch {
        this.worker = null;
      }
    }
  }

  public get usingWorker(): boolean {
    return this.worker !== null;
  }

  public bakeTerrain(options: {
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
  }): Promise<TerrainBakeResult> {
    if (!this.worker) {
      const sync = generateErodedTerrainChunk(options);
      return Promise.resolve({ size: sync.size, heights: sync.heights, meta: sync.meta });
    }
    const requestId = this.nextId++;
    const req: BakeWorkerRequest = {
      kind: 'bake-terrain',
      requestId,
      id: options.id,
      seed: options.seed,
      revision: options.revision,
      size: options.size,
      chunkX: options.chunkX,
      chunkZ: options.chunkZ,
      worldExtentMeters: options.worldExtentMeters,
      biome: options.biome,
      erosion: options.erosion,
      airbasePlateau: options.airbasePlateau,
      departurePlateau: options.departurePlateau,
    };
    return new Promise((resolve) => {
      this.pending.set(requestId, (resp) => {
        const t = resp as TerrainBakeResponse;
        resolve({ size: t.size, heights: t.heights, meta: t.meta });
      });
      this.worker?.postMessage(req);
    });
  }

  public bakeWfc(options: {
    readonly id: string;
    readonly seed: number;
    readonly revision: number;
    readonly baseName: string;
    readonly gridWidth: number;
    readonly gridDepth: number;
    readonly cellSizeMeters: number;
    readonly worldOriginMeters: readonly [number, number, number];
  }): Promise<WfcSeedManifest> {
    if (!this.worker) {
      return Promise.resolve(solveWfcAirbase(options));
    }
    const requestId = this.nextId++;
    const req: BakeWorkerRequest = {
      kind: 'bake-wfc',
      requestId,
      id: options.id,
      seed: options.seed,
      revision: options.revision,
      baseName: options.baseName,
      gridWidth: options.gridWidth,
      gridDepth: options.gridDepth,
      cellSizeMeters: options.cellSizeMeters,
      worldOriginMeters: options.worldOriginMeters,
    };
    return new Promise((resolve) => {
      this.pending.set(requestId, (resp) => {
        resolve((resp as WfcBakeResponse).manifest);
      });
      this.worker?.postMessage(req);
    });
  }

  public dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
  }
}
