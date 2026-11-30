import { createHash } from 'node:crypto';

import { Q1_SAMPLING_ALGORITHM } from './types.ts';
import type { PrngMetadata } from './types.ts';

function rotl32(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

function splitMix32Step(stateRef: { val: number }): number {
  stateRef.val = (stateRef.val + 0x9e3779b9) >>> 0;
  let z = stateRef.val;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

export function deriveSeedWordsFromString(seed: string): [number, number, number, number] {
  const digest = createHash('sha256').update(seed, 'utf8').digest();
  const w0 = digest.readUInt32LE(0);
  const w1 = digest.readUInt32LE(4);
  const w2 = digest.readUInt32LE(8);
  const w3 = digest.readUInt32LE(12);

  const sm = { val: (w0 ^ w1 ^ 0x243f6a88) >>> 0 };
  let s0 = (w0 ^ splitMix32Step(sm)) >>> 0;
  let s1 = (w1 ^ splitMix32Step(sm)) >>> 0;
  let s2 = (w2 ^ splitMix32Step(sm)) >>> 0;
  let s3 = (w3 ^ splitMix32Step(sm)) >>> 0;

  // xoshiro128** state must never be all zeros
  if ((s0 | s1 | s2 | s3) === 0) {
    s0 = 0x9e3779b9;
    s1 = 0x243f6a88;
    s2 = 0xb7e15162;
    s3 = 0xdeadbeef;
  }
  return [s0, s1, s2, s3];
}

/**
 * Rejection sampling without modulo bias over [0, bound).
 * Discards u < (2^32 % bound) so every remainder in [0, bound) has identical probability.
 */
export function drawUniformIntBelowWithCounter(
  nextUint32: () => number,
  bound: number,
  onReject?: () => void,
): number {
  if (!Number.isInteger(bound) || bound <= 0 || bound > 0x1_0000_0000) {
    throw new RangeError(`bound inválido para muestreo uniforme: ${bound}`);
  }
  if (bound === 1) {
    // Advance RNG deterministically once or return 0? Returning 0 avoids wasted call; bound=1 is deterministic.
    return 0;
  }
  if (bound === 0x1_0000_0000) {
    return nextUint32() >>> 0;
  }
  // Two's complement: (-bound >>> 0) === 2^32 - bound, so (-bound >>> 0) % bound === 2^32 % bound.
  const threshold = (-bound >>> 0) % bound;
  while (true) {
    const u = nextUint32() >>> 0;
    if (u >= threshold) {
      return u % bound;
    }
    onReject?.();
  }
}

export class Xoshiro128StarStar {
  readonly algorithm = 'xoshiro128**' as const;
  readonly version = 'xoshiro128**-splitmix32-sha256-v1' as const;
  readonly seed: string;
  private s0: number;
  private s1: number;
  private s2: number;
  private s3: number;
  private totalUint32Generated = 0;
  private rejectionSamplingRetries = 0;

  constructor(seed: string) {
    this.seed = seed;
    const [s0, s1, s2, s3] = deriveSeedWordsFromString(seed);
    this.s0 = s0;
    this.s1 = s1;
    this.s2 = s2;
    this.s3 = s3;
  }

  nextUint32(): number {
    const result = Math.imul(rotl32(Math.imul(this.s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (this.s1 << 9) >>> 0;

    this.s2 = (this.s2 ^ this.s0) >>> 0;
    this.s3 = (this.s3 ^ this.s1) >>> 0;
    this.s1 = (this.s1 ^ this.s2) >>> 0;
    this.s0 = (this.s0 ^ this.s3) >>> 0;

    this.s2 = (this.s2 ^ t) >>> 0;
    this.s3 = rotl32(this.s3, 11);

    this.totalUint32Generated += 1;
    return result;
  }

  nextIntBelow(bound: number): number {
    if (!Number.isInteger(bound) || bound <= 0 || bound > 0x1_0000_0000) {
      throw new RangeError(`bound inválido para nextIntBelow: ${bound}`);
    }
    if (bound === 1) return 0;
    const threshold = (-bound >>> 0) % bound;
    while (true) {
      const u = this.nextUint32();
      if (u >= threshold) {
        return u % bound;
      }
      this.rejectionSamplingRetries += 1;
    }
  }

  getMetadata(): PrngMetadata {
    return {
      algorithm: this.algorithm,
      version: this.version,
      seed: this.seed,
      samplingAlgorithm: Q1_SAMPLING_ALGORITHM,
      moduloBiasFree: true,
      totalUint32Generated: this.totalUint32Generated,
      rejectionSamplingRetries: this.rejectionSamplingRetries,
    };
  }
}

export function sampleDistinctWithoutReplacement(
  rng: Xoshiro128StarStar,
  poolSize = 46,
  sampleSize = 6,
  minValue = 0,
): number[] {
  if (!Number.isInteger(poolSize) || !Number.isInteger(sampleSize) || sampleSize <= 0 || sampleSize > poolSize) {
    throw new RangeError(`Parámetros inválidos de muestreo sin reemplazo: poolSize=${poolSize}, sampleSize=${sampleSize}`);
  }
  const pool = new Int32Array(poolSize);
  for (let i = 0; i < poolSize; i += 1) {
    pool[i] = minValue + i;
  }
  for (let i = 0; i < sampleSize; i += 1) {
    const j = i + rng.nextIntBelow(poolSize - i);
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  const result = Array.from(pool.subarray(0, sampleSize));
  result.sort((a, b) => a - b);
  return result;
}

const BASE_POOL_46 = Uint8Array.from({ length: 46 }, (_, i) => i);

/**
 * Hot-path zero-allocation partial Fisher-Yates draw of 6 distinct numbers from [0..45],
 * written sorted ascending into `outSorted6`.
 */
export function sampleSixFromFortySixInto(
  rng: Xoshiro128StarStar,
  scratchPool: Uint8Array,
  outSorted6: Uint8Array,
): void {
  scratchPool.set(BASE_POOL_46);
  for (let i = 0; i < 6; i += 1) {
    const j = i + rng.nextIntBelow(46 - i);
    const chosen = scratchPool[j];
    scratchPool[j] = scratchPool[i];
    outSorted6[i] = chosen;
  }
  // Insertion sort on 6 elements
  for (let i = 1; i < 6; i += 1) {
    const key = outSorted6[i];
    let k = i - 1;
    while (k >= 0 && outSorted6[k] > key) {
      outSorted6[k + 1] = outSorted6[k];
      k -= 1;
    }
    outSorted6[k + 1] = key;
  }
}
