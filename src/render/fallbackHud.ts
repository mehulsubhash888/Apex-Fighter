import type { StateSnapshot, Vec3Tuple } from '../../shared/StateSnapshot';
import type { TerrainChunkMeta } from '../../shared/TerrainChunkMeta';
import type { WfcSeedManifest } from '../../shared/WfcSeedManifest';
import { quatNorm, quatToHudAttitudeRad, vec3Length } from '../math/quat';
import { SHARD_CELL_XZ_METERS } from '../net/shardServer';
import type { GroundTarget, SkyGate } from '../sim/worldEvents';
import type { ProjectedPoint } from './renderer';

export interface HudRenderMeta {
  readonly backend: 'webgpu' | 'canvas2d-fallback';
  readonly terrainMeta: TerrainChunkMeta;
  readonly wfcManifest: WfcSeedManifest;
  readonly fps: number;
  readonly quality: string;
  readonly bakeMode: string;
  readonly score: number;
  readonly hits: number;
  readonly combo: number;
  readonly wave: number;
  readonly ammoMissiles: number;
  readonly ammoFlares: number;
  readonly lockedTargetId: string | null;
  readonly lockStrength: number;
  readonly hitMarker: boolean;
  readonly pullUp: boolean;
  readonly incomingMissile: boolean;
  readonly rttMs: number;
  readonly packetsRx: number;
  readonly handoffs: number;
  readonly muted: boolean;
  readonly showDebug: boolean;
  readonly isPlaying: boolean;
  readonly gates: readonly SkyGate[];
  readonly groundTargets: readonly GroundTarget[];
  readonly projectWorld: (pos: Vec3Tuple) => ProjectedPoint;
}

