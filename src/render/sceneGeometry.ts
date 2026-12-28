/** Procedural vertex format: [px, py, pz, nx, ny, nz, u, v, materialId] (9 floats = 36 bytes). */
export interface ProceduralMesh {
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
  readonly floatStride: 9;
}

class MeshBuilder {
  private readonly v: number[] = [];
  private readonly idx: number[] = [];

  public addTri(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    materialId: number,
    uvA: readonly [number, number] = [0, 0],
    uvB: readonly [number, number] = [1, 0],
    uvC: readonly [number, number] = [0.5, 1],
  ): void {
    const ux = b[0] - a[0]; const uy = b[1] - a[1]; const uz = b[2] - a[2];
    const vx = c[0] - a[0]; const vy = c[1] - a[1]; const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len > 1e-6) { nx /= len; ny /= len; nz /= len; } else { nx = 0; ny = 1; nz = 0; }
    const base = this.v.length / 9;
    this.v.push(
      a[0], a[1], a[2], nx, ny, nz, uvA[0], uvA[1], materialId,
      b[0], b[1], b[2], nx, ny, nz, uvB[0], uvB[1], materialId,
      c[0], c[1], c[2], nx, ny, nz, uvC[0], uvC[1], materialId,
    );
    this.idx.push(base, base + 1, base + 2);
  }

  public addQuad(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
    materialId: number,
    uMax = 1,
    vMax = 1,
  ): void {
    const ux = b[0] - a[0]; const uy = b[1] - a[1]; const uz = b[2] - a[2];
    const vx = d[0] - a[0]; const vy = d[1] - a[1]; const vz = d[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len > 1e-6) { nx /= len; ny /= len; nz /= len; } else { nx = 0; ny = 1; nz = 0; }
    const base = this.v.length / 9;
    this.v.push(
      a[0], a[1], a[2], nx, ny, nz, 0, 0, materialId,
      b[0], b[1], b[2], nx, ny, nz, uMax, 0, materialId,
      c[0], c[1], c[2], nx, ny, nz, uMax, vMax, materialId,
      d[0], d[1], d[2], nx, ny, nz, 0, vMax, materialId,
    );
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  public addSolidSlab(
    t0: readonly [number, number, number],
    t1: readonly [number, number, number],
    t2: readonly [number, number, number],
    t3: readonly [number, number, number],
    b0: readonly [number, number, number],
    b1: readonly [number, number, number],
    b2: readonly [number, number, number],
    b3: readonly [number, number, number],
    materialId: number,
  ): void {
    this.addQuad(t0, t1, t2, t3, materialId);
    this.addQuad(b3, b2, b1, b0, materialId);
    this.addQuad(t0, b0, b1, t1, materialId);
    this.addQuad(t1, b1, b2, t2, materialId);
    this.addQuad(t2, b2, b3, t3, materialId);
    this.addQuad(t3, b3, b0, t0, materialId);
  }

  public addBox(
    cx: number, cy: number, cz: number,
    hx: number, hy: number, hz: number,
    materialId: number,
  ): void {
    this.addSolidSlab(
      [cx - hx, cy + hy, cz - hz], [cx + hx, cy + hy, cz - hz],
      [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz],
      [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz],
      [cx + hx, cy - hy, cz + hz], [cx - hx, cy - hy, cz + hz],
      materialId,
    );
  }

  public addCylinder(
    cx: number, cy: number, z0: number, z1: number,
    r0: number, r1: number, segments: number, materialId: number,
  ): void {
    const base = this.v.length / 9;
    for (let i = 0; i <= segments; i++) {
      const u = i / segments;
      const a = u * Math.PI * 2;
      const nx = Math.cos(a);
      const ny = Math.sin(a);
      this.v.push(
        cx + nx * r0, cy + ny * r0, z0, nx, ny, 0, u, 0, materialId,
        cx + nx * r1, cy + ny * r1, z1, nx, ny, 0, u, 1, materialId,
      );
    }
    for (let i = 0; i < segments; i++) {
      const i0 = base + i * 2;
      this.idx.push(i0, i0 + 2, i0 + 3, i0, i0 + 3, i0 + 1);
    }
  }

  /** Smoothly lofted cross-section stations along Z with true longitudinal slope normals! */
  public addSmoothLoft(
    stations: readonly {
      readonly z: number;
      readonly rx: number;
      readonly ryTop: number;
      readonly ryBot: number;
      readonly cy: number;
      readonly matId?: number;
      readonly chineSharp?: number;
    }[],
    segments: number,
    defaultMaterialId: number,
  ): void {
    const base = this.v.length / 9;
    const stride = segments + 1;
    for (let s = 0; s < stations.length; s++) {
      const st = stations[s]!;
      const stPrev = stations[Math.max(0, s - 1)]!;
      const stNext = stations[Math.min(stations.length - 1, s + 1)]!;
      const dz = Math.max(Math.abs(stNext.z - stPrev.z), 0.05);
      const dRxDz = (stNext.rx - stPrev.rx) / dz;
      const dTopDz = (stNext.ryTop - stPrev.ryTop) / dz;
      const dBotDz = (stNext.ryBot - stPrev.ryBot) / dz;
      const matId = st.matId ?? defaultMaterialId;
      const vCoord = s / Math.max(1, stations.length - 1);
      const chine = st.chineSharp ?? 0;

      for (let i = 0; i <= segments; i++) {
        const u = i / segments;
        const a = u * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const ry = sa >= 0 ? st.ryTop : st.ryBot;
        // Subtle diamond stealth chine pinching near sides (sa ~ 0) when chineSharp > 0.
        const sideFactor = 1 - Math.abs(sa);
        const x = ca * st.rx * (1 + chine * sideFactor * sideFactor);
        const y = st.cy + sa * ry * (1 - chine * 0.35 * sideFactor);
        const rxSafe = Math.max(st.rx, 0.04);
        const rySafe = Math.max(ry, 0.04);
        const radialNx = ca / rxSafe;
        const radialNy = sa / rySafe;
        const radialLen = Math.max(Math.hypot(radialNx, radialNy), 1e-4);
        const slope = sa >= 0 ? dTopDz * Math.abs(sa) + dRxDz * Math.abs(ca) : dBotDz * Math.abs(sa) + dRxDz * Math.abs(ca);
        // True outward Z normal along curved nose cone/tailcone (st.z increases aftward toward +Z).
        const nzRaw = -slope * 0.85;
        const nxRaw = radialNx / radialLen;
        const nyRaw = radialNy / radialLen;
        const nLen = Math.max(Math.hypot(nxRaw, nyRaw, nzRaw), 1e-4);
        this.v.push(x, y, st.z, nxRaw / nLen, nyRaw / nLen, nzRaw / nLen, u, vCoord, matId);
      }
    }
    for (let s = 0; s < stations.length - 1; s++) {
      for (let i = 0; i < segments; i++) {
        const i00 = base + s * stride + i;
        const i10 = i00 + 1;
        const i01 = i00 + stride;
        const i11 = i01 + 1;
        this.idx.push(i00, i10, i11, i00, i11, i01);
      }
    }
  }

  /**
   * Smoothly shaded airfoil lifting surface with rounded leading edge, soft curved camber,
   * razor-thin trailing edge, and blended vertex normals (zero origami/paper-fold creases!).
   */
  public addAirfoilSurface(
    rootLE: readonly [number, number, number],
    rootTE: readonly [number, number, number],
    tipLE: readonly [number, number, number],
    tipTE: readonly [number, number, number],
    rootThick: number,
    tipThick: number,
    normalHint: readonly [number, number, number],
    materialId: number,
    leTrimMatId?: number,
  ): void {
    const lerp = (a: readonly [number, number, number], b: readonly [number, number, number], t: number): [number, number, number] => [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    ];
    // Chordwise airfoil profile fractions (rounded nose -> max camber ~28% -> smooth taper -> razor TE).
    const profile: readonly [number, number, number][] = [
      [0.0, 0.0, 0.0],
      [0.07, 0.42, -0.26],
      [0.24, 0.58, -0.36],
      [0.52, 0.44, -0.26],
      [0.78, 0.22, -0.12],
      [1.0, 0.0, 0.0],
    ];
    const hintLen = Math.max(Math.hypot(normalHint[0], normalHint[1], normalHint[2]), 1e-4);
    const hn: readonly [number, number, number] = [normalHint[0] / hintLen, normalHint[1] / hintLen, normalHint[2] / hintLen];
    const leDirRaw = [
      (rootLE[0] - rootTE[0]) + (tipLE[0] - tipTE[0]),
      (rootLE[1] - rootTE[1]) + (tipLE[1] - tipTE[1]),
      (rootLE[2] - rootTE[2]) + (tipLE[2] - tipTE[2]),
    ];
    const leLen = Math.max(Math.hypot(leDirRaw[0]!, leDirRaw[1]!, leDirRaw[2]!), 1e-4);
    const fwd: readonly [number, number, number] = [leDirRaw[0]! / leLen, leDirRaw[1]! / leLen, leDirRaw[2]! / leLen];
    const leMat = leTrimMatId ?? materialId;

    const pushVert = (
      p: readonly [number, number, number],
      n: readonly [number, number, number],
      u: number,
      vCoord: number,
      mat: number,
    ): number => {
      const nl = Math.max(Math.hypot(n[0], n[1], n[2]), 1e-4);
      const id = this.v.length / 9;
      this.v.push(p[0], p[1], p[2], n[0] / nl, n[1] / nl, n[2] / nl, u, vCoord, mat);
      return id;
    };

    const emitSide = (upper: boolean) => {
      const sign = upper ? 1 : -1;
      const rootIds: number[] = [];
      const tipIds: number[] = [];
      for (let i = 0; i < profile.length; i++) {
        const [t, yU, yD] = profile[i]!;
        const yOff = upper ? yU : yD;
        const rBase = lerp(rootLE, rootTE, t);
        const tBase = lerp(tipLE, tipTE, t);
        const rPos: [number, number, number] = [rBase[0] + hn[0] * yOff * rootThick, rBase[1] + hn[1] * yOff * rootThick, rBase[2] + hn[2] * yOff * rootThick];
        const tPos: [number, number, number] = [tBase[0] + hn[0] * yOff * tipThick, tBase[1] + hn[1] * yOff * tipThick, tBase[2] + hn[2] * yOff * tipThick];
        // Smooth chordwise normal tilting forward at rounded LE & aft gently toward TE (eliminates origami crease!).
        const fwdTilt = i === 0 ? 0.92 : i === 1 ? 0.42 : i === 2 ? 0.08 : i === 3 ? -0.10 : -0.18;
        const nrm: [number, number, number] = [
          hn[0] * sign * (i === 0 ? 0.36 : 1.0) + fwd[0] * fwdTilt,
          hn[1] * sign * (i === 0 ? 0.36 : 1.0) + fwd[1] * fwdTilt,
          hn[2] * sign * (i === 0 ? 0.36 : 1.0) + fwd[2] * fwdTilt,
        ];
        const mat = i <= 1 ? leMat : materialId;
        rootIds.push(pushVert(rPos, nrm, 0.08, t, mat));
        tipIds.push(pushVert(tPos, nrm, 0.92, t, mat));
      }
      for (let i = 0; i < profile.length - 1; i++) {
        const r0 = rootIds[i]!; const r1 = rootIds[i + 1]!;
        const t0 = tipIds[i]!; const t1 = tipIds[i + 1]!;
        if (upper) {
          this.idx.push(r0, t0, t1, r0, t1, r1);
        } else {
          this.idx.push(t0, r0, r1, t0, r1, t1);
        }
      }
    };

    emitSide(true);
    emitSide(false);

    // Smoothly cap wingtip edge.
    const tipMid = lerp(tipLE, tipTE, 0.35);
    const tipCenter = pushVert(tipMid, [tipLE[0] - rootLE[0], tipLE[1] - rootLE[1], tipLE[2] - rootLE[2]], 0.5, 0.5, materialId);
    for (let i = 0; i < profile.length - 1; i++) {
      const [t0, u0, d0] = profile[i]!;
      const [t1, u1, d1] = profile[i + 1]!;
      const p0u = lerp(tipLE, tipTE, t0);
      const p1u = lerp(tipLE, tipTE, t1);
      const tipN = [tipLE[0] - rootLE[0], tipLE[1] - rootLE[1], tipLE[2] - rootLE[2]] as const;
      const a = pushVert([p0u[0] + hn[0] * u0 * tipThick, p0u[1] + hn[1] * u0 * tipThick, p0u[2] + hn[2] * u0 * tipThick], tipN, t0, 1, i === 0 ? leMat : materialId);
      const b = pushVert([p1u[0] + hn[0] * u1 * tipThick, p1u[1] + hn[1] * u1 * tipThick, p1u[2] + hn[2] * u1 * tipThick], tipN, t1, 1, i === 0 ? leMat : materialId);
      const c = pushVert([p1u[0] + hn[0] * d1 * tipThick, p1u[1] + hn[1] * d1 * tipThick, p1u[2] + hn[2] * d1 * tipThick], tipN, t1, 0, i === 0 ? leMat : materialId);
      const d = pushVert([p0u[0] + hn[0] * d0 * tipThick, p0u[1] + hn[1] * d0 * tipThick, p0u[2] + hn[2] * d0 * tipThick], tipN, t0, 0, i === 0 ? leMat : materialId);
      this.idx.push(tipCenter, a, b, tipCenter, b, c, tipCenter, c, d);
    }
  }

  /**
   * Sleek smoothly shaded dark gunmetal exhaust nozzle (no loud zebra stripes!).
   * Uses a curved titanium shroud collar, subtle overlapping chamfered cone,
   * bevelled outer rim lip, and deep recessed dark afterburner throat!
   */
  public addDetailedNozzle(
    cx: number, cy: number,
    zStart: number, zEnd: number,
    rOuter0: number, rOuter1: number,
    segments: number,
  ): void {
    const zCollar = zStart + (zEnd - zStart) * 0.34;
    // Smooth tapered gunmetal outer shroud housing (matId = 2 titanium).
    this.addCylinder(cx, cy, zStart, zCollar, rOuter0 * 1.02, rOuter0 * 0.98, segments, 2);
    // Slightly stepped convergent nozzle ring with gentle bevel lip.
    this.addCylinder(cx, cy, zCollar - 0.03, zEnd - 0.05, rOuter0 * 0.96, rOuter1 * 1.03, segments, 2);
    // Soft metallic outer rim lip (closes wall thickness so nozzle never looks paper-thin!).
    const baseRim = this.v.length / 9;
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      this.v.push(
        cx + ca * rOuter1 * 1.03, cy + sa * rOuter1 * 1.03, zEnd - 0.05, ca * 0.5, sa * 0.5, 0.86, i / segments, 0.92, 2,
        cx + ca * rOuter1 * 0.84, cy + sa * rOuter1 * 0.84, zEnd - 0.02, -ca * 0.3, -sa * 0.3, 0.95, i / segments, 0.98, 2,
      );
    }
    for (let i = 0; i < segments; i++) {
      const i0 = baseRim + i * 2;
      this.idx.push(i0, i0 + 2, i0 + 3, i0, i0 + 3, i0 + 1);
    }
    // Deep recessed near-black hollow inner throat (matId = 6).
    this.addCylinder(cx, cy, zCollar + 0.04, zEnd - 0.02, rOuter1 * 0.68, rOuter1 * 0.84, segments, 6);
    const center = this.v.length / 9;
    this.v.push(cx, cy, zCollar + 0.06, 0, 0, 1, 0.5, 0.5, 6);
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const v0 = this.v.length / 9;
      this.v.push(
        cx + Math.cos(a0) * rOuter1 * 0.68, cy + Math.sin(a0) * rOuter1 * 0.68, zCollar + 0.06, 0, 0, 1, 0, 0, 6,
        cx + Math.cos(a1) * rOuter1 * 0.68, cy + Math.sin(a1) * rOuter1 * 0.68, zCollar + 0.06, 0, 0, 1, 1, 0, 6,
      );
      this.idx.push(center, v0 + 1, v0);
    }
  }

  public addBeam(
    p0: readonly [number, number, number],
    p1: readonly [number, number, number],
    halfThick: number,
    materialId: number,
  ): void {
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const dz = p1[2] - p0[2];
    const len = Math.max(Math.hypot(dx, dy, dz), 1e-4);
    const ux = Math.abs(dy / len) > 0.9 ? 1 : 0;
    const uy = Math.abs(dy / len) > 0.9 ? 0 : 1;
    let rx = dy * 0 - dz * uy;
    let ry = dz * ux - dx * 0;
    let rz = dx * uy - dy * ux;
    const rLen = Math.max(Math.hypot(rx, ry, rz), 1e-4);
    rx = (rx / rLen) * halfThick; ry = (ry / rLen) * halfThick; rz = (rz / rLen) * halfThick;
    const bx = (dy * rz - dz * ry) / len;
    const by = (dz * rx - dx * rz) / len;
    const bz = (dx * ry - dy * rx) / len;
    this.addSolidSlab(
      [p0[0] + bx - rx, p0[1] + by - ry, p0[2] + bz - rz],
      [p0[0] + bx + rx, p0[1] + by + ry, p0[2] + bz + rz],
      [p1[0] + bx + rx, p1[1] + by + ry, p1[2] + bz + rz],
      [p1[0] + bx - rx, p1[1] + by - ry, p1[2] + bz - rz],
      [p0[0] - bx - rx, p0[1] - by - ry, p0[2] - bz - rz],
      [p0[0] - bx + rx, p0[1] - by + ry, p0[2] - bz + rz],
      [p1[0] - bx + rx, p1[1] - by + ry, p1[2] - bz + rz],
      [p1[0] - bx - rx, p1[1] - by - ry, p1[2] - bz - rz],
      materialId,
    );
  }

  public build(): ProceduralMesh {
    return { vertices: new Float32Array(this.v), indices: new Uint32Array(this.idx), floatStride: 9 };
  }
}

