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
      b[0], b[1], b[2], nx, ny, nz, 1, 0, materialId,
      c[0], c[1], c[2], nx, ny, nz, 1, 1, materialId,
      d[0], d[1], d[2], nx, ny, nz, 0, 1, materialId,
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

  public addCylinder(
    cx: number, cy: number, z0: number, z1: number,
    r0: number, r1: number, segments: number, materialId: number,
  ): void {
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      this.addQuad(
        [cx + Math.cos(a0) * r0, cy + Math.sin(a0) * r0, z0],
        [cx + Math.cos(a1) * r0, cy + Math.sin(a1) * r0, z0],
        [cx + Math.cos(a1) * r1, cy + Math.sin(a1) * r1, z1],
        [cx + Math.cos(a0) * r1, cy + Math.sin(a0) * r1, z1],
        materialId,
      );
    }
  }

  public build(): ProceduralMesh {
    return { vertices: new Float32Array(this.v), indices: new Uint32Array(this.idx), floatStride: 9 };
  }
}

/**
 * High-detail volumetric twin-engine stealth fighter facing -Z (RH Y-up, meters).
 * materialId: 0 = textured stealth airframe, 1 = gold reflective IBL canopy,
 * 2 = dark titanium exhaust, 3 = red wingtip nav light, 4 = green wingtip nav light.
 */