/** Sleek Ace-Combat style diegetic HUD (debug telemetry tucked behind F3). */
export function renderHudOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  snapshot: StateSnapshot,
  meta: HudRenderMeta,
): void {
  const entity = snapshot.entities[0];
  if (!entity) return;

  ctx.clearRect(0, 0, width, height);

  const { pitchRad, rollRad, headingRad } = quatToHudAttitudeRad(entity.orientationQuat);
  const cx = width * 0.5;
  const cy = height * 0.45;
  const speedMps = vec3Length(entity.velocityMps[0], entity.velocityMps[1], entity.velocityMps[2]);
  const pitchDeg = (pitchRad * 180) / Math.PI;
  const hdgDeg = ((headingRad * 180) / Math.PI + 360) % 360;

  if (meta.backend === 'canvas2d-fallback') {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-rollRad);
    const pitchShift = (pitchRad / (Math.PI * 0.35)) * height * 0.55;
    const skyGrad = ctx.createLinearGradient(0, -height + pitchShift, 0, pitchShift);
    skyGrad.addColorStop(0, '#0b2248'); skyGrad.addColorStop(1, '#a9cbee');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(-width, -height * 2 + pitchShift, width * 2, height * 2);
    const gndGrad = ctx.createLinearGradient(0, pitchShift, 0, height + pitchShift);
    gndGrad.addColorStop(0, '#3a553f'); gndGrad.addColorStop(1, '#121c16');
    ctx.fillStyle = gndGrad;
    ctx.fillRect(-width, pitchShift, width * 2, height * 2);
    ctx.restore();
  }

  // Keep title flyover cinematic and unobstructed.
  if (!meta.isPlaying) return;

  const hudCyan = '#5ef2c8';
  const hudAmber = '#ffb74d';
  const hudRed = '#ff5252';

  // 3D Projected Target Boxes & Gate Diamonds!
  ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Consolas, monospace';
  const drawBox = (pt: ProjectedPoint, color: string, label: string, locked = false) => {
    if (!pt.visible) return;
    const s = locked ? 18 : 13;
    ctx.strokeStyle = color;
    ctx.lineWidth = locked ? 2 : 1.3;
    ctx.strokeRect(pt.x - s, pt.y - s, s * 2, s * 2);
    if (locked) {
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y - s - 7); ctx.lineTo(pt.x + 5, pt.y - s - 2);
      ctx.lineTo(pt.x, pt.y - s + 3); ctx.lineTo(pt.x - 5, pt.y - s - 2);
      ctx.closePath(); ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.fillText(label, pt.x - s, pt.y + s + 11);
  };

  for (let i = 1; i < snapshot.entities.length; i++) {
    const e = snapshot.entities[i];
    if (!e || e.kind === 'missile') continue;
    const d = vec3Length(
      e.positionMeters[0] - entity.positionMeters[0],
      e.positionMeters[1] - entity.positionMeters[1],
      e.positionMeters[2] - entity.positionMeters[2],
    );
    const locked = e.id === meta.lockedTargetId;
    drawBox(
      meta.projectWorld(e.positionMeters),
      locked ? hudRed : '#ff8a65',
      `${e.kind === 'drone' ? 'TGT' : 'JET'} ${(d / 1000).toFixed(1)}km`,
      locked,
    );
  }
  for (const gt of meta.groundTargets) {
    if (!gt.alive) continue;
    const d = vec3Length(gt.position[0] - entity.positionMeters[0], gt.position[1] - entity.positionMeters[1], gt.position[2] - entity.positionMeters[2]);
    const locked = gt.id === meta.lockedTargetId;
    drawBox(meta.projectWorld(gt.position), locked ? hudRed : hudAmber, `${gt.kind.toUpperCase()} ${Math.round(d)}m`, locked);
  }
  const nextGate = meta.gates.find((g) => !g.cleared);
  if (nextGate) {
    const pt = meta.projectWorld(nextGate.position);
    if (pt.visible) {
      const d = vec3Length(nextGate.position[0] - entity.positionMeters[0], nextGate.position[1] - entity.positionMeters[1], nextGate.position[2] - entity.positionMeters[2]);
      ctx.strokeStyle = '#38d9ff'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(pt.x, pt.y - 11); ctx.lineTo(pt.x + 11, pt.y); ctx.lineTo(pt.x, pt.y + 11); ctx.lineTo(pt.x - 11, pt.y); ctx.closePath(); ctx.stroke();
      ctx.fillStyle = '#38d9ff'; ctx.fillText(`GATE ${Math.round(d)}m`, pt.x - 24, pt.y + 23);
    }
  }

  // Minimal floating pitch ladder.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-rollRad);
  ctx.strokeStyle = 'rgba(94, 242, 200, 0.6)';
  ctx.fillStyle = 'rgba(94, 242, 200, 0.78)';
  ctx.lineWidth = 1.25;
  ctx.font = '10px ui-monospace, SFMono-Regular, Consolas, monospace';
  const pxPerDeg = height / 68;
  for (let deg = -30; deg <= 30; deg += 10) {
    if (deg === 0) continue;
    const y = (pitchDeg - deg) * pxPerDeg;
    if (Math.abs(y) > height * 0.25) continue;
    ctx.beginPath();
    ctx.moveTo(-54, y); ctx.lineTo(-18, y);
    ctx.moveTo(18, y); ctx.lineTo(54, y);
    ctx.stroke();
    ctx.fillText(`${deg}`, -76, y + 3);
  }
  ctx.restore();

  // Center boresight reticle + optional hitmarker X.
  ctx.strokeStyle = meta.lockedTargetId ? hudAmber : hudCyan;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(cx, cy, 7, 0, Math.PI * 2);
  ctx.moveTo(cx - 19, cy); ctx.lineTo(cx - 7, cy);
  ctx.moveTo(cx + 7, cy); ctx.lineTo(cx + 19, cy);
  ctx.moveTo(cx, cy - 7); ctx.lineTo(cx, cy - 14);
  ctx.stroke();
  if (meta.hitMarker) {
    ctx.strokeStyle = hudRed; ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(cx - 14, cy - 14); ctx.lineTo(cx - 5, cy - 5);
    ctx.moveTo(cx + 14, cy - 14); ctx.lineTo(cx + 5, cy - 5);
    ctx.moveTo(cx - 14, cy + 14); ctx.lineTo(cx - 5, cy + 5);
    ctx.moveTo(cx + 14, cy + 14); ctx.lineTo(cx + 5, cy + 5);
    ctx.stroke();
  }

  // Top Compass Tape.
  ctx.save();
  ctx.fillStyle = 'rgba(6, 16, 26, 0.42)';
  ctx.fillRect(cx - 150, 14, 300, 26);
  ctx.strokeStyle = 'rgba(94, 242, 200, 0.4)';
  ctx.strokeRect(cx - 150, 14, 300, 26);
  ctx.fillStyle = hudCyan;
  ctx.font = 'bold 12px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(`HDG ${hdgDeg.toFixed(0).padStart(3, '0')}°  |  WAVE ${meta.wave}  |  SCORE ${meta.score}${meta.combo > 1 ? ` x${meta.combo}` : ''}`, cx, 31);
  ctx.restore();

  // Left Speed & Mach readout + Right Altitude readout.
  ctx.font = 'bold 13px ui-monospace, SFMono-Regular, Consolas, monospace';
  const kts = speedMps * 1.94384;
  ctx.fillStyle = 'rgba(6, 16, 26, 0.46)';
  ctx.fillRect(18, cy - 30, 108, 60);
  ctx.strokeStyle = 'rgba(94, 242, 200, 0.5)';
  ctx.strokeRect(18, cy - 30, 108, 60);
  ctx.fillStyle = hudCyan;
  ctx.fillText(`${Math.round(kts)} KTS`, 28, cy - 6);
  ctx.fillStyle = entity.vfx.mach >= 0.95 ? hudAmber : '#d6fff2';
  ctx.fillText(`M ${entity.vfx.mach.toFixed(2)}${entity.vfx.afterburner ? ' AB' : ''}`, 28, cy + 16);

  ctx.fillStyle = 'rgba(6, 16, 26, 0.46)';
  ctx.fillRect(width - 122, cy - 30, 104, 60);
  ctx.strokeRect(width - 122, cy - 30, 104, 60);
  ctx.fillStyle = hudCyan;
  ctx.fillText(`${Math.round(entity.positionMeters[1])} m`, width - 110, cy - 6);
  ctx.fillStyle = '#d6fff2';
  ctx.fillText(`THR ${Math.round(entity.throttle * 100)}%`, width - 110, cy + 16);

  // Critical cockpit warnings!
  if (meta.incomingMissile || meta.pullUp) {
    ctx.save();
    ctx.font = 'bold 20px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = hudRed;
    if (Math.floor(snapshot.simTimeSec * 6) % 2 === 0) {
      ctx.fillText(meta.incomingMissile ? '⚠ MISSILE INCOMING — PRESS X FLARES' : '⚠ PULL UP', cx, cy + 90);
    }
    ctx.restore();
  }

  // Bottom-left compact weapon / hull status bar.
  const bx = 18; const by = height - 68;
  ctx.fillStyle = 'rgba(6, 16, 26, 0.56)';
  ctx.fillRect(bx, by, 240, 50);
  ctx.strokeStyle = 'rgba(94, 242, 200, 0.4)';
  ctx.strokeRect(bx, by, 240, 50);
  ctx.font = 'bold 11px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.fillStyle = '#d8fff4';
  ctx.fillText(`HULL ${Math.round(entity.health)}%   MSL ${meta.ammoMissiles}   FLR ${meta.ammoFlares}`, bx + 10, by + 18);
  ctx.fillStyle = '#1b2d3b';
  ctx.fillRect(bx + 10, by + 26, 220, 8);
  ctx.fillStyle = entity.health > 40 ? hudCyan : hudRed;
  ctx.fillRect(bx + 10, by + 26, Math.max(0, 220 * (entity.health / 100)), 8);
  ctx.fillStyle = 'rgba(216,255,244,0.75)';
  ctx.font = '10px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.fillText(`C Cam  N Shard  T Sun  M Mute  F3 Info`, bx + 10, by + 44);

  // Optional Developer Telemetry Panel (toggled via F3).
  if (meta.showDebug) {
    const qNorm = quatNorm(entity.orientationQuat);
    ctx.fillStyle = 'rgba(6, 14, 24, 0.78)';
    ctx.strokeStyle = 'rgba(94, 242, 200, 0.45)';
    ctx.fillRect(18, 16, 300, 126);
    ctx.strokeRect(18, 16, 300, 126);
    ctx.fillStyle = '#d7ffe5';
    ctx.font = '11px ui-monospace, SFMono-Regular, Consolas, monospace';
    [
      `MODE : ${snapshot.mode.toUpperCase()}${snapshot.shardId ? ` [${snapshot.shardId}]` : ''}`,
      `GPU  : ${meta.backend.toUpperCase()} (${meta.fps.toFixed(0)} FPS) Q:${meta.quality}`,
      `QUAT : |q|=${qNorm.toFixed(6)}  BAKE:${meta.bakeMode}`,
      `VFX  : VRT ${(entity.vfx.wingtipVortexIntensity * 100).toFixed(0)}%  SHK ${(entity.vfx.shockDiamondIntensity * 100).toFixed(0)}%  VPR ${(entity.vfx.vaporConeIntensity * 100).toFixed(0)}%`,
      `TERR : ${meta.terrainMeta.heightfieldHash}  ${meta.terrainMeta.erosion.iterations} drops`,
      `WFC  : ${meta.wfcManifest.baseName} ${meta.wfcManifest.manifestHash}  TOD:${snapshot.atmosphere.timeOfDayHours.toFixed(2)}h`,
      `NET  : RTT ${meta.rttMs}ms  RX ${meta.packetsRx}  HO ${meta.handoffs}`,
    ].forEach((l, i) => ctx.fillText(l, 26, 34 + i * 16));
  }

  // Bottom-right HEADING-UP rotating tactical radar (player arrow stays FIXED pointing straight UP!).
  const rSize = 142;
  const rx = width - rSize - 16;
  const ry = height - rSize - 16;
  const rcx = rx + rSize * 0.5;
  const rcy = ry + rSize * 0.5;
  const rangeMeters = 2200;
  const scale = (rSize * 0.48) / rangeMeters;

  ctx.save();
  ctx.beginPath(); ctx.arc(rcx, rcy, rSize * 0.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(6, 16, 26, 0.72)'; ctx.fill();
  ctx.strokeStyle = 'rgba(94, 242, 200, 0.55)'; ctx.lineWidth = 1.25; ctx.stroke();
  ctx.clip();

  ctx.strokeStyle = 'rgba(94, 242, 200, 0.18)';
  ctx.beginPath(); ctx.arc(rcx, rcy, rSize * 0.25, 0, Math.PI * 2); ctx.stroke();

  const px = entity.positionMeters[0]; const pz = entity.positionMeters[2];
  // Rotate entire world map around radar center by -headingRad so forward is ALWAYS straight UP.
  ctx.save();
  ctx.translate(rcx, rcy);
  ctx.rotate(-headingRad);

  ctx.strokeStyle = 'rgba(92, 184, 255, 0.24)';
  const gridSpan = Math.ceil(rangeMeters * 1.45 / SHARD_CELL_XZ_METERS) * SHARD_CELL_XZ_METERS;
  for (let c = Math.floor((px - gridSpan) / SHARD_CELL_XZ_METERS); c <= Math.floor((px + gridSpan) / SHARD_CELL_XZ_METERS); c++) {
    const sx = (c * SHARD_CELL_XZ_METERS - px) * scale;
    ctx.beginPath(); ctx.moveTo(sx, -rSize); ctx.lineTo(sx, rSize); ctx.stroke();
  }
  for (let c = Math.floor((pz - gridSpan) / SHARD_CELL_XZ_METERS); c <= Math.floor((pz + gridSpan) / SHARD_CELL_XZ_METERS); c++) {
    const sy = (c * SHARD_CELL_XZ_METERS - pz) * scale;
    ctx.beginPath(); ctx.moveTo(-rSize, sy); ctx.lineTo(rSize, sy); ctx.stroke();
  }

  // Rotating North marker ("N") on map edge so orientation is unmistakable.
  ctx.fillStyle = '#ffdf80';
  ctx.font = 'bold 9px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('N', 0, -rSize * 0.41);

  // Airbase square.
  const bxBase = (meta.wfcManifest.worldOriginMeters[0] - px) * scale;
  const bzBase = (meta.wfcManifest.worldOriginMeters[2] - pz) * scale;
  ctx.strokeStyle = '#ffd166'; ctx.strokeRect(bxBase - 5, bzBase - 5, 10, 10);

  // Next sky gate diamond.
  if (nextGate) {
    const gx = (nextGate.position[0] - px) * scale;
    const gz = (nextGate.position[2] - pz) * scale;
    ctx.fillStyle = '#38d9ff';
    ctx.fillRect(gx - 3, gz - 3, 6, 6);
  }
  // Ground targets.
  for (const gt of meta.groundTargets) {
    if (!gt.alive) continue;
    ctx.fillStyle = '#ffb74d';
    ctx.fillRect((gt.position[0] - px) * scale - 2.5, (gt.position[2] - pz) * scale - 2.5, 5, 5);
  }
  // Remote jets / AI drones / missiles.
  for (let i = 1; i < snapshot.entities.length; i++) {
    const e = snapshot.entities[i];
    if (!e) continue;
    const ex = (e.positionMeters[0] - px) * scale;
    const ez = (e.positionMeters[2] - pz) * scale;
    if (e.kind === 'missile') {
      ctx.fillStyle = '#ffffff'; ctx.fillRect(ex - 1.5, ez - 1.5, 3, 3);
    } else if (e.id === meta.lockedTargetId) {
      ctx.strokeStyle = hudRed; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(ex, ez - 5); ctx.lineTo(ex + 5, ez); ctx.lineTo(ex, ez + 5); ctx.lineTo(ex - 5, ez); ctx.closePath(); ctx.stroke();
    } else {
      ctx.fillStyle = e.kind === 'drone' ? '#ff6b6b' : '#5ce1e6';
      ctx.beginPath(); ctx.arc(ex, ez, 3, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();

  // Fixed player arrow ALWAYS pointing straight UP (-Y)!
  ctx.translate(rcx, rcy);
  ctx.fillStyle = hudCyan;
  ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(4, 5); ctx.lineTo(0, 2); ctx.lineTo(-4, 5); ctx.closePath(); ctx.fill();
  ctx.restore();
}
