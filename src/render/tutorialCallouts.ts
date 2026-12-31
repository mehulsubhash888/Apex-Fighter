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
  readonly touchStickMode?: 'floating' | 'fixed' | undefined;
  readonly touchHandedness?: 'right' | 'left' | undefined;
  readonly dimmed?: boolean | undefined;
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
  bottomMarginOverride?: number,
): boolean {
  ctx.font = `700 ${fontPx}px ui-monospace, SFMono-Regular, Consolas, monospace`;
  const textW = ctx.measureText(text).width;
  const marginX = 12;
  const marginTop = 18;
  const marginBottom = bottomMarginOverride ?? (geom.height < 540 ? 64 : 74); // Keeps floating tutorial bar clear.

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

function addRoundRectCutout(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawTutorialDimScrim(
  ctx: CanvasRenderingContext2D,
  overlay: TutorialOverlayInput,
  geom: TutorialHudGeometry,
): void {
  const c = overlay.controls;
  const pad = 8;
  const holes: Array<{ x: number; y: number; w: number; h: number; r: number }> = [];
  const pushRect = (rect: TutorialControlRect | undefined, extra = pad, r = 12) => {
    if (!rect) return;
    holes.push({
      x: rect.left - extra,
      y: rect.top - extra,
      w: rect.right - rect.left + extra * 2,
      h: rect.bottom - rect.top + extra * 2,
      r,
    });
  };
  switch (overlay.stepId) {
    case 'throttle':
      pushRect(c['btn-boost']);
      pushRect(c['btn-brake']);
      holes.push({ x: geom.speedPillX - 58, y: geom.speedPillY - 26, w: 116, h: 68, r: 10 });
      break;
    case 'steer':
      if (overlay.inputMode === 'touch') {
        const isFloating = overlay.touchStickMode !== 'fixed';
        pushRect(isFloating ? c['touch-stick-zone'] : c['touch-stick'], isFloating ? 4 : 10, isFloating ? 16 : 99);
      }
      holes.push({ x: geom.cx - 165 * geom.dprScale, y: geom.cy - 44 * geom.dprScale, w: 330 * geom.dprScale, h: 162 * geom.dprScale, r: 22 });
      holes.push({ x: geom.altPillX - 56, y: geom.altPillY - 26, w: 112, h: 64, r: 10 });
      break;
    case 'cannon':
      pushRect(c['slot-cannon']);
      holes.push({ x: geom.cx - 28 * geom.dprScale, y: geom.pipY - 28 * geom.dprScale, w: 56 * geom.dprScale, h: 56 * geom.dprScale, r: 28 });
      if (geom.targetHint) holes.push({ x: geom.targetHint.x - 32, y: geom.targetHint.y - 32, w: 64, h: 64, r: 14 });
      break;
    case 'missile-flare':
      pushRect(c['slot-aim']);
      pushRect(c['slot-agm']);
      pushRect(c['slot-flare']);
      if (geom.targetHint) holes.push({ x: geom.targetHint.x - 32, y: geom.targetHint.y - 32, w: 64, h: 64, r: 14 });
      break;
    case 'pause':
      pushRect(c['cam-chip']);
      pushRect(c['pause-btn']);
      holes.push({ x: geom.radarLeft - 6, y: geom.radarCy - 74 * geom.dprScale, w: 148 * geom.dprScale, h: 148 * geom.dprScale, r: 80 });
      break;
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, geom.width, geom.height);
  for (const h of holes) addRoundRectCutout(ctx, h.x, h.y, h.w, h.h, h.r);
  ctx.fillStyle = 'rgba(2, 10, 20, 0.56)';
  ctx.fill('evenodd');
  ctx.restore();
}

/**
 * Draws lightweight, diegetic green leader-line callouts directly over the live HUD,
 * showing only callouts relevant to the current onboarding step.
 * When `overlay.dimmed` is true, dims the rest of the frame with clean spotlight cutouts.
 */
export function drawTutorialCallouts(
  ctx: CanvasRenderingContext2D,
  overlay: TutorialOverlayInput,
  geom: TutorialHudGeometry,
): void {
  if (overlay.dimmed) {
    drawTutorialDimScrim(ctx, overlay, geom);
  }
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
      const isLeftHand = overlay.touchHandedness === 'left';
      const boostLbl = isTouch ? 'HOLD · SPEED UP' : 'SPEED UP [SHIFT/+]';
      const brakeLbl = isTouch ? 'HOLD · SLOW DOWN' : 'SLOW DOWN [CTRL/−]';
      const rowMode = Boolean(boost && brake && Math.abs(rectCenterY(boost) - rectCenterY(brake)) < 18);
      if (boost && brake && rowMode) {
        drawCallout(
          ctx, placed,
          rectCenterX(boost), boost.top + 3,
          isLeftHand ? boost.left + (compact ? 4 : 18) : boost.right - (compact ? 4 : 34),
          boost.top - (compact ? 78 : 50),
          boostLbl, isLeftHand ? 'left' : 'right', fontPx, geom,
        );
        drawCallout(
          ctx, placed,
          rectCenterX(brake), brake.top + 3,
          isLeftHand ? brake.left + (compact ? 4 : 34) : brake.right - (compact ? 4 : 18),
          brake.top - (compact ? 44 : 22),
          brakeLbl, isLeftHand ? 'left' : 'right', fontPx, geom,
        );
      } else {
        if (isTouch) {
          // Stacked D-pad has ROL L / ROL R between SPD+ and SPD− and tutorial pill at bottom center:
          // place SPEED UP above-left of SPD+ and SLOW DOWN on the outer side of SPD− for zero overlap.
          const dpadBoostLbl = 'SPEED UP';
          const dpadBrakeLbl = 'SLOW DOWN';
          if (boost) {
            drawCallout(
              ctx, placed,
              isLeftHand ? boost.right - 2 : boost.left + 2,
              rectCenterY(boost),
              isLeftHand ? boost.right + 20 * geom.dprScale : boost.left - 20 * geom.dprScale,
              boost.top - 4 * geom.dprScale,
              dpadBoostLbl, isLeftHand ? 'left' : 'right', fontPx, geom,
            );
          }
          if (brake) {
            drawCallout(
              ctx, placed,
              isLeftHand ? brake.left + 2 : brake.right - 2,
              brake.bottom - 12 * geom.dprScale,
              isLeftHand ? brake.left - 56 * geom.dprScale : brake.right + 56 * geom.dprScale,
              brake.bottom - 12 * geom.dprScale,
              dpadBrakeLbl, isLeftHand ? 'right' : 'left', fontPx, geom, false, 18,
            );
          }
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
      const isFloating = overlay.touchStickMode !== 'fixed';
      const isLeftHand = overlay.touchHandedness === 'left';
      const stick = isFloating ? c['touch-stick-zone'] : c['touch-stick'];
      if (isTouch && stick) {
        if (isFloating) {
          const anchorX = isLeftHand ? stick.left + (stick.right - stick.left) * 0.42 : stick.right - (stick.right - stick.left) * 0.42;
          const anchorY = stick.top + Math.min(54, (stick.bottom - stick.top) * 0.34);
          drawCallout(
            ctx, placed,
            anchorX, anchorY,
            isLeftHand ? stick.left - (compact ? 14 : 24) : stick.right + (compact ? 14 : 24),
            Math.max(geom.height * 0.44, stick.top - (compact ? 14 : 26)),
            'TOUCH & DRAG · STEER', isLeftHand ? 'right' : 'left', fontPx, geom,
          );
        } else {
          drawCallout(
            ctx, placed,
            isLeftHand ? stick.left + (stick.right - stick.left) * 0.25 : rectCenterX(stick) + (stick.right - stick.left) * 0.25,
            stick.top + 10,
            isLeftHand ? stick.left - (compact ? 12 : 24) : stick.right + (compact ? 12 : 24),
            stick.top - (compact ? 22 : 34),
            'DRAG · STEER JET', isLeftHand ? 'right' : 'left', fontPx, geom,
          );
        }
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
      const isLeftHand = overlay.touchHandedness === 'left';
      if (cannon) {
        const ax = isLeftHand ? cannon.right - 2 : cannon.left + 2;
        const ex = isLeftHand ? cannon.right + 34 * geom.dprScale : cannon.left - 34 * geom.dprScale;
        drawCallout(
          ctx, placed,
          ax, rectCenterY(cannon),
          ex, rectCenterY(cannon) - 6,
          isTouch ? 'HOLD · 30MM CANNON' : '30MM CANNON [SPACE]', isLeftHand ? 'left' : 'right', fontPx, geom,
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
      const isLeftHand = overlay.touchHandedness === 'left';
      if (aim) {
        drawCallout(
          ctx, placed,
          isLeftHand ? aim.right - 2 : aim.left + 2, rectCenterY(aim),
          isLeftHand ? aim.right + (compact ? 26 : 38) : aim.left - (compact ? 26 : 38),
          rectCenterY(aim) - 8,
          isTouch ? 'TAP · AIR MISSILE' : 'AIR MISSILE [J]', isLeftHand ? 'left' : 'right', fontPx, geom,
        );
      }
      if (agm) {
        drawCallout(
          ctx, placed,
          isLeftHand ? agm.right - 2 : agm.left + 2, rectCenterY(agm),
          isLeftHand ? agm.right + (compact ? 26 : 38) : agm.left - (compact ? 26 : 38),
          rectCenterY(agm) + (compact ? 26 : 12),
          isTouch ? 'TAP · STRIKE MISSILE' : 'STRIKE MISSILE [K]', isLeftHand ? 'left' : 'right', fontPx, geom,
        );
      }
      if (flare) {
        drawCallout(
          ctx, placed,
          rectCenterX(flare), flare.bottom + 2,
          isLeftHand ? flare.right - 4 : flare.left + 4, flare.bottom + (compact ? 28 : 34),
          isTouch ? 'TAP · FLARES' : 'FLARES [X] · decoy', isLeftHand ? 'right' : 'left', fontPx, geom,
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
