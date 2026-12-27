/** Deterministic seeded PRNG (Mulberry32). Never use Math.random in sim, erosion, or WFC. */
export interface SeededRng {
  /** Returns a float uniformly distributed in [0, 1). */
  next(): number;
  /** Returns a float uniformly distributed in [min, max). */
  range(min: number, max: number): number;
  /** Returns an integer uniformly distributed in [0, maxExclusive). */
  int(maxExclusive: number): number;
}

export function createSeededRng(seed: number): SeededRng {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range(min: number, max: number): number {
      return min + (max - min) * next();
    },
    int(maxExclusive: number): number {
      if (maxExclusive <= 1) return 0;
      return Math.floor(next() * maxExclusive);
    },
  };
}

/** 32-bit FNV-1a hash formatted as 8 lowercase hex characters. */
export function hashString(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Deterministic 32-bit FNV-1a hash over a Float32Array (via quantized raw bits). */
export function hashFloat32Array(data: Float32Array): string {
  const view = new Uint32Array(data.buffer, data.byteOffset, data.length);
  let hash = 0x811c9dc5;
  for (let i = 0; i < view.length; i++) {
    const bits = view[i] ?? 0;
    hash ^= bits & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= (bits >>> 8) & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= (bits >>> 16) & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= (bits >>> 24) & 0xff;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
