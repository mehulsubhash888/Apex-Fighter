import type { TutorialStepId } from '../../shared/MetaContracts';

export interface TutorialControlRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface TutorialOverlayInput {
  readonly stepId: TutorialStepId;
  readonly controls: Readonly<Record<string, TutorialControlRect>>;
  readonly inputMode?: 'keyboard' | 'touch' | undefined;
}

export interface TutorialTargetHint {
  readonly x: number;
  readonly y: number;
  readonly locked: boolean;
}

export interface TutorialHudGeometry {
  readonly width: number;
  readonly height: number;
  readonly dprScale: number;
  readonly cx: number;
  readonly cy: number;
  readonly pipY: number;
  readonly fpmX: number;
  readonly fpmY: number;
  readonly speedPillX: number;
  readonly speedPillY: number;
  readonly altPillX: number;
  readonly altPillY: number;
  readonly radarLeft: number;
  readonly radarCy: number;
  readonly arcR: number;
  readonly targetHint: TutorialTargetHint | null;
}

interface PlacedBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export const TUTORIAL_CALLOUT_COLOR = '#52ff7a';
const CALLOUT_HALO = 'rgba(2, 12, 8, 0.88)';
const CALLOUT_LINE_HALO = 'rgba(2, 12, 8, 0.74)';

function boxesOverlap(a: PlacedBox, b: PlacedBox, pad = 4): boolean {
  return !(a.x1 + pad < b.x0 || b.x1 + pad < a.x0 || a.y1 + pad < b.y0 || b.y1 + pad < a.y0);
}

export function clampTutorialFontPx(dprScale: number): number {
  return Math.max(11, Math.round(12.5 * dprScale));
}

