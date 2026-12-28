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

  /** Smoothly lofted cross-section stations along Z with interpolated vertex normals! */
  public addSmoothLoft(
    stations: readonly { readonly z: number; readonly rx: number; readonly ryTop: number; readonly ryBot: number; readonly cy: number; readonly uOff?: number }[],
    segments: number,
    materialId: number,
  ): void {
    const base = this.v.length / 9;
    const stride = segments + 1;
    for (let s = 0; s < stations.length; s++) {
      const st = stations[s]!;
      const vCoord = s / Math.max(1, stations.length - 1);
      for (let i = 0; i <= segments; i++) {
        const u = i / segments;
        const a = u * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const ry = sa >= 0 ? st.ryTop : st.ryBot;
        const x = ca * st.rx;
        const y = st.cy + sa * ry;
        const len = Math.max(Math.hypot(ca / Math.max(st.rx, 0.05), sa / Math.max(ry, 0.05)), 1e-4);
        const nx = (ca / Math.max(st.rx, 0.05)) / len;
        const ny = (sa / Math.max(ry, 0.05)) / len;
        this.v.push(x, y, st.z, nx, ny, -0.06, u, vCoord, materialId);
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
 * High-detail sculpted 5th-gen twin-engine stealth fighter facing -Z (RH Y-up, meters).
 * Uses smooth lofted curves for fuselage, radome, bubble canopy, twin nacelles,
 * sawtooth nozzle petals, LERX wing roots, and underwing pylons!
 * materialId: 0 = stealth skin (512px normal/seam), 1 = gold IBL canopy,
 * 2 = burnt titanium nozzle / frame, 3 = red port strobe, 4 = green starboard strobe.
 */
export function buildFighterJetMesh(): ProceduralMesh {
  const m = new MeshBuilder();

  // Smooth lofted stealth fuselage from sharp nose radome (-9.6m) to aft tailcone (+5.6m).
  m.addSmoothLoft([
    { z: -9.6, rx: 0.06, ryTop: 0.06, ryBot: 0.06, cy: 0.05 },
    { z: -8.1, rx: 0.42, ryTop: 0.34, ryBot: 0.28, cy: 0.06 },
    { z: -6.2, rx: 0.86, ryTop: 0.60, ryBot: 0.48, cy: 0.10 },
    { z: -4.0, rx: 1.38, ryTop: 0.78, ryBot: 0.56, cy: 0.12 },
    { z: -1.6, rx: 2.28, ryTop: 0.86, ryBot: 0.60, cy: 0.10 },
    { z: 1.2, rx: 2.42, ryTop: 0.84, ryBot: 0.58, cy: 0.10 },
    { z: 4.0, rx: 2.15, ryTop: 0.78, ryBot: 0.54, cy: 0.08 },
    { z: 5.7, rx: 1.75, ryTop: 0.62, ryBot: 0.44, cy: 0.05 },
  ], 14, 0);

  // Dorsal spine fairing & speedbrake housing.
  m.addSmoothLoft([
    { z: -0.6, rx: 0.68, ryTop: 0.48, ryBot: 0.08, cy: 0.82 },
    { z: 2.0, rx: 0.82, ryTop: 0.42, ryBot: 0.08, cy: 0.80 },
    { z: 5.1, rx: 0.42, ryTop: 0.22, ryBot: 0.06, cy: 0.66 },
  ], 8, 0);

  // Swept LERX (Leading-Edge Root Extensions) blending smoothly into diverterless intakes!
  m.addSolidSlab(
    [-1.1, 0.32, -4.6], [-2.55, 0.18, -1.8], [-2.35, 0.22, 2.8], [-1.2, 0.36, 2.8],
    [-1.1, -0.34, -4.6], [-2.42, -0.30, -1.8], [-2.25, -0.32, 2.8], [-1.2, -0.38, 2.8],
    0,
  );
  m.addSolidSlab(
    [1.1, 0.32, -4.6], [1.2, 0.36, 2.8], [2.35, 0.22, 2.8], [2.55, 0.18, -1.8],
    [1.1, -0.34, -4.6], [1.2, -0.38, 2.8], [2.25, -0.32, 2.8], [2.42, -0.30, -1.8],
    0,
  );
  // Dark recessed intake tunnels!
  m.addBox(-1.92, -0.02, -1.95, 0.48, 0.26, 0.22, 2);
  m.addBox(1.92, -0.02, -1.95, 0.48, 0.26, 0.22, 2);

  // Smooth tinted-gold bubble canopy + titanium bow frame arch!
  m.addSmoothLoft([
    { z: -5.3, rx: 0.18, ryTop: 0.16, ryBot: 0.08, cy: 0.66 },
    { z: -4.1, rx: 0.68, ryTop: 0.72, ryBot: 0.10, cy: 0.80 },
    { z: -2.4, rx: 0.78, ryTop: 0.90, ryBot: 0.12, cy: 0.84 },
    { z: -0.9, rx: 0.64, ryTop: 0.72, ryBot: 0.10, cy: 0.82 },
    { z: 0.5, rx: 0.32, ryTop: 0.32, ryBot: 0.08, cy: 0.78 },
  ], 12, 1);
  // Canopy titanium bow seal ring.
  m.addBeam([-0.68, 0.78, -4.05], [0, 1.54, -4.0], 0.055, 2);
  m.addBeam([0, 1.54, -4.0], [0.68, 0.78, -4.05], 0.055, 2);

  // Chamfered swept diamond-delta main wings (thick root -> razor tip).
  m.addSolidSlab(
    [-1.85, 0.28, -1.8], [-6.65, 0.08, 3.35], [-6.65, 0.06, 5.0], [-1.75, 0.22, 4.95],
    [-1.85, -0.18, -1.8], [-6.65, -0.05, 3.35], [-6.65, -0.05, 5.0], [-1.75, -0.18, 4.95],
    0,
  );
  m.addSolidSlab(
    [1.85, 0.28, -1.8], [1.75, 0.22, 4.95], [6.65, 0.06, 5.0], [6.65, 0.08, 3.35],
    [1.85, -0.18, -1.8], [1.75, -0.18, 4.95], [6.65, -0.05, 5.0], [6.65, -0.05, 3.35],
    0,
  );
  // Subtle dark flap/aileron control-surface seam plates.
  m.addSolidSlab(
    [-2.5, 0.21, 4.15], [-5.85, 0.08, 4.6], [-5.85, 0.07, 4.95], [-2.5, 0.19, 4.88],
    [-2.5, -0.10, 4.15], [-5.85, -0.04, 4.6], [-5.85, -0.04, 4.95], [-2.5, -0.10, 4.88],
    2,
  );
  m.addSolidSlab(
    [2.5, 0.21, 4.15], [2.5, 0.19, 4.88], [5.85, 0.07, 4.95], [5.85, 0.08, 4.6],
    [2.5, -0.10, 4.15], [2.5, -0.10, 4.88], [5.85, -0.04, 4.95], [5.85, -0.04, 4.6],
    2,
  );

  // Underwing ordnance pylons (4 hardpoints!).
  for (const px of [-3.2, -4.6, 3.2, 4.6]) {
    const zStart = Math.abs(px) > 4 ? 1.8 : 0.4;
    m.addBox(px, -0.26, zStart + 1.1, 0.09, 0.20, 1.0, 2);
  }

  // Wingtip launch rails + port (red) / starboard (green) navigation strobes.
  m.addBox(-6.68, 0.01, 4.2, 0.11, 0.11, 1.25, 2);
  m.addBox(6.68, 0.01, 4.2, 0.11, 0.11, 1.25, 2);
  m.addBox(-6.82, 0.03, 4.25, 0.09, 0.10, 0.45, 3);
  m.addBox(6.82, 0.03, 4.25, 0.09, 0.10, 0.45, 4);

  // All-moving horizontal stabilators with chamfered leading edge.
  m.addSolidSlab(
    [-1.45, 0.17, 4.5], [-4.15, 0.06, 6.35], [-4.15, 0.04, 7.15], [-1.38, 0.14, 6.32],
    [-1.45, -0.11, 4.5], [-4.15, -0.06, 6.35], [-4.15, -0.06, 7.15], [-1.38, -0.11, 6.32],
    0,
  );
  m.addSolidSlab(
    [1.45, 0.17, 4.5], [1.38, 0.14, 6.32], [4.15, 0.04, 7.15], [4.15, 0.06, 6.35],
    [1.45, -0.11, 4.5], [1.38, -0.11, 6.32], [4.15, -0.06, 7.15], [4.15, -0.06, 6.35],
    0,
  );

  // Twin canted vertical stabilizers + dark rudder caps.
  m.addSolidSlab(
    [-1.28, 0.45, 2.5], [-2.42, 2.95, 5.1], [-2.42, 2.95, 6.6], [-1.25, 0.45, 5.95],
    [-0.95, 0.45, 2.5], [-2.12, 2.95, 5.1], [-2.12, 2.95, 6.6], [-0.92, 0.45, 5.95],
    0,
  );
  m.addSolidSlab(
    [0.95, 0.45, 2.5], [2.12, 2.95, 5.1], [2.12, 2.95, 6.6], [0.92, 0.45, 5.95],
    [1.28, 0.45, 2.5], [2.42, 2.95, 5.1], [2.42, 2.95, 6.6], [1.25, 0.45, 5.95],
    0,
  );
  // Subtle dorsal RWR tip antennae on vertical tails.
  m.addBox(-2.27, 3.0, 5.85, 0.12, 0.08, 0.65, 2);
  m.addBox(2.27, 3.0, 5.85, 0.12, 0.08, 0.65, 2);

  // Sculpted smooth twin engine nacelles + segmented vectoring exhaust nozzle petals!
  m.addCylinder(-0.86, 0.0, 1.8, 5.55, 0.78, 0.70, 16, 0);
  m.addCylinder(0.86, 0.0, 1.8, 5.55, 0.78, 0.70, 16, 0);
  m.addCylinder(-0.86, 0.0, 5.45, 6.62, 0.67, 0.50, 16, 2);
  m.addCylinder(0.86, 0.0, 5.45, 6.62, 0.67, 0.50, 16, 2);
  // Inner exhaust flameholder ring lip.
  m.addCylinder(-0.86, 0.0, 6.45, 6.72, 0.52, 0.44, 12, 2);
  m.addCylinder(0.86, 0.0, 6.45, 6.72, 0.52, 0.44, 12, 2);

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
 * VIPER-47 DAGGER — Original forward-swept high-agility interceptor silhouette (facing -Z).
 * Unmistakable forward-swept main wings, front maneuvering canards, needle radome,
 * sleek high-aspect twin tails, and narrow twin turbofan exhausts!
 */
export function buildViper47Mesh(): ProceduralMesh {
  const m = new MeshBuilder();

  // Longer, slimmer needle-nose interceptor fuselage.
  m.addSmoothLoft([
    { z: -10.8, rx: 0.05, ryTop: 0.05, ryBot: 0.05, cy: 0.04 },
    { z: -8.6, rx: 0.34, ryTop: 0.28, ryBot: 0.24, cy: 0.05 },
    { z: -6.2, rx: 0.72, ryTop: 0.52, ryBot: 0.42, cy: 0.08 },
    { z: -3.4, rx: 1.15, ryTop: 0.68, ryBot: 0.48, cy: 0.10 },
    { z: 0.4, rx: 1.92, ryTop: 0.74, ryBot: 0.52, cy: 0.08 },
    { z: 3.6, rx: 1.88, ryTop: 0.70, ryBot: 0.48, cy: 0.06 },
    { z: 5.9, rx: 1.48, ryTop: 0.54, ryBot: 0.38, cy: 0.04 },
  ], 14, 0);

  // Prominent dorsal ridge fairing.
  m.addSmoothLoft([
    { z: -1.4, rx: 0.56, ryTop: 0.44, ryBot: 0.08, cy: 0.74 },
    { z: 2.2, rx: 0.68, ryTop: 0.38, ryBot: 0.08, cy: 0.72 },
    { z: 5.6, rx: 0.32, ryTop: 0.18, ryBot: 0.05, cy: 0.58 },
  ], 8, 0);

  // Sleek tinted-gold canopy + titanium arch.
  m.addSmoothLoft([
    { z: -5.8, rx: 0.16, ryTop: 0.14, ryBot: 0.06, cy: 0.58 },
    { z: -4.2, rx: 0.62, ryTop: 0.68, ryBot: 0.08, cy: 0.72 },
    { z: -2.4, rx: 0.68, ryTop: 0.80, ryBot: 0.10, cy: 0.74 },
    { z: -0.6, rx: 0.48, ryTop: 0.48, ryBot: 0.08, cy: 0.70 },
  ], 12, 1);
  m.addBeam([-0.60, 0.70, -4.1], [0, 1.38, -4.0], 0.05, 2);
  m.addBeam([0, 1.38, -4.0], [0.60, 0.70, -4.1], 0.05, 2);

  // Front maneuvering CANARDS (major silhouette signature!).
  m.addSolidSlab(
    [-1.05, 0.18, -5.6], [-3.55, 0.06, -3.5], [-3.55, 0.04, -2.5], [-1.15, 0.16, -3.4],
    [-1.05, -0.06, -5.6], [-3.55, -0.04, -3.5], [-3.55, -0.04, -2.5], [-1.15, -0.06, -3.4],
    0,
  );
  m.addSolidSlab(
    [1.05, 0.18, -5.6], [1.15, 0.16, -3.4], [3.55, 0.04, -2.5], [3.55, 0.06, -3.5],
    [1.05, -0.06, -5.6], [1.15, -0.06, -3.4], [3.55, -0.04, -2.5], [3.55, -0.04, -3.5],
    0,
  );

  // Aggressive FORWARD-SWEPT main wings (tips sweep far forward to z = -2.6m!).
  m.addSolidSlab(
    [-1.65, 0.22, 0.6], [-7.25, 0.10, -2.5], [-7.25, 0.08, -0.6], [-1.55, 0.20, 4.4],
    [-1.65, -0.14, 0.6], [-7.25, -0.05, -2.5], [-7.25, -0.05, -0.6], [-1.55, -0.14, 4.4],
    0,
  );
  m.addSolidSlab(
    [1.65, 0.22, 0.6], [1.55, 0.20, 4.4], [7.25, 0.08, -0.6], [7.25, 0.10, -2.5],
    [1.65, -0.14, 0.6], [1.55, -0.14, 4.4], [7.25, -0.05, -0.6], [7.25, -0.05, -2.5],
    0,
  );
  // Dark wingtip missiles/rails & navigation strobes.
  m.addBox(-7.32, 0.02, -1.55, 0.10, 0.10, 1.35, 2);
  m.addBox(7.32, 0.02, -1.55, 0.10, 0.10, 1.35, 2);
  m.addBox(-7.44, 0.03, -1.55, 0.08, 0.10, 0.42, 3);
  m.addBox(7.44, 0.03, -1.55, 0.08, 0.10, 0.42, 4);

  // Underwing dark intake pods.
  m.addBox(-1.42, -0.22, -1.6, 0.44, 0.26, 2.2, 2);
  m.addBox(1.42, -0.22, -1.6, 0.44, 0.26, 2.2, 2);

  // Compact aft stabilators.
  m.addSolidSlab(
    [-1.2, 0.14, 4.8], [-3.3, 0.05, 6.2], [-3.3, 0.04, 6.9], [-1.15, 0.12, 6.3],
    [-1.2, -0.08, 4.8], [-3.3, -0.05, 6.2], [-3.3, -0.05, 6.9], [-1.15, -0.08, 6.3],
    0,
  );
  m.addSolidSlab(
    [1.2, 0.14, 4.8], [1.15, 0.12, 6.3], [3.3, 0.04, 6.9], [3.3, 0.05, 6.2],
    [1.2, -0.08, 4.8], [1.15, -0.08, 6.3], [3.3, -0.05, 6.9], [3.3, -0.05, 6.2],
    0,
  );

  // Tall upright slightly-canted twin tails.
  m.addSolidSlab(
    [-1.18, 0.45, 2.8], [-1.72, 3.35, 5.4], [-1.72, 3.35, 6.5], [-1.15, 0.45, 6.1],
    [-0.90, 0.45, 2.8], [-1.46, 3.35, 5.4], [-1.46, 3.35, 6.5], [-0.88, 0.45, 6.1],
    0,
  );
  m.addSolidSlab(
    [0.90, 0.45, 2.8], [1.46, 3.35, 5.4], [1.46, 3.35, 6.5], [0.88, 0.45, 6.1],
    [1.18, 0.45, 2.8], [1.72, 3.35, 5.4], [1.72, 3.35, 6.5], [1.15, 0.45, 6.1],
    0,
  );

  // Narrow close-set twin vectoring nozzles.
  m.addCylinder(-0.74, 0.0, 2.0, 5.7, 0.68, 0.60, 14, 0);
  m.addCylinder(0.74, 0.0, 2.0, 5.7, 0.68, 0.60, 14, 0);
  m.addCylinder(-0.74, 0.0, 5.6, 6.75, 0.56, 0.44, 14, 2);
  m.addCylinder(0.74, 0.0, 5.6, 6.75, 0.56, 0.44, 14, 2);
  return m.build();
}

/**
 * STRIKE-10 TITAN — Original heavy twin-boom close-air-support attacker (facing -Z).
 * Wide straight high-lift wings, protruding 30mm rotary nose cannon, massive high-mounted
 * twin turbofan engine pods behind the wings, and iconic twin vertical H-tail fins!
 */
export function buildStrike10Mesh(): ProceduralMesh {
  const m = new MeshBuilder();

  // Armored chunky fuselage with blunt rounded radome.
  m.addSmoothLoft([
    { z: -8.6, rx: 0.25, ryTop: 0.24, ryBot: 0.22, cy: -0.05 },
    { z: -7.4, rx: 0.72, ryTop: 0.60, ryBot: 0.58, cy: 0.0 },
    { z: -4.2, rx: 1.05, ryTop: 0.85, ryBot: 0.72, cy: 0.05 },
    { z: 0.2, rx: 1.24, ryTop: 0.90, ryBot: 0.76, cy: 0.05 },
    { z: 3.8, rx: 1.02, ryTop: 0.78, ryBot: 0.64, cy: 0.08 },
    { z: 6.2, rx: 0.68, ryTop: 0.58, ryBot: 0.45, cy: 0.14 },
  ], 14, 0);

  // Iconic protruding 30mm rotary cannon barrel under the nose!
  m.addCylinder(0, -0.35, -10.3, -8.3, 0.14, 0.18, 10, 2);

  // Tall armored glass bubble canopy.
  m.addSmoothLoft([
    { z: -5.4, rx: 0.22, ryTop: 0.22, ryBot: 0.08, cy: 0.76 },
    { z: -3.8, rx: 0.66, ryTop: 0.82, ryBot: 0.10, cy: 0.88 },
    { z: -2.0, rx: 0.64, ryTop: 0.80, ryBot: 0.10, cy: 0.88 },
    { z: -0.4, rx: 0.36, ryTop: 0.42, ryBot: 0.08, cy: 0.82 },
  ], 12, 1);
  m.addBeam([-0.62, 0.86, -3.7], [0, 1.66, -3.65], 0.06, 2);
  m.addBeam([0, 1.66, -3.65], [0.62, 0.86, -3.7], 0.06, 2);

  // HUGE straight unswept high-lift wings (16.4m wingspan — unmistakably heavy!).
  m.addSolidSlab(
    [-1.1, 0.22, -1.0], [-8.2, 0.18, -0.75], [-8.2, 0.16, 2.25], [-1.1, 0.22, 2.65],
    [-1.1, -0.24, -1.0], [-8.2, -0.14, -0.75], [-8.2, -0.14, 2.25], [-1.1, -0.24, 2.65],
    0,
  );
  m.addSolidSlab(
    [1.1, 0.22, -1.0], [1.1, 0.22, 2.65], [8.2, 0.16, 2.25], [8.2, 0.18, -0.75],
    [1.1, -0.24, -1.0], [1.1, -0.24, 2.65], [8.2, -0.14, 2.25], [8.2, -0.14, -0.75],
    0,
  );
  // Wingtip drooped nav fairings & strobes.
  m.addBox(-8.3, 0.02, 0.75, 0.12, 0.18, 1.4, 2);
  m.addBox(8.3, 0.02, 0.75, 0.12, 0.18, 1.4, 2);
  m.addBox(-8.44, 0.04, 0.75, 0.10, 0.12, 0.45, 3);
  m.addBox(8.44, 0.04, 0.75, 0.10, 0.12, 0.45, 4);

  // 6 heavy underwing bomb/missile pylons!
  for (const px of [-2.8, -4.6, -6.3, 2.8, 4.6, 6.3]) {
    m.addBox(px, -0.34, 0.85, 0.11, 0.24, 1.15, 2);
  }

  // Twin MASSIVE high-mounted dorsal turbofan engine pods behind the wings!
  for (const ex of [-1.85, 1.85]) {
    m.addBox(ex * 0.65, 0.92, 3.0, 0.42, 0.22, 0.9, 2); // Mounting pylon strut
    m.addCylinder(ex, 1.32, 1.5, 5.5, 0.92, 0.86, 16, 0); // Engine cowling
    m.addCylinder(ex, 1.32, 1.25, 1.55, 0.84, 0.92, 16, 2); // Dark intake lip ring
    m.addCylinder(ex, 1.32, 5.4, 6.25, 0.80, 0.62, 16, 2); // Burnt titanium exhaust
  }

  // Wide straight horizontal H-tail stabilizer.
  m.addSolidSlab(
    [-0.5, 0.36, 4.9], [-4.45, 0.34, 4.95], [-4.45, 0.32, 6.85], [-0.5, 0.34, 6.75],
    [-0.5, 0.08, 4.9], [-4.45, 0.10, 4.95], [-4.45, 0.10, 6.85], [-0.5, 0.08, 6.75],
    0,
  );
  m.addSolidSlab(
    [0.5, 0.36, 4.9], [0.5, 0.34, 6.75], [4.45, 0.32, 6.85], [4.45, 0.34, 4.95],
    [0.5, 0.08, 4.9], [0.5, 0.08, 6.75], [4.45, 0.10, 6.85], [4.45, 0.10, 4.95],
    0,
  );
  // Iconic twin upright H-tail vertical fins perched at outer stabilizer tips!
  for (const fx of [-4.45, 4.45]) {
    m.addBox(fx, 1.55, 5.9, 0.16, 1.48, 1.05, 0);
    m.addBox(fx, 3.06, 5.9, 0.14, 0.10, 0.95, 2);
  }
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
 * 0 = APEX-22 RAPTOR, 1 = VIPER-47 DAGGER (forward-swept), 2 = STRIKE-10 TITAN (dorsal turbofans).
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
 * Razor clipper bow, AEGIS angled bridge superstructure, forward 5-inch gun turret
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

  // Angled AEGIS bridge superstructure.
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
