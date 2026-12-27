import type { StateSnapshot } from '../../shared/StateSnapshot';
import type { TerrainChunkMeta } from '../../shared/TerrainChunkMeta';
import type { WfcSeedManifest } from '../../shared/WfcSeedManifest';
import { quatNorm, quatToHudAttitudeRad, vec3Length } from '../math/quat';
import { SHARD_CELL_XZ_METERS } from '../net/shardServer';

export interface HudRenderMeta {
  readonly backend: 'webgpu' | 'canvas2d-fallback';
  readonly terrainMeta: TerrainChunkMeta;
  readonly wfcManifest: WfcSeedManifest;
  readonly fps: number;
  readonly quality: string;
  readonly bakeMode: string;
  readonly score: number;
  readonly hits: number;
  readonly lockedTargetId: string | null;
  readonly rttMs: number;
  readonly packetsRx: number;
  readonly handoffs: number;
  readonly muted: boolean;
}

/** Renders tactical fighter HUD overlay, shard radar minimap, and Canvas2D fallback sky. */
export function renderHudOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  snapshot: StateSnapshot,
  meta: HudRenderMeta,
): void {
  const entity = snapshot.entities[0];
  if (!entity) return;

  const { pitchRad, rollRad, headingRad } = quatToHudAttitudeRad(entity.orientationQuat);
  const cx = width * 0.5;
  const cy = height * 0.44;
  const speedMps = vec3Length(entity.velocityMps[0], entity.velocityMps[1], entity.velocityMps[2]);
  const qNorm = quatNorm(entity.orientationQuat);
  const pitchDeg = (pitchRad * 180) / Math.PI;
  const hdgDeg = ((headingRad * 180) / Math.PI + 360) % 360;

  ctx.clearRect(0, 0, width, height);

  if (meta.backend === 'canvas2d-fallback') {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-rollRad);
    const pitchShift = (pitchRad / (Math.PI * 0.35)) * height * 0.55;
    const skyGrad = ctx.createLinearGradient(0, -height + pitchShift, 0, pitchShift);
    skyGrad.addColorStop(0, '#091f44');
    skyGrad.addColorStop(0.55, '#2b6cb0');
    skyGrad.addColorStop(1, '#c6daf0');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(-width, -height * 2 + pitchShift, width * 2, height * 2);

    const gndGrad = ctx.createLinearGradient(0, pitchShift, 0, height + pitchShift);
    gndGrad.addColorStop(0, '#334857');
    gndGrad.addColorStop(1, '#0e171f');
    ctx.fillStyle = gndGrad;
    ctx.fillRect(-width, pitchShift, width * 2, height * 2);

    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-width, pitchShift);
    ctx.lineTo(width, pitchShift);
    ctx.stroke();
    ctx.restore();
  }

  // Subtle pitch ladder centered near aircraft horizon.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-rollRad);
  ctx.strokeStyle = 'rgba(110, 247, 165, 0.72)';
  ctx.fillStyle = 'rgba(110, 247, 165, 0.85)';
  ctx.lineWidth = 1.4;
  ctx.font = '11px ui-monospace, SFMono-Regular, Consolas, monospace';
  const pxPerDeg = height / 65;
  for (let deg = -30; deg <= 30; deg += 10) {
    if (deg === 0) continue;
    const y = (pitchDeg - deg) * pxPerDeg;
    if (Math.abs(y) > height * 0.28) continue;
    ctx.beginPath();
    ctx.moveTo(-56, y);
    ctx.lineTo(-20, y);
    ctx.moveTo(20, y);
    ctx.lineTo(56, y);
    ctx.stroke();
    ctx.fillText(`${deg}`, -82, y + 4);
  }
  ctx.restore();

  // Center boresight reticle.
  ctx.strokeStyle = meta.lockedTargetId ? '#ff9f43' : '#6ef7a5';
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  ctx.arc(cx, cy, 8, 0, Math.PI * 2);
  ctx.moveTo(cx - 20, cy);
  ctx.lineTo(cx - 8, cy);
  ctx.moveTo(cx + 8, cy);
  ctx.lineTo(cx + 20, cy);
  ctx.moveTo(cx, cy - 8);
  ctx.lineTo(cx, cy - 16);
  ctx.stroke();

  ctx.font = '11.5px ui-monospace, SFMono-Regular, Consolas, monospace';
  const drawPanel = (x: number, y: number, w: number, lines: readonly string[]) => {
    const pad = 10;
    const lineH = 16.5;
    const boxH = lines.length * lineH + pad * 2;
    ctx.fillStyle = 'rgba(6, 14, 24, 0.72)';
    ctx.strokeStyle = 'rgba(110, 247, 165, 0.42)';
    ctx.lineWidth = 1;
    ctx.fillRect(x, y, w, boxH);
    ctx.strokeRect(x, y, w, boxH);
    ctx.fillStyle = '#d7ffe5';
    lines.forEach((line, i) => ctx.fillText(line, x + pad, y + pad + 12 + i * lineH));
  };

  drawPanel(14, 14, 300, [
    `MODE     : ${snapshot.mode.toUpperCase()}${snapshot.shardId ? ` [${snapshot.shardId}]` : ''}`,
    `RENDER   : ${meta.backend.toUpperCase()} (${meta.fps.toFixed(0)} FPS)`,
    `SPEED    : ${speedMps.toFixed(1)} m/s  (M ${entity.vfx.mach.toFixed(2)})`,
    `ALT / HDG: ${entity.positionMeters[1].toFixed(0)}m  /  ${hdgDeg.toFixed(0).padStart(3, '0')}°  PCH ${pitchDeg.toFixed(1)}°`,
    `THROTTLE : ${(entity.throttle * 100).toFixed(0)}%${entity.vfx.afterburner ? ' [AB]' : ''}   QUAT |q|=${qNorm.toFixed(5)}`,
    `VORTEX   : ${(entity.vfx.wingtipVortexIntensity * 100).toFixed(0)}%  SHOCK:${(entity.vfx.shockDiamondIntensity * 100).toFixed(0)}%  VAPOR:${(entity.vfx.vaporConeIntensity * 100).toFixed(0)}%`,
    `SCORE    : ${meta.score}  (${meta.hits} hits)  LOCK: ${meta.lockedTargetId ?? '---'}`,
    `NET      : RTT ${meta.rttMs}ms  RX ${meta.packetsRx}  HO ${meta.handoffs}`,
  ]);

  drawPanel(width - 334, 14, 320, [
    `TICK/DT  : ${snapshot.tick} / ${(snapshot.fixedDtSec * 1000).toFixed(2)}ms  QUAL:${meta.quality.toUpperCase()}`,
    `BAKE/AUD : ${meta.bakeMode} / ${meta.muted ? 'MUTED' : 'ON'}  TOD:${snapshot.atmosphere.timeOfDayHours.toFixed(2)}h`,
    `TERRAIN  : ${meta.terrainMeta.heightfieldHash}  ${meta.terrainMeta.erosion.iterations} drops`,
    `WFC BASE : ${meta.wfcManifest.baseName} (${meta.wfcManifest.solved ? 'SOLVED' : 'FAIL'}) ${meta.wfcManifest.manifestHash}`,
    `FLIGHT   : W/S Pitch  A/D Roll  Q/E Yaw`,
    `COMBAT   : Shift/Ctrl Thr  F AB  J Fire`,
    `SYSTEM   : N Shard  T Sun  1/2/3 Q  M Mute`,
  ]);

  // Top-down tactical radar & spatial shard grid (bottom-right).
  const rSize = 148;
  const rx = width - rSize - 14;
  const ry = height - rSize - 14;
  const rcx = rx + rSize * 0.5;
  const rcy = ry + rSize * 0.5;
  const rangeMeters = 2200;
  const scale = (rSize * 0.48) / rangeMeters;

  ctx.save();
  ctx.beginPath();
  ctx.arc(rcx, rcy, rSize * 0.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(6, 16, 24, 0.78)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(110, 247, 165, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.clip();

  // Range ring.
  ctx.strokeStyle = 'rgba(110, 247, 165, 0.2)';
  ctx.beginPath();
  ctx.arc(rcx, rcy, rSize * 0.25, 0, Math.PI * 2);
  ctx.stroke();

  // Spatial shard boundary grid lines.
  const px = entity.positionMeters[0];
  const pz = entity.positionMeters[2];
  ctx.strokeStyle = 'rgba(92, 184, 255, 0.26)';
  const minCellX = Math.floor((px - rangeMeters) / SHARD_CELL_XZ_METERS);
  const maxCellX = Math.floor((px + rangeMeters) / SHARD_CELL_XZ_METERS);
  for (let cxCell = minCellX; cxCell <= maxCellX; cxCell++) {
    const sx = rcx + (cxCell * SHARD_CELL_XZ_METERS - px) * scale;
    ctx.beginPath();
    ctx.moveTo(sx, ry);
    ctx.lineTo(sx, ry + rSize);
    ctx.stroke();
  }
  const minCellZ = Math.floor((pz - rangeMeters) / SHARD_CELL_XZ_METERS);
  const maxCellZ = Math.floor((pz + rangeMeters) / SHARD_CELL_XZ_METERS);
  for (let czCell = minCellZ; czCell <= maxCellZ; czCell++) {
    const sy = rcy + (czCell * SHARD_CELL_XZ_METERS - pz) * scale;
    ctx.beginPath();
    ctx.moveTo(rx, sy);
    ctx.lineTo(rx + rSize, sy);
    ctx.stroke();
  }

  // APEX-ALPHA airbase marker.
  const bx = rcx + (meta.wfcManifest.worldOriginMeters[0] - px) * scale;
  const bz = rcy + (meta.wfcManifest.worldOriginMeters[2] - pz) * scale;
  ctx.strokeStyle = '#ffd166';
  ctx.strokeRect(bx - 5, bz - 5, 10, 10);

  // Remote jets / AI drones / missiles.
  for (let i = 1; i < snapshot.entities.length; i++) {
    const e = snapshot.entities[i];
    if (!e) continue;
    const ex = rcx + (e.positionMeters[0] - px) * scale;
    const ez = rcy + (e.positionMeters[2] - pz) * scale;
    if (e.kind === 'missile') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(ex - 1.5, ez - 1.5, 3, 3);
    } else if (e.id === meta.lockedTargetId) {
      ctx.strokeStyle = '#ff6b6b';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(ex, ez - 6); ctx.lineTo(ex + 6, ez); ctx.lineTo(ex, ez + 6); ctx.lineTo(ex - 6, ez);
      ctx.closePath();
      ctx.stroke();
    } else {
      ctx.fillStyle = e.kind === 'drone' ? '#ff6b6b' : '#5ce1e6';
      ctx.beginPath();
      ctx.arc(ex, ez, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Player heading chevron.
  ctx.translate(rcx, rcy);
  ctx.rotate(headingRad);
  ctx.fillStyle = '#6ef7a5';
  ctx.beginPath();
  ctx.moveTo(0, -6); ctx.lineTo(4, 5); ctx.lineTo(0, 2); ctx.lineTo(-4, 5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