function drawCallout(
  ctx: CanvasRenderingContext2D,
  placed: PlacedBox[],
  anchorX: number,
  anchorY: number,
  elbowXIn: number,
  elbowYIn: number,
  text: string,
  align: 'left' | 'right',
  fontPx: number,
  geom: TutorialHudGeometry,
  skipOnCollision = false,
): boolean {
  ctx.font = `700 ${fontPx}px ui-monospace, SFMono-Regular, Consolas, monospace`;
  const textW = ctx.measureText(text).width;
  const marginX = 12;
  const marginTop = 18;
  const marginBottom = 44; // Keeps bottom-left slim tutorial chip unobstructed.

  let elbowX = Math.max(marginX, Math.min(geom.width - marginX, elbowXIn));
  let elbowY = Math.max(marginTop + fontPx, Math.min(geom.height - marginBottom, elbowYIn));

  // Shift horizontally if text would clip past screen edges.
  let lineStartX = align === 'left' ? elbowX : elbowX - textW;
  let lineEndX = align === 'left' ? elbowX + textW : elbowX;
  if (lineStartX < marginX) {
    const shift = marginX - lineStartX;
    lineStartX += shift;
    lineEndX += shift;
    elbowX = align === 'left' ? lineStartX : lineEndX;
  } else if (lineEndX > geom.width - marginX) {
    const shift = lineEndX - (geom.width - marginX);
    lineStartX -= shift;
    lineEndX -= shift;
    elbowX = align === 'left' ? lineStartX : lineEndX;
  }

  let box: PlacedBox = {
    x0: lineStartX - 3,
    y0: elbowY - fontPx - 5,
    x1: lineEndX + 3,
    y1: elbowY + 3,
  };

  // Avoid covering other labels; dynamic target hints can skip cleanly when crowded.
  if (placed.some((p) => boxesOverlap(p, box))) {
    if (skipOnCollision) return false;
    const altUp = elbowY - (fontPx + 14);
    const altDown = elbowY + (fontPx + 14);
    if (altUp >= marginTop + fontPx) {
      elbowY = altUp;
      box = { x0: box.x0, y0: elbowY - fontPx - 5, x1: box.x1, y1: elbowY + 3 };
    } else if (altDown <= geom.height - marginBottom) {
      elbowY = altDown;
      box = { x0: box.x0, y0: elbowY - fontPx - 5, x1: box.x1, y1: elbowY + 3 };
    }
  }
  if (skipOnCollision && placed.some((p) => boxesOverlap(p, box))) return false;
  placed.push(box);

  const clampedAx = Math.max(4, Math.min(geom.width - 4, anchorX));
  const clampedAy = Math.max(4, Math.min(geom.height - 4, anchorY));
  const kneeX = align === 'left' ? lineStartX : lineEndX;
  const tailX = align === 'left' ? lineEndX : lineStartX;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Thin dark contrast halo behind leader line + underline so green pops on bright clouds/canyon.
  ctx.beginPath();
  ctx.moveTo(clampedAx, clampedAy);
  ctx.lineTo(kneeX, elbowY);
  ctx.lineTo(tailX, elbowY);
  ctx.strokeStyle = CALLOUT_LINE_HALO;
  ctx.lineWidth = 3.4;
  ctx.stroke();

  ctx.strokeStyle = TUTORIAL_CALLOUT_COLOR;
  ctx.lineWidth = 1.45;
  ctx.stroke();

  // Small crisp anchor dot + subtle outer ring.
  const dotR = Math.max(3.0, 3.3 * geom.dprScale);
  ctx.beginPath();
  ctx.arc(clampedAx, clampedAy, dotR + 1.8, 0, Math.PI * 2);
  ctx.fillStyle = CALLOUT_HALO;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(clampedAx, clampedAy, dotR, 0, Math.PI * 2);
  ctx.fillStyle = TUTORIAL_CALLOUT_COLOR;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(clampedAx, clampedAy, dotR + 3.0, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(82, 255, 122, 0.52)';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Floating high-contrast bright green label text (no large blocking card).
  ctx.textAlign = align;
  ctx.textBaseline = 'bottom';
  ctx.strokeStyle = CALLOUT_HALO;
  ctx.lineWidth = 3.6;
  ctx.strokeText(text, kneeX, elbowY - 3);
  ctx.fillStyle = TUTORIAL_CALLOUT_COLOR;
  ctx.fillText(text, kneeX, elbowY - 3);
  ctx.restore();
  return true;
}

function rectCenterY(r: TutorialControlRect): number {
  return (r.top + r.bottom) * 0.5;
}

function rectCenterX(r: TutorialControlRect): number {
  return (r.left + r.right) * 0.5;
}

/**
 * Draws lightweight, diegetic green leader-line callouts directly over the live HUD,
 * showing only callouts relevant to the current onboarding step.
 */
export function drawTutorialCallouts(
  ctx: CanvasRenderingContext2D,
  overlay: TutorialOverlayInput,
  geom: TutorialHudGeometry,
): void {
  const fontPx = clampTutorialFontPx(geom.dprScale);
  const placed: PlacedBox[] = [];
  const c = overlay.controls;
  const compact = geom.height < 540;
  const pad = Math.round(14 * Math.max(0.85, geom.dprScale));

  const isTouch = overlay.inputMode === 'touch';

  // Protect the center player aircraft silhouette from dynamic target labels.
  placed.push({
    x0: geom.cx - 88 * geom.dprScale,
    y0: geom.cy - 22 * geom.dprScale,
    x1: geom.cx + 88 * geom.dprScale,
    y1: geom.cy + 115 * geom.dprScale,
  });

  switch (overlay.stepId) {
    case 'throttle': {
      const boost = c['btn-boost'];
      const brake = c['btn-brake'];
      const boostLbl = isTouch ? 'HOLD · SPEED UP' : 'SPEED UP [SHIFT/+]';
      const brakeLbl = isTouch ? 'HOLD · SLOW DOWN' : 'SLOW DOWN [CTRL/−]';
      const rowMode = Boolean(boost && brake && Math.abs(rectCenterY(boost) - rectCenterY(brake)) < 18);
      if (boost && brake && rowMode) {
        drawCallout(
          ctx, placed,
          rectCenterX(boost), boost.top + 3,
          boost.left - 34, boost.top - 50,
          boostLbl, 'right', fontPx, geom,
        );
        drawCallout(
          ctx, placed,
          rectCenterX(brake), brake.top + 3,
          brake.left - 18, brake.top - 22,
          brakeLbl, 'right', fontPx, geom,
        );
      } else {
        if (boost) {
          drawCallout(
            ctx, placed,
            boost.left + 2, rectCenterY(boost),
            boost.left - 28 * geom.dprScale, rectCenterY(boost) - 18 * geom.dprScale,
            boostLbl, 'right', fontPx, geom,
          );
        }
        if (brake) {
          drawCallout(
            ctx, placed,
            brake.left + 2, rectCenterY(brake),
            brake.left - 28 * geom.dprScale, rectCenterY(brake) + 12 * geom.dprScale,
            brakeLbl, 'right', fontPx, geom,
          );
        }
      }
      drawCallout(
        ctx, placed,
        geom.speedPillX, geom.speedPillY - pad * 0.7,
        geom.speedPillX - (compact ? 10 : 28), geom.speedPillY - (compact ? 42 : 56),
        'AIRSPEED', 'left', fontPx, geom,
      );
      break;
    }

    case 'steer': {
      const stick = c['touch-stick'];
      if (isTouch && stick) {
        drawCallout(
          ctx, placed,
          rectCenterX(stick) + (stick.right - stick.left) * 0.25, stick.top + 10,
          stick.right + (compact ? 12 : 24), stick.top - (compact ? 22 : 34),
          'DRAG · STEER JET', 'left', fontPx, geom,
        );
      } else {
        drawCallout(
          ctx, placed,
          geom.cx - 32 * geom.dprScale, geom.cy - 22 * geom.dprScale,
          geom.cx - (compact ? 105 : 155), geom.cy - (compact ? 82 : 120),
          'CLIMB W/↑ · DIVE S/↓', 'right', fontPx, geom,
        );
        drawCallout(
          ctx, placed,
          geom.cx + geom.arcR * 0.44, geom.cy + 36 * geom.dprScale,
          geom.cx + geom.arcR * 0.52, geom.cy + (compact ? 92 : 138),
          'TURN A/D · ←/→', 'left', fontPx, geom,
        );
      }
      drawCallout(
        ctx, placed,
        geom.altPillX, geom.altPillY - pad * 0.7,
        geom.altPillX + (compact ? 8 : 20), geom.altPillY - (compact ? 46 : 62),
        'ALTITUDE', 'right', fontPx, geom,
      );
      break;
    }

    case 'cannon': {
      const cannon = c['slot-cannon'];
      if (cannon) {
        drawCallout(
          ctx, placed,
          cannon.left + 2, rectCenterY(cannon),
          cannon.left - 34 * geom.dprScale, rectCenterY(cannon) - 6,
          isTouch ? 'HOLD · 30MM CANNON' : '30MM CANNON [SPACE]', 'right', fontPx, geom,
        );
      }
      drawCallout(
        ctx, placed,
        geom.cx - 10 * geom.dprScale, geom.pipY - 6 * geom.dprScale,
        geom.cx - (compact ? 88 : 130), geom.pipY - (compact ? 80 : 126),
        'AIM RETICLE · lead', 'right', fontPx, geom,
      );
      if (geom.targetHint) {
        const align: 'left' | 'right' = geom.targetHint.x < geom.cx ? 'right' : 'left';
        const dx = align === 'left' ? 30 : -30;
        const dy = geom.targetHint.y > geom.cy ? 24 : -26;
        drawCallout(
          ctx, placed,
          geom.targetHint.x, geom.targetHint.y,
          geom.targetHint.x + dx, geom.targetHint.y + dy,
          geom.targetHint.locked ? 'LOCKED TARGET' : 'ENEMY / TARGET', align, fontPx, geom, true,
        );
      }
      break;
    }

    case 'missile-flare': {
      const aim = c['slot-aim'];
      const agm = c['slot-agm'];
      const flare = c['slot-flare'];
      if (aim) {
        drawCallout(
          ctx, placed,
          aim.left + 2, rectCenterY(aim),
          aim.left - (compact ? 26 : 38), rectCenterY(aim) - 8,
          isTouch ? 'TAP · AIR MISSILE' : 'AIR MISSILE [J]', 'right', fontPx, geom,
        );
      }
      if (agm) {
        drawCallout(
          ctx, placed,
          agm.left + 2, rectCenterY(agm),
          agm.left - (compact ? 26 : 38), rectCenterY(agm) + (compact ? 26 : 12),
          isTouch ? 'TAP · STRIKE MISSILE' : 'STRIKE MISSILE [K]', 'right', fontPx, geom,
        );
      }
      if (flare) {
        drawCallout(
          ctx, placed,
          rectCenterX(flare), flare.bottom + 2,
          flare.left + 4, flare.bottom + (compact ? 28 : 34),
          isTouch ? 'TAP · FLARES' : 'FLARES [X] · decoy', 'left', fontPx, geom,
        );
      }
      if (geom.targetHint) {
        const align: 'left' | 'right' = geom.targetHint.x < geom.cx ? 'right' : 'left';
        const dx = align === 'left' ? 30 : -30;
        const dy = geom.targetHint.y > geom.cy ? 26 : -28;
        drawCallout(
          ctx, placed,
          geom.targetHint.x, geom.targetHint.y,
          geom.targetHint.x + dx, geom.targetHint.y + dy,
          geom.targetHint.locked ? 'MISSILE LOCK' : 'LOCKABLE TARGET', align, fontPx, geom, true,
        );
      }
      break;
    }

    case 'pause': {
      const cam = c['cam-chip'];
      const pause = c['pause-btn'];
      if (cam) {
        drawCallout(
          ctx, placed,
          rectCenterX(cam), cam.bottom + 2,
          cam.right + (compact ? 14 : 26), cam.bottom + (compact ? 34 : 44),
          isTouch ? 'TAP · CAMERA' : 'CAMERA [C] · view', 'left', fontPx, geom,
        );
      }
      if (pause) {
        drawCallout(
          ctx, placed,
          pause.left + 26, pause.bottom + 2,
          pause.left + 26, pause.bottom + (compact ? 64 : 84),
          isTouch ? 'TAP · PAUSE' : 'PAUSE [P] · [R] retry', 'left', fontPx, geom,
        );
      }
      drawCallout(
        ctx, placed,
        geom.radarLeft - 2, geom.radarCy,
        geom.radarLeft - (compact ? 24 : 38), geom.radarCy + (compact ? 14 : 22),
        'RADAR · up is ahead', 'right', fontPx, geom,
      );
      break;
    }
  }
}