/**
 * AF-22 KESTREL — Detailed twin-engine stealth air-superiority fighter facing -Z (RH Y-up, meters).
 * Features diamond-chine lofted fuselage, matte dark radome, recessed cockpit tub under smoked
 * reflective canopy glass, airfoil delta-diamond wings with RAM leading-edge cuffs, canted twin tails,
 * dorsal spine airbrake detail, and 14-petal titanium exhaust nozzles with hollow dark throats!
 * materialId: 0 = satin-matte paint, 1 = smoked canopy glass, 2 = bare titanium/nozzle,
 * 3 = port red strobe, 4 = starboard green strobe, 5 = matte dark radome/RAM trim, 6 = recessed dark interior.
 */
export function buildFighterJetMesh(): ProceduralMesh {
  const m = new MeshBuilder();

  // Sharp stealth nose cone radome tapering seamlessly through blended rear shoulders & boat-tail!
  m.addSmoothLoft([
    { z: -9.85, rx: 0.05, ryTop: 0.05, ryBot: 0.05, cy: 0.04, matId: 5, chineSharp: 0.12 },
    { z: -8.3, rx: 0.40, ryTop: 0.30, ryBot: 0.25, cy: 0.05, matId: 5, chineSharp: 0.16 },
    { z: -6.7, rx: 0.78, ryTop: 0.54, ryBot: 0.42, cy: 0.08, matId: 5, chineSharp: 0.18 },
    { z: -6.55, rx: 0.81, ryTop: 0.56, ryBot: 0.44, cy: 0.08, matId: 0, chineSharp: 0.18 },
    { z: -4.2, rx: 1.46, ryTop: 0.76, ryBot: 0.52, cy: 0.10, chineSharp: 0.24 },
    { z: -1.6, rx: 2.38, ryTop: 0.84, ryBot: 0.56, cy: 0.08, chineSharp: 0.26 },
    { z: 1.4, rx: 2.52, ryTop: 0.82, ryBot: 0.56, cy: 0.08, chineSharp: 0.22 },
    { z: 4.1, rx: 2.18, ryTop: 0.74, ryBot: 0.50, cy: 0.06, chineSharp: 0.18 },
    { z: 5.55, rx: 1.66, ryTop: 0.56, ryBot: 0.40, cy: 0.04, chineSharp: 0.12 },
    { z: 6.35, rx: 0.46, ryTop: 0.26, ryBot: 0.18, cy: 0.04, chineSharp: 0.06 }, // Central boat-tail sting between engines!
  ], 18, 0);

  // Sculpted dorsal spine fairing blending smoothly aft into the boat-tail sting!
  m.addSmoothLoft([
    { z: -0.5, rx: 0.68, ryTop: 0.48, ryBot: 0.06, cy: 0.78 },
    { z: 2.2, rx: 0.80, ryTop: 0.42, ryBot: 0.06, cy: 0.76 },
    { z: 4.9, rx: 0.50, ryTop: 0.26, ryBot: 0.05, cy: 0.64 },
    { z: 6.1, rx: 0.16, ryTop: 0.09, ryBot: 0.03, cy: 0.36 },
  ], 12, 0);

  // Tapered wing-root / tail-base blending fillets so nothing looks glued onto a tube!
  m.addAirfoilSurface([-1.15, 0.34, 2.3], [-1.15, 0.30, 5.95], [-1.42, 0.64, 2.7], [-1.42, 0.56, 5.9], 0.42, 0.24, [0, 1, 0], 0);
  m.addAirfoilSurface([1.15, 0.34, 2.3], [1.15, 0.30, 5.95], [1.42, 0.64, 2.7], [1.42, 0.56, 5.9], 0.42, 0.24, [0, 1, 0], 0);

  // Swept diverterless LERX wing roots + streamlined intake ducts!
  m.addAirfoilSurface([-1.1, 0.05, -4.6], [-1.2, 0.02, 2.6], [-2.58, -0.02, -1.8], [-2.35, -0.02, 2.6], 0.58, 0.40, [0, 1, 0], 0, 5);
  m.addAirfoilSurface([1.1, 0.05, -4.6], [1.2, 0.02, 2.6], [2.58, -0.02, -1.8], [2.35, -0.02, 2.6], 0.58, 0.40, [0, 1, 0], 0, 5);
  m.addBox(-1.95, -0.02, -1.92, 0.48, 0.27, 0.18, 5);
  m.addBox(1.95, -0.02, -1.92, 0.48, 0.27, 0.18, 5);
  m.addBox(-1.95, -0.02, -1.80, 0.39, 0.20, 0.12, 6);
  m.addBox(1.95, -0.02, -1.80, 0.39, 0.20, 0.12, 6);

  // Recessed dark cockpit tub + anti-glare coaming + ejection seat headrest visible inside canopy!
  m.addBox(0, 0.72, -2.55, 0.56, 0.16, 2.0, 6);
  m.addBox(0, 1.04, -2.0, 0.20, 0.28, 0.16, 6);
  m.addBox(0, 0.80, -4.65, 0.36, 0.09, 0.52, 5);
  // Smoked reflective glass bubble canopy + sleek dark bow frame arches.
  m.addSmoothLoft([
    { z: -5.3, rx: 0.18, ryTop: 0.14, ryBot: 0.06, cy: 0.68 },
    { z: -4.1, rx: 0.68, ryTop: 0.72, ryBot: 0.06, cy: 0.80 },
    { z: -2.4, rx: 0.76, ryTop: 0.88, ryBot: 0.08, cy: 0.84 },
    { z: -0.9, rx: 0.62, ryTop: 0.70, ryBot: 0.08, cy: 0.82 },
    { z: 0.45, rx: 0.30, ryTop: 0.28, ryBot: 0.06, cy: 0.78 },
  ], 16, 1);
  m.addBeam([-0.68, 0.78, -4.02], [0, 1.54, -3.96], 0.048, 5);
  m.addBeam([0, 1.54, -3.96], [0.68, 0.78, -4.02], 0.048, 5);
  m.addBeam([-0.60, 0.82, -0.95], [0, 1.52, -0.92], 0.042, 5);
  m.addBeam([0, 1.52, -0.92], [0.60, 0.82, -0.95], 0.042, 5);

  // Smooth rounded airfoil diamond-delta main wings + matte dark RAM leading-edge cuffs!
  m.addAirfoilSurface([-1.85, 0.06, -1.8], [-1.75, 0.02, 4.95], [-6.65, 0.02, 3.35], [-6.65, 0.01, 5.0], 0.48, 0.13, [0, 1, 0], 0, 5);
  m.addAirfoilSurface([1.85, 0.06, -1.8], [1.75, 0.02, 4.95], [6.65, 0.02, 3.35], [6.65, 0.01, 5.0], 0.48, 0.13, [0, 1, 0], 0, 5);

  // 4 streamlined underwing ordnance pylons.
  for (const px of [-3.2, -4.6, 3.2, 4.6]) {
    const zStart = Math.abs(px) > 4 ? 1.8 : 0.4;
    m.addAirfoilSurface([px, -0.22, zStart], [px, -0.22, zStart + 1.9], [px, -0.44, zStart + 0.25], [px, -0.44, zStart + 1.85], 0.12, 0.08, [1, 0, 0], 5);
  }

  // Tapered wingtip launch rails + port (red) / starboard (green) navigation strobes.
  m.addCylinder(-6.68, 0.02, 3.05, 5.25, 0.08, 0.07, 10, 2);
  m.addCylinder(6.68, 0.02, 3.05, 5.25, 0.08, 0.07, 10, 2);
  m.addBox(-6.80, 0.03, 4.24, 0.07, 0.08, 0.34, 3);
  m.addBox(6.80, 0.03, 4.24, 0.07, 0.08, 0.34, 4);

  // Smooth airfoil horizontal stabilators.
  m.addAirfoilSurface([-1.38, 0.04, 4.4], [-1.32, 0.02, 6.32], [-4.18, 0.0, 6.35], [-4.18, -0.01, 7.15], 0.25, 0.08, [0, 1, 0], 0, 5);
  m.addAirfoilSurface([1.38, 0.04, 4.4], [1.32, 0.02, 6.32], [4.18, 0.0, 6.35], [4.18, -0.01, 7.15], 0.25, 0.08, [0, 1, 0], 0, 5);

  // Smooth airfoil twin canted vertical stabilizers + sleek cylindrical tip antennae (no boxy caps!).
  m.addAirfoilSurface([-1.12, 0.42, 2.45], [-1.10, 0.42, 5.95], [-2.28, 2.98, 5.1], [-2.28, 2.98, 6.6], 0.32, 0.11, [-0.91, 0.41, 0], 0, 5);
  m.addAirfoilSurface([1.12, 0.42, 2.45], [1.10, 0.42, 5.95], [2.28, 2.98, 5.1], [2.28, 2.98, 6.6], 0.32, 0.11, [0.91, 0.41, 0], 0, 5);
  m.addCylinder(-2.28, 2.99, 5.12, 6.52, 0.06, 0.05, 8, 5);
  m.addCylinder(2.28, 2.99, 5.12, 6.52, 0.06, 0.05, 8, 5);

  // Sculpted twin engine nacelles + smooth gunmetal exhaust shrouds!
  m.addCylinder(-0.86, 0.0, 1.8, 5.52, 0.77, 0.70, 18, 0);
  m.addCylinder(0.86, 0.0, 1.8, 5.52, 0.77, 0.70, 18, 0);
  m.addDetailedNozzle(-0.86, 0.0, 5.42, 6.62, 0.68, 0.50, 18);
  m.addDetailedNozzle(0.86, 0.0, 5.42, 6.62, 0.68, 0.50, 18);

  return m.build();
}

