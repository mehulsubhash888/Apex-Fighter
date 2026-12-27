import type { StateSnapshot } from '../../shared/StateSnapshot';
import type { TerrainChunkMeta } from '../../shared/TerrainChunkMeta';
import type { WfcSeedManifest } from '../../shared/WfcSeedManifest';
import { quatNorm, quatToHudAttitudeRad, vec3Length } from '../math/quat';

export interface HudRenderMeta {
  readonly backend: 'webgpu' | 'canvas2d-fallback';
  readonly terrainMeta: TerrainChunkMeta;
  readonly wfcManifest: WfcSeedManifest;
  readonly fps: number;
  readonly quality: string;
  readonly bakeMode: string;
}

/** Renders a crisp fighter HUD overlay (and full Rayleigh-inspired fallback sky when WebGPU is absent). */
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
  const cy = height * 0.5;
  const speedMps = vec3Length(
    entity.velocityMps[0],
    entity.velocityMps[1],
    entity.velocityMps[2],
  );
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

  // Primary pitch ladder & flight-path marker.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-rollRad);
  ctx.strokeStyle = '#6ef7a5';
  ctx.fillStyle = '#6ef7a5';
  ctx.lineWidth = 1.5;
  ctx.font = '12px ui-monospace, SFMono-Regular, Consolas, monospace';
  const pxPerDeg = height / 65;
  for (let deg = -30; deg <= 30; deg += 10) {
    if (deg === 0) continue;
    const y = (pitchDeg - deg) * pxPerDeg;
    if (Math.abs(y) > height * 0.36) continue;
    ctx.beginPath();
    ctx.moveTo(-64, y);
    ctx.lineTo(-22, y);
    ctx.moveTo(22, y);
    ctx.lineTo(64, y);
    ctx.stroke();
    ctx.fillText(`${deg}`, -90, y + 4);
  }
  ctx.restore();

  // Center boresight reticle.
  ctx.strokeStyle = '#6ef7a5';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(cx, cy, 8, 0, Math.PI * 2);
  ctx.moveTo(cx - 20, cy);
  ctx.lineTo(cx - 8, cy);
  ctx.moveTo(cx + 8, cy);
  ctx.lineTo(cx + 20, cy);
  ctx.moveTo(cx, cy - 8);
  ctx.lineTo(cx, cy - 16);
  ctx.stroke();

  // Telemetry panel (left) & Contract/System status (right).
  ctx.font = '12px ui-monospace, SFMono-Regular, Consolas, monospace';
  const drawPanel = (x: number, y: number, lines: readonly string[]) => {
    const pad = 10;
    const lineH = 18;
    const boxW = 292;
    const boxH = lines.length * lineH + pad * 2;
    ctx.fillStyle = 'rgba(7, 15, 24, 0.72)';
    ctx.strokeStyle = 'rgba(110, 247, 165, 0.45)';
    ctx.lineWidth = 1;
    ctx.fillRect(x, y, boxW, boxH);
    ctx.strokeRect(x, y, boxW, boxH);
    ctx.fillStyle = '#d7ffe5';
    lines.forEach((line, i) => ctx.fillText(line, x + pad, y + pad + 13 + i * lineH));
  };

  drawPanel(16, 16, [
    `MODE     : ${snapshot.mode.toUpperCase()}`,
    `RENDER   : ${meta.backend.toUpperCase()}  (${meta.fps.toFixed(0)} FPS)`,
    `SPEED    : ${speedMps.toFixed(1)} m/s  (M ${entity.vfx.mach.toFixed(2)})`,
    `ALTITUDE : ${entity.positionMeters[1].toFixed(1)} m`,
    `HDG/PCH  : ${hdgDeg.toFixed(0).padStart(3, '0')}° / ${pitchDeg.toFixed(1)}°`,
    `THROTTLE : ${(entity.throttle * 100).toFixed(0)}%${entity.vfx.afterburner ? ' [AB]' : ''}`,
    `QUAT |q| : ${qNorm.toFixed(6)}`,
    `VORTEX   : ${(entity.vfx.wingtipVortexIntensity * 100).toFixed(0)}%`,
    `SHOCK DM : ${(entity.vfx.shockDiamondIntensity * 100).toFixed(0)}%`,
    `VAPOR CN : ${(entity.vfx.vaporConeIntensity * 100).toFixed(0)}%`,
  ]);

  drawPanel(width - 308, 16, [
    `TICK / DT: ${snapshot.tick} / ${(snapshot.fixedDtSec * 1000).toFixed(2)}ms`,
    `QUAL/BAKE: ${meta.quality.toUpperCase()} / ${meta.bakeMode}`,
    `SUN TOD  : ${snapshot.atmosphere.timeOfDayHours.toFixed(2)}h  (T fast-fwd)`,
    `TERRAIN  : hash=${meta.terrainMeta.heightfieldHash}`,
    `EROSION  : ${meta.terrainMeta.erosion.iterations} drops`,
    `HEIGHT   : ${meta.terrainMeta.heightMinMeters.toFixed(0)}..${meta.terrainMeta.heightMaxMeters.toFixed(0)}m`,
    `WFC BASE : ${meta.wfcManifest.baseName} (${meta.wfcManifest.solved ? 'SOLVED' : 'FAIL'})`,
    `WFC HASH : ${meta.wfcManifest.manifestHash} (${meta.wfcManifest.modules.length} cells)`,
    `CONTROLS : W/S Pitch A/D Roll Q/E Yaw`,
    `           Shift/Ctrl Thr F AB 1/2/3 Q`,
  ]);
}
