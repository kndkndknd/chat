/**
 * Deterministic seeded PRNG (mulberry32 + Box-Muller normals).
 * The original Blender pipeline used numpy's default_rng(seed); this replaces it with a
 * pure-TS generator that reproduces the same distributions, so the model is deterministic
 * but individual strands are not bit-identical to the Blender version.
 */
export class Rng {
  private state: number;
  private hasSpare = false;
  private spare = 0;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** Uniform in [0, 1). */
  random(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  uniform(a: number, b: number): number {
    return a + (b - a) * this.random();
  }

  normal(mu = 0, sigma = 1): number {
    if (this.hasSpare) {
      this.hasSpare = false;
      return mu + sigma * this.spare;
    }
    let u = 0;
    while (u <= 1e-12) u = this.random();
    const v = this.random();
    const r = Math.sqrt(-2 * Math.log(u));
    const ang = 2 * Math.PI * v;
    this.spare = r * Math.sin(ang);
    this.hasSpare = true;
    return mu + sigma * r * Math.cos(ang);
  }
}