/** Tiny underwing missile / bomb-missile silhouette mounted under player hardpoints. */
export function buildUnderwingMissileMesh(): ProceduralMesh {
  const m = new MeshBuilder();
  m.addCylinder(0, 0, -1.5, 1.4, 0.11, 0.11, 8, 0);
  m.addCylinder(0, 0, -2.0, -1.5, 0.02, 0.11, 8, 2);
  m.addBox(0, 0, 1.15, 0.36, 0.02, 0.22, 2);
  m.addBox(0, 0, 1.15, 0.02, 0.36, 0.22, 2);
  m.addBox(0, 0, -1.0, 0.24, 0.02, 0.14, 2);
  return m.build();
}

/**
 * VF-47 DAGGER — Original forward-swept high-agility interceptor silhouette (facing -Z).
 * Sleek needle radome, recessed cockpit tub under smoked glass, airfoil canards,
 * forward-swept airfoil main wings with dark RAM cuffs, tall sculpted twin tails,
 * and close-set 14-petal titanium vectoring exhaust nozzles!
 */
export function buildDagger47Mesh(): ProceduralMesh {
  const m = new MeshBuilder();

  // Longer, slimmer needle-nose interceptor fuselage blending cleanly into aft sting!
  m.addSmoothLoft([
    { z: -11.0, rx: 0.05, ryTop: 0.05, ryBot: 0.05, cy: 0.04, matId: 5, chineSharp: 0.08 },
    { z: -8.7, rx: 0.34, ryTop: 0.27, ryBot: 0.23, cy: 0.05, matId: 5, chineSharp: 0.12 },
    { z: -7.1, rx: 0.60, ryTop: 0.44, ryBot: 0.36, cy: 0.07, matId: 5, chineSharp: 0.14 },
    { z: -6.95, rx: 0.62, ryTop: 0.46, ryBot: 0.38, cy: 0.07, matId: 0, chineSharp: 0.14 },
    { z: -3.4, rx: 1.20, ryTop: 0.66, ryBot: 0.46, cy: 0.09, chineSharp: 0.18 },
    { z: 0.4, rx: 2.00, ryTop: 0.74, ryBot: 0.50, cy: 0.08, chineSharp: 0.22 },
    { z: 3.6, rx: 1.88, ryTop: 0.68, ryBot: 0.46, cy: 0.06, chineSharp: 0.16 },
    { z: 5.75, rx: 1.44, ryTop: 0.50, ryBot: 0.34, cy: 0.04, chineSharp: 0.12 },
    { z: 6.55, rx: 0.36, ryTop: 0.22, ryBot: 0.15, cy: 0.04, chineSharp: 0.06 }, // Sleek tail sting!
  ], 18, 0);

  // Prominent dorsal ridge fairing curving smoothly aft into tail sting!
  m.addSmoothLoft([
    { z: -1.4, rx: 0.56, ryTop: 0.44, ryBot: 0.06, cy: 0.72 },
    { z: 2.2, rx: 0.68, ryTop: 0.38, ryBot: 0.06, cy: 0.70 },
    { z: 5.2, rx: 0.42, ryTop: 0.22, ryBot: 0.05, cy: 0.58 },
    { z: 6.3, rx: 0.14, ryTop: 0.08, ryBot: 0.03, cy: 0.32 },
  ], 12, 0);

  // Wing-root & tail-base blending fillets.
  m.addAirfoilSurface([-1.0, 0.36, 2.7], [-1.0, 0.32, 6.05], [-1.24, 0.62, 3.0], [-1.24, 0.56, 6.0], 0.36, 0.20, [0, 1, 0], 0);
  m.addAirfoilSurface([1.0, 0.36, 2.7], [1.0, 0.32, 6.05], [1.24, 0.62, 3.0], [1.24, 0.56, 6.0], 0.36, 0.20, [0, 1, 0], 0);

  // Dark cockpit tub + headrest + anti-glare coaming under smoked reflective glass canopy.
  m.addBox(0, 0.62, -2.85, 0.48, 0.14, 1.85, 6);
  m.addBox(0, 0.96, -2.25, 0.18, 0.26, 0.14, 6);
  m.addBox(0, 0.70, -5.0, 0.30, 0.08, 0.46, 5);
  m.addSmoothLoft([
    { z: -5.8, rx: 0.16, ryTop: 0.14, ryBot: 0.05, cy: 0.58 },
    { z: -4.2, rx: 0.60, ryTop: 0.68, ryBot: 0.06, cy: 0.72 },
    { z: -2.4, rx: 0.66, ryTop: 0.80, ryBot: 0.08, cy: 0.74 },
    { z: -0.6, rx: 0.46, ryTop: 0.46, ryBot: 0.06, cy: 0.70 },
  ], 16, 1);
  m.addBeam([-0.58, 0.70, -4.08], [0, 1.38, -4.0], 0.045, 5);
  m.addBeam([0, 1.38, -4.0], [0.58, 0.70, -4.08], 0.045, 5);

  // Smooth airfoil front maneuvering CANARDS.
  m.addAirfoilSurface([-1.02, 0.06, -5.6], [-1.12, 0.04, -3.4], [-3.58, 0.01, -3.5], [-3.58, 0.0, -2.5], 0.24, 0.08, [0, 1, 0], 0, 5);
  m.addAirfoilSurface([1.02, 0.06, -5.6], [1.12, 0.04, -3.4], [3.58, 0.01, -3.5], [3.58, 0.0, -2.5], 0.24, 0.08, [0, 1, 0], 0, 5);

  // Aggressive FORWARD-SWEPT smooth airfoil main wings (tips sweep forward to z = -2.5m!).
  m.addAirfoilSurface([-1.65, 0.06, 0.6], [-1.55, 0.03, 4.4], [-7.25, 0.03, -2.5], [-7.25, 0.01, -0.6], 0.42, 0.13, [0, 1, 0], 0, 5);
  m.addAirfoilSurface([1.65, 0.06, 0.6], [1.55, 0.03, 4.4], [7.25, 0.03, -2.5], [7.25, 0.01, -0.6], 0.42, 0.13, [0, 1, 0], 0, 5);
  // Tapered wingtip launch rails & navigation strobes (no boxy bricks!).
  m.addCylinder(-7.30, 0.02, -2.75, -0.45, 0.075, 0.07, 10, 2);
  m.addCylinder(7.30, 0.02, -2.75, -0.45, 0.075, 0.07, 10, 2);
  m.addBox(-7.42, 0.03, -1.55, 0.07, 0.08, 0.34, 3);
  m.addBox(7.42, 0.03, -1.55, 0.07, 0.08, 0.34, 4);

  // Underwing intake pods with recessed dark inlet ducts.
  m.addBox(-1.42, -0.22, -1.6, 0.43, 0.25, 2.2, 5);
  m.addBox(1.42, -0.22, -1.6, 0.43, 0.25, 2.2, 5);
  m.addBox(-1.42, -0.22, -2.62, 0.33, 0.17, 0.12, 6);
  m.addBox(1.42, -0.22, -2.62, 0.33, 0.17, 0.12, 6);

  // Compact smooth airfoil aft stabilators.
  m.addAirfoilSurface([-1.2, 0.03, 4.8], [-1.15, 0.02, 6.3], [-3.3, 0.0, 6.2], [-3.3, -0.01, 6.9], 0.22, 0.08, [0, 1, 0], 0, 5);
  m.addAirfoilSurface([1.2, 0.03, 4.8], [1.15, 0.02, 6.3], [3.3, 0.0, 6.2], [3.3, -0.01, 6.9], 0.22, 0.08, [0, 1, 0], 0, 5);

  // Tall sculpted airfoil twin tails + cylindrical tip pods.
  m.addAirfoilSurface([-1.04, 0.42, 2.75], [-1.02, 0.42, 6.1], [-1.60, 3.38, 5.4], [-1.60, 3.38, 6.5], 0.28, 0.09, [-0.98, 0.18, 0], 0, 5);
  m.addAirfoilSurface([1.04, 0.42, 2.75], [1.02, 0.42, 6.1], [1.60, 3.38, 5.4], [1.60, 3.38, 6.5], 0.28, 0.09, [0.98, 0.18, 0], 0, 5);
  m.addCylinder(-1.60, 3.39, 5.42, 6.46, 0.055, 0.048, 8, 5);
  m.addCylinder(1.60, 3.39, 5.42, 6.46, 0.055, 0.048, 8, 5);

  // Narrow close-set twin nacelles + smooth gunmetal exhaust shrouds!
  m.addCylinder(-0.74, 0.0, 2.0, 5.68, 0.67, 0.59, 18, 0);
  m.addCylinder(0.74, 0.0, 2.0, 5.68, 0.67, 0.59, 18, 0);
  m.addDetailedNozzle(-0.74, 0.0, 5.56, 6.72, 0.57, 0.44, 18);
  m.addDetailedNozzle(0.74, 0.0, 5.56, 6.72, 0.57, 0.44, 18);
  return m.build();
}

