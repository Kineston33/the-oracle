/** Independent audit references: discrete race and adaptive compactified quadrature. */
export interface AuditProfile { name: string; weights: number[] }
const make = (f: (i: number) => number): number[] => Array.from({ length: 46 }, (_, i) => f(i));
export const auditProfiles: AuditProfile[] = [
  { name: 'uniform_baseline', weights: make(() => 1) },
  { name: 'single_ball_w1.50', weights: make((i) => i === 0 ? 1.5 : 1) },
  { name: 'single_ball_w2.00', weights: make((i) => i === 0 ? 2 : 1) },
  { name: 'three_balls_w3.00', weights: make((i) => i < 3 ? 3 : 1) },
  { name: 'split_23_w2.00_23_w0.50', weights: make((i) => i < 23 ? 2 : 0.5) },
  { name: 'six_balls_w4.00', weights: make((i) => i < 6 ? 4 : 1) },
  { name: 'single_extreme_w8.00', weights: make((i) => i === 0 ? 8 : 1) },
  { name: 'linear_gradient_w0.25_to_4.00', weights: make((i) => 0.25 + 3.75 * i / 45) },
  { name: 'parity_bias_even_w2.50_odd_w1.00', weights: make((i) => i % 2 === 0 ? 2.5 : 1) },
  { name: 'dep_stat_uniform_partial_refresh', weights: make(() => 1) },
  { name: 'dep_stat_nonuniform_sticky_3x3', weights: make((i) => i < 3 ? 3 : 1) },
  { name: 'one_million', weights: make((i) => i === 0 ? 1e6 : 1) },
  { name: 'one_millionth', weights: make((i) => i === 0 ? 1e-6 : 1) },
];

// Exact finite discrete race for one distinguished ball and 45 identical balls.
// expm1/log1p retains precision for a nearly never selected distinguished ball.
export function oneSpecialClosedForm(w: number): { special: number; ordinary: number; specialPair: number; ordinaryPair: number } {
  let logMiss = 0;
  for (let k = 0; k < 6; k += 1) logMiss -= Math.log1p(w / (45 - k));
  const special = -Math.expm1(logMiss);
  return { special, ordinary: (6 - special) / 45, specialPair: 5 * special / 45,
    ordinaryPair: (30 - 10 * special) / (45 * 44) };
}

// Independent adaptive Simpson reference on u=t/(1+t) in ORIGINAL weight
// units, with fresh exclusion DP for each integral. Only for moderate profiles;
// a compactification can miss a narrow endpoint layer at extreme ratios.
export function independentReference(weights: readonly number[], i: number, j?: number): number {
  const integrand = (u: number): number => {
    if (u === 1) return 0;
    const t = u / (1 - u);
    const d = new Float64Array(6); d[0] = 1;
    for (let k = 0; k < 46; k += 1) {
      if (k === i || k === j) continue;
      const q = Math.exp(-weights[k] * t), p = -Math.expm1(-weights[k] * t);
      for (let a = 5; a >= 1; a -= 1) d[a] = d[a] * q + d[a - 1] * p;
      d[0] *= q;
    }
    let sum = 0;
    const max = j === undefined ? 5 : 4;
    for (let a = 0; a <= max; a += 1) sum += d[a];
    const di = weights[i] * Math.exp(-weights[i] * t);
    const density = j === undefined ? di : di * -Math.expm1(-weights[j] * t) +
      weights[j] * Math.exp(-weights[j] * t) * -Math.expm1(-weights[i] * t);
    return density * sum / ((1 - u) * (1 - u));
  };
  const f0 = integrand(0), f1 = integrand(1), fm = integrand(0.5);
  const recurse = (a: number, b: number, fa: number, fb: number, fm0: number, whole: number, eps: number, depth: number): number => {
    const m = (a + b) / 2, lm = (a + m) / 2, rm = (m + b) / 2;
    const fl = integrand(lm), fr = integrand(rm);
    const left = (m - a) * (fa + 4 * fl + fm0) / 6;
    const right = (b - m) * (fm0 + 4 * fr + fb) / 6;
    const delta = left + right - whole;
    if (Math.abs(delta) <= 15 * eps) return left + right + delta / 15;
    if (depth === 0) throw new Error('Referencia adaptativa no convergida');
    return recurse(a, m, fa, fm0, fl, left, eps / 2, depth - 1) +
      recurse(m, b, fm0, fb, fr, right, eps / 2, depth - 1);
  };
  return recurse(0, 1, f0, f1, fm, (f0 + 4 * fm + f1) / 6, 1e-12, 30);
}

// Dynamic program over the number of selected balls in each of two equal-rate
// groups, using the discrete Plackett-Luce race rather than any integration.
export function twoGroupsClosedForm(n: number, high: number, low: number): { pHigh: number; pLow: number; hh: number; hl: number; ll: number } {
  let mass = [1, 0, 0, 0, 0, 0, 0];
  const m = 46 - n;
  for (let k = 0; k < 6; k += 1) {
    const next = Array<number>(7).fill(0);
    for (let a = 0; a <= k; a += 1) {
      const remainingHigh = n - a, remainingLow = m - (k - a);
      if (remainingHigh < 0 || remainingLow < 0) continue;
      const denominator = remainingHigh * high + remainingLow * low;
      next[a + 1] += mass[a] * remainingHigh * high / denominator;
      next[a] += mass[a] * remainingLow * low / denominator;
    }
    mass = next;
  }
  let eh = 0, ehh = 0, ell = 0, ehl = 0;
  for (let h = 0; h <= 6; h += 1) {
    const l = 6 - h;
    eh += mass[h] * h; ehh += mass[h] * h * (h - 1);
    ell += mass[h] * l * (l - 1); ehl += mass[h] * h * l;
  }
  return { pHigh: eh / n, pLow: (6 - eh) / m, hh: ehh / (n * (n - 1)), hl: ehl / (n * m), ll: ell / (m * (m - 1)) };
}