export function buildFighterJetMesh(): ProceduralMesh {
  const m = new MeshBuilder();
  const nose: [number, number, number] = [0, 0.08, -9.2];
  const fTop: [number, number, number] = [0, 0.88, -1.8];
  const fBot: [number, number, number] = [0, -0.62, -1.7];
  const fL: [number, number, number] = [-2.15, 0.08, -1.5];
  const fR: [number, number, number] = [2.15, 0.08, -1.5];
  const aTop: [number, number, number] = [0, 0.78, 5.5];
  const aBot: [number, number, number] = [0, -0.52, 5.5];
  const aL: [number, number, number] = [-1.95, 0.08, 5.7];
  const aR: [number, number, number] = [1.95, 0.08, 5.7];

  m.addTri(nose, fR, fTop, 0, [0.5, 0], [1, 0.45], [0.5, 0.45]);
  m.addTri(nose, fTop, fL, 0, [0.5, 0], [0.5, 0.45], [0, 0.45]);
  m.addTri(nose, fL, fBot, 0);
  m.addTri(nose, fBot, fR, 0);

  m.addQuad(fTop, fR, aR, aTop, 0);
  m.addQuad(fL, fTop, aTop, aL, 0);
  m.addQuad(fBot, fL, aL, aBot, 0);
  m.addQuad(fR, fBot, aBot, aR, 0);
  m.addQuad(aTop, aR, aBot, aL, 2);

  // Sculpted side diverterless engine intakes.
  m.addSolidSlab(
    [-2.15, 0.42, -2.5], [-1.35, 0.48, -2.5], [-1.35, 0.48, 2.5], [-2.05, 0.42, 2.5],
    [-2.15, -0.35, -2.5], [-1.35, -0.35, -2.5], [-1.35, -0.35, 2.5], [-2.05, -0.35, 2.5],
    0,
  );
  m.addSolidSlab(
    [1.35, 0.48, -2.5], [2.15, 0.42, -2.5], [2.05, 0.42, 2.5], [1.35, 0.48, 2.5],
    [1.35, -0.35, -2.5], [2.15, -0.35, -2.5], [2.05, -0.35, 2.5], [1.35, -0.35, 2.5],
    0,
  );

  // Multi-faceted bubble canopy (IBL reflective tinted gold glazing).
  const c0: [number, number, number] = [0, 0.65, -5.2];
  const c1: [number, number, number] = [0, 1.62, -2.4];
  const c2: [number, number, number] = [0, 1.48, -0.8];
  const c3: [number, number, number] = [0, 0.78, 1.1];
  const cL1: [number, number, number] = [-0.76, 0.48, -2.4];
  const cR1: [number, number, number] = [0.76, 0.48, -2.4];
  const cL2: [number, number, number] = [-0.66, 0.52, -0.8];
  const cR2: [number, number, number] = [0.66, 0.52, -0.8];
  m.addTri(c0, cR1, c1, 1); m.addTri(c0, c1, cL1, 1);
  m.addQuad(c1, cR1, cR2, c2, 1); m.addQuad(cL1, c1, c2, cL2, 1);
  m.addTri(c3, c2, cR2, 1); m.addTri(c3, cL2, c2, 1);

  // Volumetric swept delta wings + wingtip missile rails.
  m.addSolidSlab(
    [-1.8, 0.24, -1.6], [-6.5, 0.09, 3.6], [-6.5, 0.07, 5.05], [-1.7, 0.22, 4.9],
    [-1.8, -0.14, -1.6], [-6.5, -0.06, 3.6], [-6.5, -0.06, 5.05], [-1.7, -0.14, 4.9],
    0,
  );
  m.addSolidSlab(
    [1.8, 0.24, -1.6], [1.7, 0.22, 4.9], [6.5, 0.07, 5.05], [6.5, 0.09, 3.6],
    [1.8, -0.14, -1.6], [1.7, -0.14, 4.9], [6.5, -0.06, 5.05], [6.5, -0.06, 3.6],
    0,
  );

  // Port (red) and Starboard (green) navigation strobe tips!
  m.addSolidSlab(
    [-6.78, 0.14, 3.5], [-6.48, 0.14, 3.5], [-6.48, 0.14, 5.1], [-6.78, 0.14, 5.1],
    [-6.78, -0.12, 3.5], [-6.48, -0.12, 3.5], [-6.48, -0.12, 5.1], [-6.78, -0.12, 5.1],
    3,
  );
  m.addSolidSlab(
    [6.48, 0.14, 3.5], [6.78, 0.14, 3.5], [6.78, 0.14, 5.1], [6.48, 0.14, 5.1],
    [6.48, -0.12, 3.5], [6.78, -0.12, 3.5], [6.78, -0.12, 5.1], [6.48, -0.12, 5.1],
    4,
  );

  // Horizontal stabilators.
  m.addSolidSlab(
    [-1.45, 0.17, 4.5], [-3.95, 0.07, 6.25], [-3.95, 0.05, 7.1], [-1.4, 0.15, 6.25],
    [-1.45, -0.1, 4.5], [-3.95, -0.06, 6.25], [-3.95, -0.06, 7.1], [-1.4, -0.1, 6.25],
    0,
  );
  m.addSolidSlab(
    [1.45, 0.17, 4.5], [1.4, 0.15, 6.25], [3.95, 0.05, 7.1], [3.95, 0.07, 6.25],
    [1.45, -0.1, 4.5], [1.4, -0.1, 6.25], [3.95, -0.06, 7.1], [3.95, -0.06, 6.25],
    0,
  );

  // Twin canted vertical stabilizers + dorsal beacon tips.
  m.addSolidSlab(
    [-1.3, 0.45, 2.7], [-2.28, 2.85, 5.2], [-2.28, 2.85, 6.5], [-1.3, 0.45, 5.8],
    [-0.96, 0.45, 2.7], [-1.96, 2.85, 5.2], [-1.96, 2.85, 6.5], [-0.96, 0.45, 5.8],
    0,
  );
  m.addSolidSlab(
    [0.96, 0.45, 2.7], [1.96, 2.85, 5.2], [1.96, 2.85, 6.5], [0.96, 0.45, 5.8],
    [1.3, 0.45, 2.7], [2.28, 2.85, 5.2], [2.28, 2.85, 6.5], [1.3, 0.45, 5.8],
    0,
  );

  // Twin engine nacelles + dark titanium nozzles.
  m.addCylinder(-0.84, 0.0, 2.0, 5.55, 0.74, 0.68, 12, 0);
  m.addCylinder(0.84, 0.0, 2.0, 5.55, 0.74, 0.68, 12, 0);
  m.addCylinder(-0.84, 0.0, 5.45, 6.55, 0.64, 0.52, 12, 2);
  m.addCylinder(0.84, 0.0, 5.45, 6.55, 0.64, 0.52, 12, 2);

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
  const m = new MeshBuilder();
  // Dark brown trunk (materialId = 0).
  m.addCylinder(0, 0, 0, 0, 0.05, 0.05, 6, 0); // placeholder bypassed below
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
  void m;
  return trunk.build();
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

export const WINGTIP_LEFT_BODY: readonly [number, number, number] = [-6.5, 0.0, 4.95];
export const WINGTIP_RIGHT_BODY: readonly [number, number, number] = [6.5, 0.0, 4.95];

/**
 * Detailed procedural Aircraft Carrier (~240 m long, facing -Z, waterline Y=0).
 * materialId: 0 = dark steel hull, 1 = flight deck asphalt + stripe tint, 2 = island superstructure.
 */
export function buildCarrierMesh(): ProceduralMesh {
  const m = new MeshBuilder();
  // Main lower armored hull (flared bow to broad stern).
  m.addSolidSlab(
    [-22, 14, -105], [22, 14, -105], [26, 14, 105], [-26, 14, 105],
    [-10, -2, -118], [10, -2, -118], [20, -2, 102], [-20, -2, 102],
    0,
  );
  // Broad angled flight deck overhang.
  m.addSolidSlab(
    [-31, 16, -112], [29, 16, -112], [32, 16, 112], [-30, 16, 112],
    [-24, 13.8, -106], [24, 13.8, -106], [26, 13.8, 106], [-24, 13.8, 106],
    1,
  );
  // Starboard command island superstructure + radar tower.
  m.addSolidSlab(
    [18, 32, -26], [26, 32, -26], [26, 32, 24], [18, 32, 24],
    [17, 16, -28], [27, 16, -28], [27, 16, 28], [17, 16, 28],
    2,
  );
  m.addSolidSlab(
    [20, 45, -8], [24, 45, -8], [24, 45, 4], [20, 45, 4],
    [19, 32, -10], [25, 32, -10], [25, 32, 6], [19, 32, 6],
    2,
  );
  // Radar mast spire.
  m.addCylinder(22, 52, -2, 2, 1.2, 0.4, 8, 2);
  return m.build();
}

/** Sleek naval Destroyer/Cruiser (~145 m long, facing -Z, waterline Y=0). */
export function buildDestroyerMesh(): ProceduralMesh {
  const m = new MeshBuilder();
  // Razor-sharp bow hull.
  m.addSolidSlab(
    [-9, 8.5, -52], [9, 8.5, -52], [11.5, 8.5, 62], [-11.5, 8.5, 62],
    [0, -2, -74], [0, -2, -74], [9, -2, 60], [-9, -2, 60],
    0,
  );
  // Stepped main bridge superstructure.
  m.addSolidSlab(
    [-6.5, 19, -24], [6.5, 19, -24], [7.5, 19, 18], [-7.5, 19, 18],
    [-8, 8.5, -28], [8, 8.5, -28], [9, 8.5, 22], [-9, 8.5, 22],
    2,
  );
  // Forward radar mast & aft smokestack funnel.
  m.addSolidSlab(
    [-3.5, 30, -14], [3.5, 30, -14], [4, 30, -4], [-4, 30, -4],
    [-5, 19, -16], [5, 19, -16], [5.5, 19, -2], [-5.5, 19, -2],
    2,
  );
  m.addSolidSlab(
    [-4.5, 25, 10], [4.5, 25, 10], [5, 25, 26], [-5, 25, 26],
    [-5.5, 8.5, 8], [5.5, 8.5, 8], [6, 8.5, 28], [-6, 8.5, 28],
    2,
  );
  // Bow main gun turret.
  m.addSolidSlab(
    [-3.2, 12.2, -40], [3.2, 12.2, -40], [3.6, 12.2, -32], [-3.6, 12.2, -32],
    [-3.8, 8.5, -42], [3.8, 8.5, -42], [4.2, 8.5, -30], [-4.2, 8.5, -30],
    2,
  );
  return m.build();
}

/** Offshore island / sea Oil-Rig & Radar Platform (~60 m wide, waterline Y=0). */
export function buildOilRigMesh(): ProceduralMesh {
  const m = new MeshBuilder();
  // 4 steel support legs.
  for (const lx of [-20, 20]) {
    for (const lz of [-20, 20]) {
      m.addSolidSlab(
        [lx - 3, 28, lz - 3], [lx + 3, 28, lz - 3], [lx + 3, 28, lz + 3], [lx - 3, 28, lz + 3],
        [lx - 4, -2, lz - 4], [lx + 4, -2, lz - 4], [lx + 4, -2, lz + 4], [lx - 4, -2, lz + 4],
        0,
      );
    }
  }
  // Main deck platform.
  m.addSolidSlab(
    [-28, 34, -28], [28, 34, -28], [28, 34, 28], [-28, 34, 28],
    [-28, 26, -28], [28, 26, -28], [28, 26, 28], [-28, 26, 28],
    2,
  );
  // Derrick tower spire.
  m.addSolidSlab(
    [-4, 78, -4], [4, 78, -4], [4, 78, 4], [-4, 78, 4],
    [-11, 34, -11], [11, 34, -11], [11, 34, 11], [-11, 34, 11],
    1,
  );
  return m.build();
}

/** Flat V-shaped white foam wake behind moving warships (in XZ plane, trailing +Z). */
export function buildShipWakeMesh(): ProceduralMesh {
  const m = new MeshBuilder();
  m.addQuad([-16, 0.8, 0], [16, 0.8, 0], [44, 0.8, 260], [-44, 0.8, 260], 0);
  return m.build();
}