/**
 * ST-10 TITAN — Original heavy twin-boom close-air-support attacker (facing -Z).
 * Armored nose with dark radome & multi-barrel rotary cannon housing, smoked armored canopy
 * over cockpit tub, wide straight high-lift airfoil wings (16.4m span!), twin high-mounted
 * turbofan pods with dark intake hubs & 16-petal exhaust nozzles, and sculpted H-tail fins!
 */
export function buildStrike10Mesh(): ProceduralMesh {
  const m = new MeshBuilder();

  // Armored fuselage tapering cleanly aft into a rounded tailcone!
  m.addSmoothLoft([
    { z: -8.65, rx: 0.22, ryTop: 0.22, ryBot: 0.20, cy: -0.05, matId: 5 },
    { z: -7.5, rx: 0.72, ryTop: 0.58, ryBot: 0.56, cy: 0.0, matId: 5 },
    { z: -7.2, rx: 0.76, ryTop: 0.61, ryBot: 0.58, cy: 0.0, matId: 0 },
    { z: -4.2, rx: 1.08, ryTop: 0.84, ryBot: 0.72, cy: 0.05 },
    { z: 0.2, rx: 1.26, ryTop: 0.88, ryBot: 0.76, cy: 0.05 },
    { z: 3.8, rx: 1.04, ryTop: 0.76, ryBot: 0.64, cy: 0.08 },
    { z: 6.2, rx: 0.66, ryTop: 0.54, ryBot: 0.42, cy: 0.14 },
    { z: 7.05, rx: 0.24, ryTop: 0.22, ryBot: 0.18, cy: 0.18 }, // Smooth tailcone cap!
  ], 18, 0);

  // Clustered multi-barrel 30mm rotary nose cannon under the armored chin!
  m.addCylinder(0, -0.35, -8.9, -8.1, 0.24, 0.28, 12, 5);
  m.addCylinder(0, -0.28, -10.35, -8.6, 0.06, 0.06, 8, 2);
  m.addCylinder(-0.08, -0.40, -10.35, -8.6, 0.06, 0.06, 8, 2);
  m.addCylinder(0.08, -0.40, -10.35, -8.6, 0.06, 0.06, 8, 2);

  // Recessed armored cockpit tub + headrest + smoked glass bubble canopy.
  m.addBox(0, 0.76, -2.9, 0.50, 0.16, 1.8, 6);
  m.addBox(0, 1.12, -2.35, 0.22, 0.28, 0.16, 6);
  m.addBox(0, 0.86, -4.75, 0.34, 0.10, 0.48, 5);
  m.addSmoothLoft([
    { z: -5.4, rx: 0.22, ryTop: 0.20, ryBot: 0.06, cy: 0.76 },
    { z: -3.8, rx: 0.64, ryTop: 0.80, ryBot: 0.08, cy: 0.88 },
    { z: -2.0, rx: 0.62, ryTop: 0.78, ryBot: 0.08, cy: 0.88 },
    { z: -0.4, rx: 0.34, ryTop: 0.40, ryBot: 0.06, cy: 0.82 },
  ], 16, 1);
  m.addBeam([-0.60, 0.86, -3.7], [0, 1.66, -3.65], 0.052, 5);
  m.addBeam([0, 1.66, -3.65], [0.60, 0.86, -3.7], 0.052, 5);

  // WIDE straight smooth airfoil high-lift wings (16.4m span!) + wing-root fillets!
  m.addAirfoilSurface([-1.1, 0.02, -1.0], [-1.1, 0.0, 2.65], [-8.2, 0.02, -0.75], [-8.2, 0.0, 2.25], 0.50, 0.26, [0, 1, 0], 0, 5);
  m.addAirfoilSurface([1.1, 0.02, -1.0], [1.1, 0.0, 2.65], [8.2, 0.02, -0.75], [8.2, 0.0, 2.25], 0.50, 0.26, [0, 1, 0], 0, 5);
  m.addAirfoilSurface([-1.05, 0.05, -1.15], [-1.05, 0.04, 2.85], [-2.1, 0.04, -0.95], [-2.1, 0.02, 2.6], 0.68, 0.44, [0, 1, 0], 0);
  m.addAirfoilSurface([1.05, 0.05, -1.15], [1.05, 0.04, 2.85], [2.1, 0.04, -0.95], [2.1, 0.02, 2.6], 0.68, 0.44, [0, 1, 0], 0);

  // Streamlined cylindrical wingtip nav pods & strobes.
  m.addCylinder(-8.26, 0.02, -0.55, 2.15, 0.14, 0.12, 10, 5);
  m.addCylinder(8.26, 0.02, -0.55, 2.15, 0.14, 0.12, 10, 5);
  m.addBox(-8.40, 0.04, 0.75, 0.08, 0.10, 0.36, 3);
  m.addBox(8.40, 0.04, 0.75, 0.08, 0.10, 0.36, 4);

  // 6 streamlined underwing ordnance pylons.
  for (const px of [-2.8, -4.6, -6.3, 2.8, 4.6, 6.3]) {
    m.addAirfoilSurface([px, -0.18, 0.0], [px, -0.18, 1.9], [px, -0.46, 0.25], [px, -0.46, 1.85], 0.16, 0.10, [1, 0, 0], 5);
  }

  // Twin MASSIVE high-mounted dorsal turbofan pods with curved fairing pylons, dark ducts & smooth shrouds!
  for (const ex of [-1.85, 1.85]) {
    const sgn = Math.sign(ex);
    m.addAirfoilSurface([sgn * 0.88, 0.50, 1.95], [sgn * 0.88, 0.50, 4.15], [ex * 0.92, 1.06, 2.15], [ex * 0.92, 1.06, 4.1], 0.28, 0.22, [0, 1, 0], 5);
    m.addCylinder(ex, 1.32, 1.48, 5.45, 0.92, 0.85, 20, 0);
    m.addCylinder(ex, 1.32, 1.24, 1.54, 0.82, 0.92, 20, 2);
    m.addCylinder(ex, 1.32, 1.32, 2.35, 0.76, 0.72, 16, 6);
    m.addCylinder(ex, 1.32, 1.58, 2.10, 0.04, 0.24, 10, 2);
    m.addDetailedNozzle(ex, 1.32, 5.38, 6.26, 0.82, 0.62, 20);
  }

  // Wide straight smooth airfoil horizontal H-tail stabilizer + blended joint pods!
  m.addAirfoilSurface([-0.45, 0.22, 4.88], [-0.45, 0.20, 6.76], [-4.45, 0.22, 4.95], [-4.45, 0.20, 6.85], 0.30, 0.22, [0, 1, 0], 0, 5);
  m.addAirfoilSurface([0.45, 0.22, 4.88], [0.45, 0.20, 6.76], [4.45, 0.22, 4.95], [4.45, 0.20, 6.85], 0.30, 0.22, [0, 1, 0], 0, 5);

  // Sculpted tapered smooth airfoil twin upright H-tail vertical fins + cylindrical tip fairings!
  m.addAirfoilSurface([-4.45, 0.14, 4.9], [-4.45, 0.14, 6.95], [-4.45, 3.08, 5.35], [-4.45, 3.08, 6.75], 0.30, 0.12, [-1, 0, 0], 0, 5);
  m.addAirfoilSurface([4.45, 0.14, 4.9], [4.45, 0.14, 6.95], [4.45, 3.08, 5.35], [4.45, 3.08, 6.75], 0.30, 0.12, [1, 0, 0], 0, 5);
  m.addCylinder(-4.45, 3.09, 5.38, 6.72, 0.065, 0.055, 8, 5);
  m.addCylinder(4.45, 3.09, 5.38, 6.72, 0.065, 0.055, 8, 5);
  return m.build();
}

