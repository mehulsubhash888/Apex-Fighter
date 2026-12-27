import type { SimulationMode, StateSnapshot } from '../../shared/StateSnapshot';
import type { PilotInput } from '../sim/flight';
import { decodeStateSnapshot } from './snapshotCodec';

export interface TransportStats {
  readonly connected: boolean;
  readonly rttMs: number;
  readonly packetsSent: number;
  readonly packetsReceived: number;
  readonly shardId: string | null;
}

/** Transport-agnostic network seam shared by solo-offline and multiplayer-shard modes. */
export interface NetTransport {
  readonly mode: SimulationMode;
  sendInput(input: PilotInput): void;
  pollSnapshot(): StateSnapshot | null;
  getStats(): TransportStats;
  dispose(): void;
}

/** Zero-dependency local transport for offline play (no sockets, no network calls). */
export class SoloOfflineTransport implements NetTransport {
  public readonly mode: SimulationMode = 'solo-offline';

  public sendInput(_input: PilotInput): void {
    // Offline play steps the shared fixed-dt simulation core directly.
  }

  public pollSnapshot(): StateSnapshot | null {
    return null;
  }

  public getStats(): TransportStats {
    return {
      connected: true,
      rttMs: 0,
      packetsSent: 0,
      packetsReceived: 0,
      shardId: null,
    };
  }

  public dispose(): void {
    // Nothing allocated.
  }
}

/** Optional WebSocket client adapter for connecting to a live authoritative shard endpoint. */
export class WebSocketShardTransport implements NetTransport {
  public readonly mode: SimulationMode = 'multiplayer-shard';
  private socket: WebSocket | null = null;
  private latestSnapshot: StateSnapshot | null = null;
  private packetsSent = 0;
  private packetsReceived = 0;
  private readonly terrainRevision: number;
  private readonly wfcRevision: number;

  constructor(url: string, terrainRevision: number, wfcRevision: number) {
    this.terrainRevision = terrainRevision;
    this.wfcRevision = wfcRevision;
    if (typeof WebSocket === 'undefined') return;
    try {
      const ws = new WebSocket(url);
      ws.binaryType = 'arraybuffer';
      ws.onmessage = (ev: MessageEvent) => {
        if (!(ev.data instanceof ArrayBuffer)) return;
        const decoded = decodeStateSnapshot(new Uint8Array(ev.data), {
          expectedTerrainRevision: this.terrainRevision,
          expectedWfcRevision: this.wfcRevision,
        });
        if (decoded) {
          this.latestSnapshot = decoded;
          this.packetsReceived += 1;
        }
      };
      ws.onerror = () => {
        this.socket = null;
      };
      ws.onclose = () => {
        this.socket = null;
      };
      this.socket = ws;
    } catch {
      this.socket = null;
    }
  }

  public sendInput(input: PilotInput): void {
    if (!this.socket || this.socket.readyState !== 1) return;
    this.socket.send(JSON.stringify(input));
    this.packetsSent += 1;
  }

  public pollSnapshot(): StateSnapshot | null {
    const snap = this.latestSnapshot;
    this.latestSnapshot = null;
    return snap;
  }

  public getStats(): TransportStats {
    return {
      connected: this.socket !== null && this.socket.readyState === 1,
      rttMs: 0,
      packetsSent: this.packetsSent,
      packetsReceived: this.packetsReceived,
      shardId: this.latestSnapshot?.shardId ?? null,
    };
  }

  public dispose(): void {
    this.socket?.close();
    this.socket = null;
  }
}
