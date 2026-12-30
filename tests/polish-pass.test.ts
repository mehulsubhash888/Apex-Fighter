import { describe, expect, it } from 'vitest';
import {
  loadGameSettings,
  saveGameSetting,
  SETTINGS_KEYS,
} from '../src/meta/settings';
import { createSafeStorage } from '../src/platform/types';
import { AutoQualityGovernor } from '../src/render/autoQuality';
import { FIXED_DT_SEC } from '../src/sim/constants';
import { SimulationWorld } from '../src/sim/world';
import { MISSION_PRESETS } from '../src/sim/worldEvents';

interface NodeFsSubset {
  readFileSync(path: string, enc: 'utf8'): string;
}

async function loadNodeFs(): Promise<NodeFsSubset> {
  const fsMod = 'node:fs';
  return (await import(/* @vite-ignore */ fsMod)) as unknown as NodeFsSubset;
}

function createMemStorage() {
  const map = new Map<string, string>();
  return createSafeStorage({
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem(k: string) { return map.get(k) ?? null; },
    key(i: number) { return [...map.keys()][i] ?? null; },
    removeItem(k: string) { map.delete(k); },
    setItem(k: string, v: string) { map.set(k, v); },
  });
}

describe('AutoQualityGovernor hysteresis and safety', () => {
  it('ignores warmup, pauses, huge spikes, and steady healthy frames', () => {
    const gov = new AutoQualityGovernor('cinema', true);
    // Warmup slow frames do not downgrade immediately.
    for (let i = 0; i < 40; i++) {
      expect(gov.update({ rawDtSec: 0.05, active: true, currentTier: 'cinema' })).toBeNull();
    }
    // Single 1.5s tab-switch spike is ignored.
    gov.reset('cinema');
    for (let i = 0; i < 120; i++) {
      expect(gov.update({ rawDtSec: 1 / 40, active: true, currentTier: 'cinema' })).toBeNull();
    }
    expect(gov.update({ rawDtSec: 1.5, active: true, currentTier: 'cinema' })).toBeNull();
    // Paused frames never trigger downgrades.
    for (let i = 0; i < 300; i++) {
      expect(gov.update({ rawDtSec: 0.08, active: false, currentTier: 'cinema' })).toBeNull();
    }
  });

  it('steps down gradually under sustained slow frames and obeys cooldown + ceiling', () => {
    const gov = new AutoQualityGovernor('cinema', true);
    let tier: 'portal-fast' | 'standard' | 'cinema' = 'cinema';
    let firstDown = false;
    let secondDown = false;

    // Sustained ~20 FPS (50 ms/frame) up to 35s covers warmup (3s) + sustain (4s) + cooldown (12s) + sustain (4s).
    for (let i = 0; i < 700; i++) {
      const dec = gov.update({ rawDtSec: 0.05, active: true, currentTier: tier });
      if (dec) {
        expect(dec.direction).toBe('down');
        tier = dec.nextTier;
        if (!firstDown) {
          expect(tier).toBe('standard');
          firstDown = true;
          // Immediate next slow frame must be blocked by cooldown.
          expect(gov.update({ rawDtSec: 0.05, active: true, currentTier: tier })).toBeNull();
        } else {
          expect(tier).toBe('portal-fast');
          secondDown = true;
          break;
        }
      }
    }
    expect(firstDown).toBe(true);
    expect(secondDown).toBe(true);

    // Wait through sustained 60+ FPS (12 ms/frame) to recover up to ceiling, never above.
    let recovered = false;
    for (let i = 0; i < 3000; i++) {
      const dec = gov.update({ rawDtSec: 0.012, active: true, currentTier: tier });
      if (dec?.direction === 'up') {
        tier = dec.nextTier;
        recovered = true;
        break;
      }
    }
    expect(recovered).toBe(true);
    expect(tier).toBe('standard');

    // Manual override (enabled=false) never changes tier.
    gov.enabled = false;
    for (let i = 0; i < 400; i++) {
      expect(gov.update({ rawDtSec: 0.08, active: true, currentTier: 'cinema' })).toBeNull();
    }
    expect(FIXED_DT_SEC).toBeCloseTo(1 / 60, 8);
  });
});

