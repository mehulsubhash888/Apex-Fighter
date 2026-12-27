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

  public addDoubleQuad(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
    materialId: number,
  ): void {
    this.addQuad(a, b, c, d, materialId);
    this.addQuad(d, c, b, a, materialId);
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
 * Procedural fighter jet facing -Z (RH Y-up, meters).
 * materialId: 0 = titanium/slate airframe, 1 = glossy tinted canopy, 2 = dark exhaust nozzle.
 */
export function buildFighterJetMesh(): ProceduralMesh {
  const m = new MeshBuilder();
  const nose: [number, number, number] = [0, 0.05, -8.2];
  const midTop: [number, number, number] = [0, 0.72, -1.6];
  const midBot: [number, number, number] = [0, -0.58, -1.6];
  const midL: [number, number, number] = [-1.45, 0.0, -1.4];
  const midR: [number, number, number] = [1.45, 0.0, -1.4];
  const aftTop: [number, number, number] = [0, 0.56, 5.4];
  const aftBot: [number, number, number] = [0, -0.42, 5.4];
  const aftL: [number, number, number] = [-1.25, 0.0, 5.6];
  const aftR: [number, number, number] = [1.25, 0.0, 5.6];

  // Forward fuselage cone.
  m.addTri(nose, midR, midTop, 0);
  m.addTri(nose, midTop, midL, 0);
  m.addTri(nose, midL, midBot, 0);
  m.addTri(nose, midBot, midR, 0);

  // Mid-to-aft fuselage diamond.
  m.addQuad(midTop, midR, aftR, aftTop, 0);
  m.addQuad(midL, midTop, aftTop, aftL, 0);
  m.addQuad(midBot, midL, aftL, aftBot, 0);
  m.addQuad(midR, midBot, aftBot, aftR, 0);
  m.addQuad(aftTop, aftR, aftBot, aftL, 2);

  // Bubble canopy (materialId = 1 for reflective IBL glazing).
  const cFront: [number, number, number] = [0, 0.55, -4.6];
  const cTop: [number, number, number] = [0, 1.32, -2.0];
  const cBack: [number, number, number] = [0, 0.65, 0.4];
  const cL: [number, number, number] = [-0.62, 0.42, -2.0];
  const cR: [number, number, number] = [0.62, 0.42, -2.0];
  m.addTri(cFront, cR, cTop, 1);
  m.addTri(cFront, cTop, cL, 1);
  m.addTri(cBack, cTop, cR, 1);
  m.addTri(cBack, cL, cTop, 1);

  // Swept main delta wings (wingtips sit at ±5.8 m, z=+3.8 m matching wingtip vortex anchors).
  m.addDoubleQuad(
    [-1.35, 0.0, -1.2],
    [-5.8, -0.05, 3.8],
    [-5.8, -0.05, 4.9],
    [-1.2, 0.0, 4.6],
    0,
  );
  m.addDoubleQuad(
    [1.35, 0.0, -1.2],
    [1.2, 0.0, 4.6],
    [5.8, -0.05, 4.9],
    [5.8, -0.05, 3.8],
    0,
  );

  // Rear horizontal stabilizers.
  m.addDoubleQuad(
    [-1.15, 0.02, 4.3],
    [-3.15, 0.0, 5.9],
    [-3.15, 0.0, 6.6],
    [-1.15, 0.02, 5.8],
    0,
  );
  m.addDoubleQuad(
    [1.15, 0.02, 4.3],
    [1.15, 0.02, 5.8],
    [3.15, 0.0, 6.6],
    [3.15, 0.0, 5.9],
    0,
  );

  // Twin canted vertical stabilizers.
  m.addDoubleQuad(
    [-0.95, 0.35, 2.8],
    [-1.75, 2.55, 5.1],
    [-1.75, 2.55, 6.2],
    [-0.95, 0.35, 5.6],
    0,
  );
  m.addDoubleQuad(
    [0.95, 0.35, 2.8],
    [0.95, 0.35, 5.6],
    [1.75, 2.55, 6.2],
    [1.75, 2.55, 5.1],
    0,
  );

  // Exhaust nozzle shroud ring.
  const nSegs = 12;
  const rOut = 0.68;
  const z0 = 5.4;
  const z1 = 6.35;
  for (let i = 0; i < nSegs; i++) {
    const a0 = (i / nSegs) * Math.PI * 2;
    const a1 = ((i + 1) / nSegs) * Math.PI * 2;
    m.addDoubleQuad(
      [Math.cos(a0) * rOut, Math.sin(a0) * rOut, z0],
      [Math.cos(a1) * rOut, Math.sin(a1) * rOut, z0],
      [Math.cos(a1) * (rOut * 0.86), Math.sin(a1) * (rOut * 0.86), z1],
      [Math.cos(a0) * (rOut * 0.86), Math.sin(a0) * (rOut * 0.86), z1],
      2,
    );
  }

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
  // Side facades (materialId = 0 -> Interior Mapping eligible).
  m.addQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0); // +Z
  m.addQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0); // -Z
  m.addQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 0); // +X
  m.addQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], 0); // -X
  // Roof (materialId = 1 -> solid roof, no windows).
  m.addQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 1); // +Y
  return m.build();
}

/**
 * Open cone mesh pointing back along +Z from nozzle (z=0..1, radius tapering).
 * Used for both Shock Diamonds exhaust plume and transonic Prandtl-Glauert Vapor Cone.
 */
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

export const WINGTIP_LEFT_BODY: readonly [number, number, number] = [-5.8, -0.05, 4.35];
export const WINGTIP_RIGHT_BODY: readonly [number, number, number] = [5.8, -0.05, 4.35];
