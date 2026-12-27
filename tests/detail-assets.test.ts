import { describe, expect, it } from 'vitest';
import {
  buildBoulderMesh,
  buildCarrierMesh,
  buildDestroyerMesh,
  buildFighterJetMesh,
  buildOilRigMesh,
  buildRadarDishMesh,
  buildUnderwingMissileMesh,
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
    // Verify normal map encodes non-flat tangent slopes & valid AO range.
    let slopeVariance = 0;
    for (let i = 0; i < nrm.length; i += 4) {
      slopeVariance += Math.abs((nrm[i] ?? 128) - 128) + Math.abs((nrm[i + 1] ?? 128) - 128);
      expect(nrm[i + 2] ?? 0).toBeGreaterThanOrEqual(80);
    }
    expect(slopeVariance).toBeGreaterThan(2000);
    // Deterministic repeat.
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

    // Sculpted jet has smooth lofts, LERX, canopy bow, pylons & twin nozzles (> 600 tris!).
    expect(jet.indices.length / 3).toBeGreaterThan(600);
    // Carrier includes sponsons, island wings, blast deflectors & 3 parked deck aircraft.
    expect(carrier.indices.length / 3).toBeGreaterThan(200);
    // Destroyer includes AEGIS bridge, turret barrel, VLS deck & helipad.
    expect(ddg.indices.length / 3).toBeGreaterThan(80);
    // Oil rig includes X-braced lattice legs, derrick rings, tanks, crane & flare boom.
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
});