describe('Polish pass settings defaults and persistence', () => {
  it('defaults autoQuality ON, uiTextSize normal, touchLayoutOffset low, and autoAccel OFF', () => {
    const store = createMemStorage();
    const fresh = loadGameSettings(store, 'desktop', 'cinema', false);
    expect(fresh.autoQuality).toBe(true);
    expect(fresh.uiTextSize).toBe('normal');
    expect(fresh.touchLayoutOffset).toBe('low');
    expect(fresh.autoAccel).toBe(false);

    saveGameSetting(store, 'autoQuality', false);
    saveGameSetting(store, 'uiTextSize', 'large');
    saveGameSetting(store, 'touchLayoutOffset', 'high');
    expect(store.getItem(SETTINGS_KEYS.autoQuality)).toBe('0');
    expect(store.getItem(SETTINGS_KEYS.uiTextSize)).toBe('large');
    expect(store.getItem(SETTINGS_KEYS.touchLayoutOffset)).toBe('high');

    const loaded = loadGameSettings(store, 'desktop', 'cinema', false);
    expect(loaded.autoQuality).toBe(false);
    expect(loaded.uiTextSize).toBe('large');
    expect(loaded.touchLayoutOffset).toBe('high');
    expect(loaded.autoAccel).toBe(false);
  });
});

describe('Mission variety and Contact Us exact-email contract', () => {
  it('gives all 4 missions distinct atmosphere/role metadata and escalates M3 fleet durability', () => {
    const atmos = new Set(MISSION_PRESETS.map((m) => m.atmosphereLabel));
    const roles = new Set(MISSION_PRESETS.map((m) => m.roleLabel));
    const turb = new Set(MISSION_PRESETS.map((m) => m.turbidity));
    expect(atmos.size).toBe(4);
    expect(roles.size).toBe(4);
    expect(turb.size).toBe(4);

    const m1 = new SimulationWorld({
      id: 'm1-check', seed: 1, sortie: 'ocean-strike', missionId: 'm1-ocean-strike',
      mode: 'solo-offline', shardId: null, terrainRevision: 1, wfcRevision: 1,
      timeOfDayHours: 15.15, humidity: 0.56, turbidity: 2.2, terrainHeightAt: () => 0, spawnAiCount: 3,
    });
    const m3 = new SimulationWorld({
      id: 'm3-check', seed: 1, sortie: 'ocean-strike', missionId: 'm3-iron-armada',
      mode: 'solo-offline', shardId: null, terrainRevision: 1, wfcRevision: 1,
      timeOfDayHours: 16.45, humidity: 0.88, turbidity: 4.3, terrainHeightAt: () => 0, spawnAiCount: 5,
    });
    const m1Carrier = m1.groundTargets.find((g) => g.id === 'carrier-1')!;
    const m3Carrier = m3.groundTargets.find((g) => g.id === 'carrier-1')!;
    expect(m3Carrier.maxHealth).toBeGreaterThan(m1Carrier.maxHealth);
    expect(m3.aiAgents.length).toBe(5);
  });

  it('keeps Contact Us modal strictly limited to support.apexfighter@gmail.com with mailto and copy button', async () => {
    const fs = await loadNodeFs();
    const html = fs.readFileSync('index.html', 'utf8');
    const match = html.match(/<div id="contact-modal"[\s\S]*?<\/div>\s*<\/div>\s*<!-- Hangar/);
    expect(match).not.toBeNull();
    const modal = match![0];
    expect(modal).toContain('href="mailto:support.apexfighter@gmail.com"');
    expect(modal).toContain('support.apexfighter@gmail.com');
    expect(modal).toContain('id="contact-copy-btn"');
    expect(modal).toContain('id="contact-close-btn"');
    expect(modal).not.toContain('PENDING DETAILS');
    expect(modal).not.toContain('STUDIO / DISPLAY NAME');
    expect(modal).not.toContain('SUPPORT EMAIL / CHANNEL');
    expect(modal).not.toContain('CONTACT METHOD');
    expect(modal).not.toContain('Awaiting owner');
    expect(modal).not.toContain('<form');
  });
});