/** Unit box centered on X/Z, resting on Y in [0, 1] for instanced WFC airbase buildings. */
export function buildUnitBuildingBox(): ProceduralMesh {
  const m = new MeshBuilder();
  m.addQuad([-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 1, 0.5], [-0.5, 1, 0.5], 0);
  m.addQuad([0.5, 0, -0.5], [-0.5, 0, -0.5], [-0.5, 1, -0.5], [0.5, 1, -0.5], 0);
  m.addQuad([0.5, 0, 0.5], [0.5, 0, -0.5], [0.5, 1, -0.5], [0.5, 1, 0.5], 0);
  m.addQuad([-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.5, 1, 0.5], [-0.5, 1, -0.5], 0);
  m.addQuad([-0.5, 1, 0.5], [0.5, 1, 0.5], [0.5, 1, -0.5], [-0.5, 1, -0.5], 1);
  return m.build();
}

/** Stylized 3-tier alpine pine conifer tree (origin at trunk base Y=0, height ~1.0 unit). */
export function buildAlpineTreeMesh(): ProceduralMesh {
  const trunk = new MeshBuilder();
  for (let i = 0; i < 6; i++) {
    const a0 = (i / 6) * Math.PI * 2;
    const a1 = ((i + 1) / 6) * Math.PI * 2;
    trunk.addQuad(
      [Math.cos(a0) * 0.07, 0, Math.sin(a0) * 0.07],
      [Math.cos(a1) * 0.07, 0, Math.sin(a1) * 0.07],
      [Math.cos(a1) * 0.05, 0.28, Math.sin(a1) * 0.05],
      [Math.cos(a0) * 0.05, 0.28, Math.sin(a0) * 0.05],
      0,
    );
  }
  const addWhorl = (yBot: number, yTop: number, rad: number, matId: number) => {
    const segs = 7;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      trunk.addTri(
        [0, yTop, 0],
        [Math.cos(a1) * rad, yBot, Math.sin(a1) * rad],
        [Math.cos(a0) * rad, yBot, Math.sin(a0) * rad],
        matId,
      );
    }
  };
  addWhorl(0.22, 0.62, 0.42, 1);
  addWhorl(0.45, 0.82, 0.34, 1);
  addWhorl(0.66, 1.0, 0.24, 2);
  return trunk.build();
}

