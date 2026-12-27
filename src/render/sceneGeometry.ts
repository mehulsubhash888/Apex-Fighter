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
  ): void {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len > 1e-6) {
      nx /= len;
      ny /= len;
      nz /= len;
    } else {
      nx = 0;
      ny = 1;
      nz = 0;
    }
    const base = this.v.length / 9;
    this.v.push(
      a[0], a[1], a[2], nx, ny, nz, 0, 0, materialId,
      b[0], b[1], b[2], nx, ny, nz, 1, 0, materialId,
      c[0], c[1], c[2], nx, ny, nz, 0.5, 1, materialId,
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
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = d[0] - a[0];
    const vy = d[1] - a[1];
    const vz = d[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len > 1e-6) {
      nx /= len;
      ny /= len;
      nz /= len;
    } else {
      nx = 0;
      ny = 1;
      nz = 0;
    }
    const base = this.v.length / 9;
    this.v.push(
      a[0], a[1], a[2], nx, ny, nz, 0, 0, materialId,
      b[0], b[1], b[2], nx, ny, nz, 1, 0, materialId,
      c[0], c[1], c[2], nx, ny, nz, 1, 1, materialId,
      d[0], d[1], d[2], nx, ny, nz, 0, 1, materialId,
    );
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Closed solid slab between top quad and bottom quad (guaranteeing visible thickness from all angles). */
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
    this.addQuad(t0, t1, t2, t3, materialId); // top
    this.addQuad(b3, b2, b1, b0, materialId); // bottom
    this.addQuad(t0, b0, b1, t1, materialId); // side 0
    this.addQuad(t1, b1, b2, t2, materialId); // side 1
    this.addQuad(t2, b2, b3, t3, materialId); // side 2
    this.addQuad(t3, b3, b0, t0, materialId); // side 3
  }

  public addCylinder(
    cx: number,
    cy: number,
    z0: number,
    z1: number,
    r0: number,
    r1: number,
    segments: number,
    materialId: number,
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
    return {
      vertices: new Float32Array(this.v),
      indices: new Uint32Array(this.idx),
      floatStride: 9,
    };
  }
}

/**
 * Volumetric twin-engine stealth fighter jet facing -Z (RH Y-up, meters).
 * Thick solid airfoil wings, twin intakes, twin canted tails, twin nozzles, raised canopy.
 * materialId: 0 = slate stealth airframe, 1 = glossy gold canopy (IBL), 2 = dark titanium nozzle.
 */
