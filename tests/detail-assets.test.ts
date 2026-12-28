import { describe, expect, it } from 'vitest';
import {
  buildBoulderMesh,
  buildCarrierMesh,
  buildDestroyerMesh,
  buildFighterJetMesh,
  buildOilRigMesh,
  buildRadarDishMesh,
  buildStrike10Mesh,
  buildUnderwingMissileMesh,
  buildDagger47Mesh,
} from '../src/render/sceneGeometry';
import {
  bakeBuildingTexture,
  bakeJetSkinTexture,
  bakeRunwayTexture,
  bakeTerrainDetailTexture,
  bakeTerrainNormalTexture,
} from '../src/render/textures';

describe('High-detail Option A procedural meshes and PBR textures', () => {
  it('bakes valid deterministic 512px PBR textures including normal/AO/roughness map', () => {
    const det = bakeTerrainDetailTexture(64);
    const nrm = bakeTerrainNormalTexture(64);
    const skin = bakeJetSkinTexture(64);
    const deck = bakeRunwayTexture(64);
    const bldg = bakeBuildingTexture(64);
    for (const tex of [det, nrm, skin, deck, bldg]) {
      expect(tex.length).toBe(64 * 64 * 4);
    }
    let slopeVariance = 0;
    for (let i = 0; i < nrm.length; i += 4) {
      slopeVariance += Math.abs((nrm[i] ?? 128) - 128) + Math.abs((nrm[i + 1] ?? 128) - 128);
      expect(nrm[i + 2] ?? 0).toBeGreaterThanOrEqual(80);
    }
    expect(slopeVariance).toBeGreaterThan(2000);
    expect(bakeTerrainNormalTexture(32)).toEqual(bakeTerrainNormalTexture(32));
  });

  it('builds richer sculpted jet, carrier, destroyer, oil rig, radar dish, boulder, and ordnance meshes', () => {
    const jet = buildFighterJetMesh();
    const carrier = buildCarrierMesh();
    const ddg = buildDestroyerMesh();
    const rig = buildOilRigMesh();
    const radar = buildRadarDishMesh();
    const boulder = buildBoulderMesh();
    const ord = buildUnderwingMissileMesh();

    expect(jet.indices.length / 3).toBeGreaterThan(600);
    expect(carrier.indices.length / 3).toBeGreaterThan(200);
    expect(ddg.indices.length / 3).toBeGreaterThan(80);
    expect(rig.indices.length / 3).toBeGreaterThan(250);

    for (const mesh of [jet, carrier, ddg, rig, radar, boulder, ord]) {
      const maxVert = mesh.vertices.length / mesh.floatStride;
      expect(mesh.indices.length % 3).toBe(0);
      for (let i = 0; i < mesh.vertices.length; i++) {
        expect(Number.isFinite(mesh.vertices[i] ?? NaN)).toBe(true);
      }
      for (const idx of mesh.indices) {
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(maxVert);
      }
    }
  });

  it('builds 3 distinctly silhouetted aircraft classes (Kestrel, Dagger forward-swept, Titan heavy)', () => {
    const kestrel = buildFighterJetMesh();
    const dagger = buildDagger47Mesh();
    const strike = buildStrike10Mesh();

    const measure = (mesh: { readonly vertices: Float32Array; readonly indices: Uint32Array }) => {
      let maxX = -Infinity;
      let minZ = Infinity;
      for (let i = 0; i < mesh.vertices.length; i += 9) {
        const x = mesh.vertices[i] ?? 0;
        const z = mesh.vertices[i + 2] ?? 0;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
      }
      return { halfSpan: maxX, noseZ: minZ, tris: mesh.indices.length / 3 };
    };
    const r = measure(kestrel);
    const v = measure(dagger);
    const s = measure(strike);

    expect(v.noseZ).toBeLessThan(r.noseZ - 0.8); // VF-47 Dagger longer needle nose
    expect(s.halfSpan).toBeGreaterThan(r.halfSpan + 1.2); // ST-10 Titan wider straight wingspan
    expect(v.tris).not.toBe(r.tris);
    expect(s.tris).not.toBe(r.tris);
    expect(s.tris).not.toBe(v.tris);

    // Every jet carries painted airframe (0), smoked canopy (1), titanium nozzles (2),
    // matte charcoal radome/RAM trim (5), and recessed dark cockpit/throat (6).
    for (const mesh of [kestrel, dagger, strike]) {
      const mats = new Set<number>();
      for (let i = 8; i < mesh.vertices.length; i += 9) mats.add(mesh.vertices[i] ?? -1);
      for (const reqMat of [0, 1, 2, 3, 4, 5, 6]) {
        expect(mats.has(reqMat)).toBe(true);
      }
    }

    for (const mesh of [dagger, strike]) {
      const maxVert = mesh.vertices.length / mesh.floatStride;
      expect(mesh.indices.length % 3).toBe(0);
      for (let i = 0; i < mesh.vertices.length; i++) {
        expect(Number.isFinite(mesh.vertices[i] ?? NaN)).toBe(true);
      }
      for (const idx of mesh.indices) {
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(maxVert);
      }
    }
  });
});