/** Faceted coastal rock boulder (unit scale, resting slightly below Y=0) for instanced shorelines. */
export function buildBoulderMesh(): ProceduralMesh {
  const m = new MeshBuilder();
  const rings = 3;
  const segs = 7;
  const pt = (r: number, s: number): [number, number, number] => {
    const phi = -0.3 + (r / rings) * (Math.PI * 0.72);
    const theta = (s / segs) * Math.PI * 2;
    const bump = 0.78 + 0.34 * Math.abs(Math.sin(theta * 2.7 + r * 1.9));
    return [
      Math.cos(theta) * Math.cos(phi) * bump,
      Math.sin(phi) * 0.75 * bump,
      Math.sin(theta) * Math.cos(phi) * bump,
    ];
  };
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      m.addQuad(pt(r, s), pt(r, s + 1), pt(r + 1, s + 1), pt(r + 1, s), 0);
    }
  }
  return m.build();
}

/** Smooth faceted cumulus cloud puff mesh (unit radius, flattened underside). */
export function buildCloudPuffMesh(): ProceduralMesh {
  const m = new MeshBuilder();
  const rings = 5;
  const segs = 10;
  for (let r = 0; r < rings; r++) {
    const p0 = ((r / rings) - 0.5) * Math.PI;
    const p1 = (((r + 1) / rings) - 0.5) * Math.PI;
    for (let s = 0; s < segs; s++) {
      const t0 = (s / segs) * Math.PI * 2;
      const t1 = ((s + 1) / segs) * Math.PI * 2;
      const pt = (p: number, t: number): [number, number, number] => {
        const y = Math.sin(p) * (p < 0 ? 0.42 : 0.72);
        const rad = Math.cos(p);
        return [Math.cos(t) * rad, y, Math.sin(t) * rad];
      };
      m.addQuad(pt(p0, t0), pt(p0, t1), pt(p1, t1), pt(p1, t0), 0);
    }
  }
  return m.build();
}

