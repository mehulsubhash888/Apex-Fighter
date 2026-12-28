import type { QualityTier } from '../../shared/QualityTier';
import { LIVERY_PRESETS } from '../sim/worldEvents';
import {
  buildDagger47Mesh,
  buildFighterJetMesh,
  buildStrike10Mesh,
  type ProceduralMesh,
} from './sceneGeometry';

interface TriDrawItem {
  x0: number; y0: number;
  x1: number; y1: number;
  x2: number; y2: number;
  depth: number;
  r: number; g: number; b: number;
}

/**
 * Lightweight, zero-leak 3D rotating Hangar jet preview renderer.
 * Projects the exact procedural WebGPU aircraft meshes on a dedicated Canvas2D surface so
 * Hangar previews work identically across WebGPU, WebGL2, and Canvas2D fallback with ZERO
 * extra GPU device allocations, ZERO stalls, and full QualityTier scaling.
 */
export class HangarPreviewRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly meshes: readonly ProceduralMesh[];
  private readonly triPool: TriDrawItem[] = [];
  private rafId: number | null = null;
  private lastDrawMs = 0;
  private angleRad = 0.55;
  private aircraftIndex = 0;
  private liveryIndex = 0;
  private quality: QualityTier = 'standard';

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.meshes = [buildFighterJetMesh(), buildDagger47Mesh(), buildStrike10Mesh()];
  }

  public setSelection(aircraftIndex: number, liveryIndex: number, quality: QualityTier): void {
    this.aircraftIndex = Math.max(0, Math.min(this.meshes.length - 1, Math.floor(aircraftIndex)));
    this.liveryIndex = Math.max(0, Math.min(LIVERY_PRESETS.length - 1, Math.floor(liveryIndex)));
    this.quality = quality;
    if (this.rafId === null) this.renderFrame(performance.now());
  }

  public start(): void {
    if (this.rafId !== null) return;
    this.lastDrawMs = performance.now();
    const tick = (now: number) => {
      const minIntervalMs = this.quality === 'portal-fast' ? 50 : 16;
      const dtMs = now - this.lastDrawMs;
      if (dtMs >= minIntervalMs) {
        this.angleRad += Math.min(0.08, dtMs * 0.001) * 0.65;
        this.lastDrawMs = now;
        this.renderFrame(now);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public dispose(): void {
    this.stop();
    this.triPool.length = 0;
  }

  private renderFrame(_nowMs: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (w <= 0 || h <= 0) return;

    const mesh = this.meshes[this.aircraftIndex] ?? this.meshes[0]!;
    const livery = LIVERY_PRESETS[this.liveryIndex] ?? LIVERY_PRESETS[0]!;
    const cx = w * 0.5;
    const cy = h * 0.52;
    const camDist = 25;
    const focal = Math.min(w, h) * 1.18;

    // Background tailored to QualityTier.
    const bg = ctx.createRadialGradient(cx, cy * 0.9, 10, cx, cy, Math.max(w, h) * 0.7);
    if (this.quality === 'cinema') {
      bg.addColorStop(0, 'rgba(18, 62, 92, 0.96)');
      bg.addColorStop(1, 'rgba(4, 14, 28, 0.98)');
    } else if (this.quality === 'standard') {
      bg.addColorStop(0, 'rgba(12, 42, 66, 0.95)');
      bg.addColorStop(1, 'rgba(5, 16, 30, 0.98)');
    } else {
      bg.addColorStop(0, '#071b2d');
      bg.addColorStop(1, '#040e1a');
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const cosY = Math.cos(this.angleRad);
    const sinY = Math.sin(this.angleRad);
    const pitch = 0.28;
    const cosX = Math.cos(pitch);
    const sinX = Math.sin(pitch);

    const project = (vx: number, vy: number, vz: number) => {
      const rx = vx * cosY + vz * sinY;
      const rz0 = -vx * sinY + vz * cosY;
      const ry = vy * cosX - rz0 * sinX;
      const rz = vy * sinX + rz0 * cosX + camDist;
      const invZ = focal / Math.max(rz, 1);
      return { sx: cx + rx * invZ, sy: cy - ry * invZ, z: rz };
    };

    // Turntable deck ring on standard/cinema tiers.
    if (this.quality !== 'portal-fast') {
      ctx.save();
      ctx.strokeStyle = this.quality === 'cinema' ? 'rgba(125, 246, 255, 0.34)' : 'rgba(125, 246, 255, 0.18)';
      ctx.lineWidth = this.quality === 'cinema' ? 1.5 : 1.0;
      ctx.beginPath();
      for (let i = 0; i <= 36; i++) {
        const a = (i / 36) * Math.PI * 2;
        const p = project(Math.cos(a) * 10.2, -1.9, Math.sin(a) * 10.2);
        if (i === 0) ctx.moveTo(p.sx, p.sy);
        else ctx.lineTo(p.sx, p.sy);
      }
      ctx.stroke();
      if (this.quality === 'cinema') {
        ctx.strokeStyle = 'rgba(125, 246, 255, 0.11)';
        for (let k = -2; k <= 2; k++) {
          const a = project(k * 3.2, -1.9, -9.2);
          const b = project(k * 3.2, -1.9, 9.2);
          ctx.beginPath(); ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); ctx.stroke();
        }
      }
      ctx.restore();
    }

    const verts = mesh.vertices;
    const inds = mesh.indices;
    const stride = mesh.floatStride;
    const lx = 0.45; const ly = 0.78; const lz = 0.42;
    let count = 0;

    if (this.quality === 'portal-fast') {
      // Crisp ultra-fast blueprint wireframe mode.
      ctx.strokeStyle = '#7df6ff';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      for (let i = 0; i < inds.length; i += 6) {
        const i0 = (inds[i] ?? 0) * stride;
        const i1 = (inds[i + 1] ?? 0) * stride;
        const i2 = (inds[i + 2] ?? 0) * stride;
        const p0 = project(verts[i0] ?? 0, verts[i0 + 1] ?? 0, verts[i0 + 2] ?? 0);
        const p1 = project(verts[i1] ?? 0, verts[i1 + 1] ?? 0, verts[i1 + 2] ?? 0);
        const p2 = project(verts[i2] ?? 0, verts[i2 + 1] ?? 0, verts[i2 + 2] ?? 0);
        ctx.moveTo(p0.sx, p0.sy); ctx.lineTo(p1.sx, p1.sy); ctx.lineTo(p2.sx, p2.sy); ctx.closePath();
      }
      ctx.stroke();
      return;
    }

    for (let i = 0; i < inds.length; i += 3) {
      const i0 = (inds[i] ?? 0) * stride;
      const i1 = (inds[i + 1] ?? 0) * stride;
      const i2 = (inds[i + 2] ?? 0) * stride;

      const x0 = verts[i0] ?? 0; const y0 = verts[i0 + 1] ?? 0; const z0 = verts[i0 + 2] ?? 0;
      const x1 = verts[i1] ?? 0; const y1 = verts[i1 + 1] ?? 0; const z1 = verts[i1 + 2] ?? 0;
      const x2 = verts[i2] ?? 0; const y2 = verts[i2 + 1] ?? 0; const z2 = verts[i2 + 2] ?? 0;

      const p0 = project(x0, y0, z0);
      const p1 = project(x1, y1, z1);
      const p2 = project(x2, y2, z2);

      // Rotate vertex normal (averaged across face corners).
      const nxRaw = ((verts[i0 + 3] ?? 0) + (verts[i1 + 3] ?? 0) + (verts[i2 + 3] ?? 0)) / 3;
      const nyRaw = ((verts[i0 + 4] ?? 0) + (verts[i1 + 4] ?? 0) + (verts[i2 + 4] ?? 0)) / 3;
      const nzRaw = ((verts[i0 + 5] ?? 0) + (verts[i1 + 5] ?? 0) + (verts[i2 + 5] ?? 0)) / 3;
      const rnx = nxRaw * cosY + nzRaw * sinY;
      const rnz0 = -nxRaw * sinY + nzRaw * cosY;
      const rny = nyRaw * cosX - rnz0 * sinX;
      const rnz = nyRaw * sinX + rnz0 * cosX;
      const nLen = Math.max(Math.hypot(rnx, rny, rnz), 1e-4);
      const nx = rnx / nLen; const ny = rny / nLen; const nz = rnz / nLen;
      const ndotl = Math.max(0.14, Math.abs(nx * lx + ny * ly + nz * lz));
      const spec = this.quality === 'cinema'
        ? Math.pow(Math.max(0, (nx * lx + ny * ly + nz * (lz - 0.8)) / 1.4), 14) * 0.65
        : 0;

      const matId = verts[i0 + 8] ?? 0;
      let br = livery.rgb[0] * 1.38;
      let bgc = livery.rgb[1] * 1.38;
      let bb = livery.rgb[2] * 1.38;
      if (matId > 0.5 && matId < 1.5) {
        br = 0.08; bgc = 0.12; bb = 0.18; // Dark smoked reflective canopy glass
      } else if (matId >= 1.5 && matId < 2.5) {
        br = 0.22; bgc = 0.24; bb = 0.30; // Heat-treated titanium nozzles & rails
      } else if (matId >= 2.5 && matId < 3.5) {
        br = 0.95; bgc = 0.18; bb = 0.16; // Port strobe
      } else if (matId >= 3.5 && matId < 4.5) {
        br = 0.18; bgc = 0.95; bb = 0.34; // Starboard strobe
      } else if (matId >= 4.5 && matId < 5.5) {
        br = 0.13; bgc = 0.15; bb = 0.18; // Matte charcoal radome & RAM cuffs
      } else if (matId >= 5.5) {
        br = 0.03; bgc = 0.035; bb = 0.045; // Dark cockpit tub / exhaust throat
      }
      const isGlass = matId > 0.5 && matId < 1.5;
      const specMul = isGlass ? 0.85 : matId >= 4.5 ? 0.0 : 0.28;
      const litR = Math.min(255, Math.round((br * (0.30 + 0.90 * ndotl) + spec * specMul) * 255));
      const litG = Math.min(255, Math.round((bgc * (0.30 + 0.90 * ndotl) + spec * specMul) * 255));
      const litB = Math.min(255, Math.round((bb * (0.35 + 0.90 * ndotl) + spec * specMul) * 255));

      let item = this.triPool[count];
      if (!item) {
        item = { x0: 0, y0: 0, x1: 0, y1: 0, x2: 0, y2: 0, depth: 0, r: 0, g: 0, b: 0 };
        this.triPool.push(item);
      }
      item.x0 = p0.sx; item.y0 = p0.sy;
      item.x1 = p1.sx; item.y1 = p1.sy;
      item.x2 = p2.sx; item.y2 = p2.sy;
      item.depth = (p0.z + p1.z + p2.z) / 3;
      item.r = litR; item.g = litG; item.b = litB;
      count += 1;
    }

    const activeTris = this.triPool.slice(0, count);
    activeTris.sort((a, b) => b.depth - a.depth);
    for (let i = 0; i < count; i++) {
      const t = activeTris[i]!;
      ctx.fillStyle = `rgb(${t.r},${t.g},${t.b})`;
      ctx.beginPath();
      ctx.moveTo(t.x0, t.y0);
      ctx.lineTo(t.x1, t.y1);
      ctx.lineTo(t.x2, t.y2);
      ctx.closePath();
      ctx.fill();
    }

    // Subtle tier badge inside preview corner.
    ctx.fillStyle = 'rgba(125, 246, 255, 0.72)';
    ctx.font = 'bold 10px ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`PREVIEW · ${this.quality.toUpperCase()}`, w - 10, h - 8);
  }
}