export function buildFighterJetMesh(): ProceduralMesh {
  const m = new MeshBuilder();
  const nose: [number, number, number] = [0, 0.08, -8.8];
  const fTop: [number, number, number] = [0, 0.85, -1.6];
  const fBot: [number, number, number] = [0, -0.62, -1.6];
  const fL: [number, number, number] = [-2.05, 0.06, -1.5];
  const fR: [number, number, number] = [2.05, 0.06, -1.5];
  const aTop: [number, number, number] = [0, 0.72, 5.4];
  const aBot: [number, number, number] = [0, -0.52, 5.4];
  const aL: [number, number, number] = [-1.85, 0.08, 5.6];
  const aR: [number, number, number] = [1.85, 0.08, 5.6];

  // Forward chine fuselage.
  m.addTri(nose, fR, fTop, 0);
  m.addTri(nose, fTop, fL, 0);
  m.addTri(nose, fL, fBot, 0);
  m.addTri(nose, fBot, fR, 0);

  // Mid-to-aft twin-intake fuselage body.
  m.addQuad(fTop, fR, aR, aTop, 0);
  m.addQuad(fL, fTop, aTop, aL, 0);
  m.addQuad(fBot, fL, aL, aBot, 0);
  m.addQuad(fR, fBot, aBot, aR, 0);
  m.addQuad(aTop, aR, aBot, aL, 2);

  // Raised bubble canopy (materialId = 1 -> glossy gold-tinted IBL glazing).
  const cFront: [number, number, number] = [0, 0.65, -5.0];
  const cTop: [number, number, number] = [0, 1.56, -2.0];
  const cBack: [number, number, number] = [0, 0.75, 0.9];
  const cL: [number, number, number] = [-0.74, 0.48, -2.0];
  const cR: [number, number, number] = [0.74, 0.48, -2.0];
  m.addTri(cFront, cR, cTop, 1);
  m.addTri(cFront, cTop, cL, 1);
  m.addTri(cBack, cTop, cR, 1);
  m.addTri(cBack, cL, cTop, 1);

  // Solid volumetric main swept delta wings (0.34 m root thickness -> 0.12 m tip thickness).
  m.addSolidSlab(
    [-1.75, 0.22, -1.5], [-6.25, 0.08, 3.6], [-6.25, 0.06, 4.95], [-1.65, 0.20, 4.8],
    [-1.75, -0.14, -1.5], [-6.25, -0.06, 3.6], [-6.25, -0.06, 4.95], [-1.65, -0.14, 4.8],
    0,
  );
  m.addSolidSlab(
    [1.75, 0.22, -1.5], [1.65, 0.20, 4.8], [6.25, 0.06, 4.95], [6.25, 0.08, 3.6],
    [1.75, -0.14, -1.5], [1.65, -0.14, 4.8], [6.25, -0.06, 4.95], [6.25, -0.06, 3.6],
    0,
  );

  // Solid rear horizontal stabilators.
  m.addSolidSlab(
    [-1.45, 0.16, 4.5], [-3.85, 0.06, 6.2], [-3.85, 0.04, 7.0], [-1.4, 0.14, 6.2],
    [-1.45, -0.1, 4.5], [-3.85, -0.06, 6.2], [-3.85, -0.06, 7.0], [-1.4, -0.1, 6.2],
    0,
  );
  m.addSolidSlab(
    [1.45, 0.16, 4.5], [1.4, 0.14, 6.2], [3.85, 0.04, 7.0], [3.85, 0.06, 6.2],
    [1.45, -0.1, 4.5], [1.4, -0.1, 6.2], [3.85, -0.06, 7.0], [3.85, -0.06, 6.2],
    0,
  );

  // Solid twin canted vertical stabilizers (distinct stealth silhouette from behind!).
  m.addSolidSlab(
    [-1.25, 0.42, 2.7], [-2.2, 2.75, 5.2], [-2.2, 2.75, 6.45], [-1.25, 0.42, 5.8],
    [-0.95, 0.42, 2.7], [-1.92, 2.75, 5.2], [-1.92, 2.75, 6.45], [-0.95, 0.42, 5.8],
    0,
  );
  m.addSolidSlab(
    [0.95, 0.42, 2.7], [1.92, 2.75, 5.2], [1.92, 2.75, 6.45], [0.95, 0.42, 5.8],
    [1.25, 0.42, 2.7], [2.2, 2.75, 5.2], [2.2, 2.75, 6.45], [1.25, 0.42, 5.8],
    0,
  );

  // Twin engine nacelles + dark exhaust nozzles (x = ±0.82 m).
  m.addCylinder(-0.82, 0.0, 2.0, 5.5, 0.72, 0.68, 12, 0);
  m.addCylinder(0.82, 0.0, 2.0, 5.5, 0.72, 0.68, 12, 0);
  m.addCylinder(-0.82, 0.0, 5.4, 6.45, 0.62, 0.52, 12, 2);
  m.addCylinder(0.82, 0.0, 5.4, 6.45, 0.62, 0.52, 12, 2);

  return m.build();
}

/** Unit box centered on X/Z, resting on Y in [0, 1] for instanced WFC airbase buildings. */
export function buildUnitBuildingBox(): ProceduralMesh {
  const m = new MeshBuilder();
  const x0 = -0.5;
  const x1 = 0.5;
  const y0 = 0.0;
  const y1 = 1.0;
  const z0 = -0.5;
  const z1 = 0.5;
  m.addQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0);
  m.addQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0);
  m.addQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 0);
  m.addQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], 0);
  m.addQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 1);
  return m.build();
}

export function buildVfxConeMesh(
  segments = 24,
  zStart = 0,
  zEnd = 1,
  rStart = 1,
  rEnd = 0.1,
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
      const i10 = i00 + 1;
      const i01 = i00 + stride;
      const i11 = i01 + 1;
      inds.push(i00, i10, i01, i10, i11, i01);
    }
  }
  return {
    vertices: new Float32Array(verts),
    indices: new Uint32Array(inds),
    floatStride: 9,
  };
}

export const WINGTIP_LEFT_BODY: readonly [number, number, number] = [-6.25, 0.0, 4.85];
export const WINGTIP_RIGHT_BODY: readonly [number, number, number] = [6.25, 0.0, 4.85];