/** Hexagonal glowing sky-gate ring (radius 1.0 in XY plane). */
export function buildRingGateMesh(segments = 24, tubeR = 0.065): ProceduralMesh {
  const m = new MeshBuilder();
  const sides = 6;
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    for (let j = 0; j < sides; j++) {
      const b0 = (j / sides) * Math.PI * 2;
      const b1 = ((j + 1) / sides) * Math.PI * 2;
      const pt = (a: number, b: number): [number, number, number] => {
        const rr = 1.0 + Math.cos(b) * tubeR;
        return [Math.cos(a) * rr, Math.sin(a) * rr, Math.sin(b) * tubeR];
      };
      m.addQuad(pt(a0, b0), pt(a1, b0), pt(a1, b1), pt(a0, b1), 0);
    }
  }
  return m.build();
}

/** Centered unit billboard quad [-0.5, 0.5] in XY plane for particles, tracers, lights. */
export function buildBillboardQuad(): ProceduralMesh {
  const m = new MeshBuilder();
  m.addQuad([-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0], 0);
  return m.build();
}

export function buildVfxConeMesh(
  segments = 24, zStart = 0, zEnd = 1, rStart = 1, rEnd = 0.1,
): ProceduralMesh {
  const verts: number[] = [];
  const inds: number[] = [];
  const rings = 4;
  for (let r = 0; r <= rings; r++) {
    const v = r / rings;
    const z = zStart + (zEnd - zStart) * v;
    const rad = rStart + (rEnd - rStart) * v;
    for (let s = 0; s <= segments; s++) {
      const u = s / segments;
      const a = u * Math.PI * 2;
      const nx = Math.cos(a);
      const ny = Math.sin(a);
      verts.push(nx * rad, ny * rad, z, nx, ny, 0, u, v, 0);
    }
  }
  const stride = segments + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const i00 = r * stride + s;
      inds.push(i00, i00 + 1, i00 + stride, i00 + 1, i00 + stride + 1, i00 + stride);
    }
  }
  return { vertices: new Float32Array(verts), indices: new Uint32Array(inds), floatStride: 9 };
}

export const WINGTIP_LEFT_BODY: readonly [number, number, number] = [-6.65, 0.0, 4.92];
export const WINGTIP_RIGHT_BODY: readonly [number, number, number] = [6.65, 0.0, 4.92];

export interface AircraftVfxAnchor {
  readonly wingtipLeft: readonly [number, number, number];
  readonly wingtipRight: readonly [number, number, number];
  readonly nozzleLeft: readonly [number, number, number];
  readonly nozzleRight: readonly [number, number, number];
  readonly nozzleRadiusScale: number;
  readonly vaporScale: number;
}

/**
 * Exact body-space wingtip vortex and engine exhaust anchors per aircraft class:
 * 0 = AF-22 KESTREL, 1 = VF-47 DAGGER (forward-swept), 2 = ST-10 TITAN (dorsal turbofans).
 */
export const AIRCRAFT_VFX_ANCHORS: readonly AircraftVfxAnchor[] = [
  {
    wingtipLeft: [-6.65, 0.06, 4.92],
    wingtipRight: [6.65, 0.06, 4.92],
    nozzleLeft: [-0.86, 0.0, 6.55],
    nozzleRight: [0.86, 0.0, 6.55],
    nozzleRadiusScale: 1.0,
    vaporScale: 1.0,
  },
  {
    wingtipLeft: [-7.28, 0.08, -1.55],
    wingtipRight: [7.28, 0.08, -1.55],
    nozzleLeft: [-0.74, 0.0, 6.65],
    nozzleRight: [0.74, 0.0, 6.65],
    nozzleRadiusScale: 0.88,
    vaporScale: 0.92,
  },
  {
    wingtipLeft: [-8.22, 0.16, 0.75],
    wingtipRight: [8.22, 0.16, 0.75],
    nozzleLeft: [-1.85, 1.32, 6.18],
    nozzleRight: [1.85, 1.32, 6.18],
    nozzleRadiusScale: 1.28,
    vaporScale: 1.22,
  },
];

/**
 * Detailed procedural Supercarriers (~240 m long, facing -Z, waterline Y=0).
 * Features flared clipper bow, sponsons, canted flight deck, multi-tier island with
 * bridge wings, jet blast deflectors, mast yardarms, and 3 parked deck aircraft silhouettes!
 * materialId: 0 = dark armored steel hull, 1 = 512px marked flight deck, 2 = island superstructure.
 */
export function buildCarrierMesh(): ProceduralMesh {
  const m = new MeshBuilder();
  // Flared lower armored hull tapering cleanly to clipper bow.
  m.addSolidSlab(
    [-23, 14, -104], [23, 14, -104], [27, 14, 106], [-27, 14, 106],
    [-9, -2, -122], [9, -2, -122], [20, -2, 104], [-20, -2, 104],
    0,
  );
  // Broad angled flight deck overhang + port/starboard sponson galleries.
  m.addSolidSlab(
    [-33, 16.2, -112], [30, 16.2, -112], [34, 16.2, 114], [-32, 16.2, 114],
    [-24, 13.6, -106], [24, 13.6, -106], [28, 13.6, 108], [-25, 13.6, 108],
    1,
  );
  // Side defensive weapon sponsons.
  m.addBox(-30, 13.2, -74, 4.5, 2.2, 8.5, 0);
  m.addBox(30, 13.2, 82, 4.5, 2.2, 8.5, 0);
  m.addBox(-31, 13.2, 86, 4.0, 2.0, 7.0, 0);

  // Starboard multi-tier command island + cantilevered bridge wings!
  m.addSolidSlab(
    [18.5, 31, -24], [26.5, 31, -24], [26.5, 31, 24], [18.5, 31, 24],
    [17, 16, -28], [27.5, 16, -28], [27.5, 16, 28], [17, 16, 28],
    2,
  );
  // Overhanging navigation bridge wing deck.
  m.addBox(22.5, 32.5, -10, 7.5, 2.2, 8.5, 2);
  // Upper radar mast tower + yardarms.
  m.addSolidSlab(
    [20.5, 45, -7], [24.5, 45, -7], [24.5, 45, 5], [20.5, 45, 5],
    [19, 34, -10], [26, 34, -10], [26, 34, 8], [19, 34, 8],
    2,
  );
  m.addBeam([22.5, 45, -1], [22.5, 56, -1], 0.85, 2);
  m.addBeam([16.5, 50, -1], [28.5, 50, -1], 0.45, 2);

  // Jet Blast Deflectors behind bow catapult positions.
  m.addSolidSlab(
    [-16, 18.6, -42], [-8, 18.6, -42], [-8, 16.2, -38], [-16, 16.2, -38],
    [-16, 16.2, -42], [-8, 16.2, -42], [-8, 16.2, -38], [-16, 16.2, -38],
    2,
  );
  m.addSolidSlab(
    [2, 18.6, -42], [10, 18.6, -42], [10, 16.2, -38], [2, 16.2, -38],
    [2, 16.2, -42], [10, 16.2, -42], [10, 16.2, -38], [2, 16.2, -38],
    2,
  );

  // 3 tiny parked deck fighter silhouettes on starboard bow/stern apron for massive visual scale!
  for (const [px, pz] of [[-21, -78], [21, 56], [21, 78]] as const) {
    m.addBox(px, 17.5, pz, 1.3, 0.9, 6.2, 2);
    m.addBox(px, 17.3, pz + 1.2, 5.2, 0.25, 2.2, 2);
    m.addBox(px - 1.2, 18.6, pz + 4.4, 0.25, 1.4, 1.5, 0);
    m.addBox(px + 1.2, 18.6, pz + 4.4, 0.25, 1.4, 1.5, 0);
  }
  return m.build();
}

/**
 * Detailed stealth guided-missile Destroyer (~145 m long, facing -Z, waterline Y=0).
 * Razor clipper bow, phased-array angled bridge superstructure, forward 5-inch gun turret
 * with barrel, VLS launch deck pad, aft helipad, twin funnels, and lattice mast!
 */
export function buildDestroyerMesh(): ProceduralMesh {
  const m = new MeshBuilder();
  // Razor-sharp flared stealth hull.
  m.addSolidSlab(
    [-8.8, 8.6, -54], [8.8, 8.6, -54], [11.8, 8.6, 62], [-11.8, 8.6, 62],
    [0, -2, -78], [0, -2, -78], [9.2, -2, 60], [-9.2, -2, 60],
    0,
  );
  // Forward VLS vertical missile launcher deck pad.
  m.addBox(0, 9.2, -30, 5.4, 0.7, 6.5, 2);
  // Forward 5-inch gun turret + angled barrel!
  m.addSolidSlab(
    [-2.8, 12.2, -45], [2.8, 12.2, -45], [3.2, 12.2, -38], [-3.2, 12.2, -38],
    [-3.6, 8.6, -47], [3.6, 8.6, -47], [4.0, 8.6, -36], [-4.0, 8.6, -36],
    2,
  );
  m.addBeam([0, 10.6, -44], [0, 12.0, -54], 0.35, 0);

  // Angled phased-array bridge superstructure.
  m.addSolidSlab(
    [-6.6, 19.5, -23], [6.6, 19.5, -23], [7.8, 19.5, 19], [-7.8, 19.5, 19],
    [-8.4, 8.6, -27], [8.4, 8.6, -27], [9.2, 8.6, 23], [-9.2, 8.6, 23],
    2,
  );
  // Upper mast tower + yardarms.
  m.addSolidSlab(
    [-3.5, 31, -13], [3.5, 31, -13], [4.2, 31, -3], [-4.2, 31, -3],
    [-5.0, 19.5, -16], [5.0, 19.5, -16], [5.6, 19.5, -1], [-5.6, 19.5, -1],
    2,
  );
  m.addBeam([0, 31, -8], [0, 41, -7], 0.55, 2);
  m.addBeam([-6.5, 36, -7.5], [6.5, 36, -7.5], 0.32, 2);

  // Twin stealth angled exhaust funnels & aft hangar bay.
  m.addSolidSlab(
    [-4.5, 25.5, 12], [4.5, 25.5, 12], [5.2, 25.5, 26], [-5.2, 25.5, 26],
    [-5.5, 8.6, 10], [5.5, 8.6, 10], [6.2, 8.6, 29], [-6.2, 8.6, 29],
    2,
  );
  m.addBox(0, 26.2, 19, 3.2, 1.0, 5.2, 0);
  // Aft helipad deck plate.
  m.addBox(0, 9.0, 46, 9.8, 0.5, 14.0, 1);
  return m.build();
}

/**
 * Detailed offshore Oil-Rig / Radar Platform (~60 m wide, waterline Y=0).
 * Cross-braced lattice steel legs, dual platform decks, storage tanks, lattice derrick,
 * cantilevered crane boom, and flare stack!
 */
export function buildOilRigMesh(): ProceduralMesh {
  const m = new MeshBuilder();
  const legPts: readonly [number, number][] = [[-21, -21], [21, -21], [21, 21], [-21, 21]];
  for (const [lx, lz] of legPts) {
    m.addBeam([lx * 1.1, -2, lz * 1.1], [lx, 28, lz], 3.2, 0);
  }
  // Cross-bracing X-struts between platform legs!
  for (const side of [-21, 21]) {
    m.addBeam([side, 4, -21], [side, 24, 21], 0.85, 0);
    m.addBeam([side, 24, -21], [side, 4, 21], 0.85, 0);
    m.addBeam([-21, 4, side], [21, 24, side], 0.85, 0);
    m.addBeam([21, 4, side], [-21, 24, side], 0.85, 0);
  }
  // Dual platform decks.
  m.addBox(0, 29, 0, 29, 3.2, 29, 2);
  m.addBox(-12, 35, 12, 11, 2.8, 11, 2);
  // Cylindrical storage silos.
  m.addCylinder(14, 38, -22, -10, 5.2, 5.2, 10, 0);
  m.addCylinder(14, 38, -4, 8, 5.2, 5.2, 10, 0);

  // Lattice steel derrick tower spire (4 tapered corner beams + cross rings).
  const baseR = 10.5; const topR = 3.2; const y0 = 32; const y1 = 80;
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    m.addBeam([sx * baseR, y0, sz * baseR], [sx * topR, y1, sz * topR], 0.8, 1);
  }
  for (let tier = 1; tier <= 3; tier++) {
    const t = tier / 4;
    const r = baseR + (topR - baseR) * t;
    const y = y0 + (y1 - y0) * t;
    m.addBeam([-r, y, -r], [r, y, -r], 0.55, 1);
    m.addBeam([r, y, -r], [r, y, r], 0.55, 1);
    m.addBeam([r, y, r], [-r, y, r], 0.55, 1);
    m.addBeam([-r, y, r], [-r, y, -r], 0.55, 1);
  }
  // Cantilevered deck crane boom & flare stack pipe.
  m.addBeam([-22, 33, -18], [-44, 58, -32], 0.85, 1);
  m.addBeam([24, 32, 22], [44, 66, 38], 0.65, 0);
  // Helipad pad cantilever.
  m.addBox(-34, 34, 16, 9, 0.8, 9, 1);
  return m.build();
}

/** Spinning naval radar bar dish (unit width along X, mounted on mast top). */
export function buildRadarDishMesh(): ProceduralMesh {
  const m = new MeshBuilder();
  m.addBox(0, 0, 0, 6.5, 1.1, 0.6, 2);
  m.addBox(0, -1.3, 0, 0.8, 1.1, 0.8, 0);
  return m.build();
}

/** Flat V-shaped white foam wake behind moving warships (in XZ plane, trailing +Z). */
export function buildShipWakeMesh(): ProceduralMesh {
  const m = new MeshBuilder();
  m.addQuad([-16, 0.8, 0], [16, 0.8, 0], [44, 0.8, 260], [-44, 0.8, 260], 0);
  return m.build();
}
