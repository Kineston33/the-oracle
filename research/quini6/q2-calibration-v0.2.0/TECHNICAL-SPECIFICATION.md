# Q2 Robust Calibration v0.2.0 — Technical specification

**Design only.** This is the operational companion to [PROTOCOL.md](PROTOCOL.md); no new generator, calibration implementation, or empirical claim is delivered. `preregistration.json` is a compact index of fixed decisions; this document governs any details not represented there. Neither file authorizes a historical rerun.

## 1. Repository audit, provenance and reuse

Baseline reviewed: `main` merge commit `a868019de9a60f37139932da8ac75978695a8529` (merged [PR #31](https://github.com/Kineston33/the-oracle/pull/31)). PR #31 contains both v0.1.0 reports, both v0.1.1 reports, the spectral audit and reproducibility guide, `package.json`, and the `scripts/research/quini6/q2-null-robustness/` implementation, runners, reference calculations and three test files. Its later npm wrapper writes separate ignored reports. No report should be regenerated merely to prepare this design.

| Existing component | What is already done / reuse, not a claim of new validation |
|---|---|
| `q2/Q2-PROTOCOL-IMPLEMENTATION.md`; `q2/{types,statistics,simulation}.ts` | Exact A/B contrast definitions, N=1683, cut 250, lags 1–10, four series, `>=` tie rule, plus-one Monte Carlo and Holm m=8. Reuse statistics and Holm verbatim in future research code. |
| `q2/power.ts`, `q2/pilot/*`, `q2/q2.test.ts` | 15 single-series alternatives; 1-based change boundaries; prior timing and tests. Do not mistake these for a joint four-series study. |
| `q2-null-robustness/{Q2-NULL-ROBUSTNESS-REPORT.md,q2-null-robustness-report.json}` | Historical v0.1.0 Monte Carlo and pilot. Its older labels and claims are not the current hypothesis taxonomy. |
| `q2-null-robustness/v0.1.1/*`; `{types,simulator,alternative-calibration,report,run-audit,run-v011,q2-null-robustness.test}.ts` | v0.1.1 separates A null from B power, reports 20 block-sensitivity cells and 500-replicate Wallenius recovery. Reuse as background and targeted checks; no global eight-contrast FWER was computed. `Manly` is an approximation, not exact finite MLE. |
| `{SPECTRAL-INTEGRATION-AUDIT.md,SPECTRAL-AUDIT-REPRODUCIBILITY.md}`; `{spectral,spectral-audit-reference,spectral-audit.test,spectral-audit-cli.test,run-spectral-audit}.ts` | Analytic tail bounds and numerical convergence diagnostics with independent references; refinement is not a certified total error bound. Existing CLI generates a separate ignored report; do not run it to overwrite prior artifacts. |
| `q1/{prng,multiplicity}.ts`; Q0/Q1 inputs/reports | Existing seed derivation, RNG and Holm; integrity hashes. Reuse, not rerun Q0 or Q1. |

The confirmatory `research/quini6/q2/q2-report.json` and `Q2-REPORT.md` were available in the audit workspace but are **untracked** and absent from a clean checkout of `main`. Their hashes below identify these local observations, not committed PR #31 files. Their absence in another checkout must be recorded as `NOT_AVAILABLE`, not silently regenerated, substituted or presented as hash-verified. The committed Q2 implementation protocol and pilot are available normally. No part of the prospective synthetic experiment requires loading the local-only reports.

SHA-256 values recorded at baseline (full 64-hex digests):

```text
cc2eeb7460f088c5df725525fd94554f1a7c981cde830c650fafb1d07e5ad676  research/quini6/manifest.json
87d7e2d2d34df8fed4acaa004971e544654d5796489f8ca5d202110aaf5359db  research/quini6/normalized/quini6-draws.json
d8fd4dd5cbb5a12f0f541f21f1e4a6a51d2a38e3d172bf28084ac0ed122034be  research/quini6/raw/quini6.csv
04870c87ae4d9f0db0e14e3b7c60934cc398c517cda335c3b7d9735038804cd7  research/quini6/audit/q0-audit-report.json
7c8cb41ac679b5dbf8b90f9277376c0c86a7944985cd7576b261f9d526aeaf52  research/quini6/audit/Q0-AUDIT-REPORT.md
5c036708ba5f47a15bb609cad962d7bde56482df78d6ce5574be0bb12addae93  research/quini6/q1/q1-report.json
885bafc89c426e236688454baeedaf14fba9c81f742b69875f24b9a50054b547  research/quini6/q1/Q1-REPORT.md
c85db56b2cdbe7ca1be6bec8eb83f22234db4f81e61df88c13ecf3a015004d40  research/quini6/q2/Q2-PROTOCOL-IMPLEMENTATION.md
2ed94e67c5a7cf62a4edcfe8479e57e6fc97c3ad4c218a3e24750475bf110e07  research/quini6/q2/pilot/Q2-PILOT-BENCHMARK.md
7576ff29231725babb6b5e249bdfb8330d4027a05ad46b7c8b5af9a0b65ef0b6  research/quini6/q2/pilot/q2-pilot-benchmark.json
ab568f174b1162837957b4b35ea2eae474181f8463522c45dcf4511c8cec00be  research/quini6/q2-null-robustness/q2-null-robustness-report.json
f9d644608389591f94b27e756d13e3a2970e7dc94de3a20c4fe6562a53480a5b  research/quini6/q2-null-robustness/Q2-NULL-ROBUSTNESS-REPORT.md
4939372036910b9cd401be4b80cb32abbfe7dcd13194f6ccba99af246d98ec12  research/quini6/q2-null-robustness/v0.1.1/q2-null-robustness-report.json
1f476fbbb2a2e130b69da8ed5438259a5062bc540583e01455864cc72fd07bdd  research/quini6/q2-null-robustness/v0.1.1/Q2-NULL-ROBUSTNESS-REPORT.md
0376f694e5f69842af74768e518852a3182e9eb7925b2c5c8fc69eff4bd4c92e  research/quini6/q2-null-robustness/SPECTRAL-INTEGRATION-AUDIT.md
698ca514decc5732ab80f3bcb7719c6d199ac359edbbbf7773c37b2c2ce34db1  research/quini6/q2-null-robustness/SPECTRAL-AUDIT-REPRODUCIBILITY.md
45181ee38e8c34aecc0fbe8fda154b3251424e98a6ded740cf8f800b3db1abb1  scripts/research/quini6/q2/types.ts
1d1152f8154b8797f516247b07941e674f5eab49be23eea9545649ffe0e9049f  scripts/research/quini6/q2/statistics.ts
befcb436c5ea492764eb02461e5063cb5741b416ab3e9d83ff131e7df233baa7  scripts/research/quini6/q2/simulation.ts
7032fbde4dc732cb8b1652b147a2ec29dba6b144b1fad6b265df574ec0717c20  scripts/research/quini6/q2/power.ts
8559e8c2a15be55fea1e13a68988580e752ad3fc61fc32e29d255f07d3a36108  scripts/research/quini6/q2/run-q2.ts
6723858b91bb619e3cd7d8f7c607ccc4dbe5dd8ab3b73e9dc0bccc21d2b8a34b  scripts/research/quini6/q2/q2.test.ts
9273466a0ee47c918d186df8ea438229e290763b6b81bb7129802d5728e9a233  scripts/research/quini6/q1/prng.ts
739a3f7689b92b77a94f96d12bb05a6c60bf229ca282c2f5fa5a8a515b5ab2cf  scripts/research/quini6/q1/multiplicity.ts
dcf36cc32bd4db74e1b3e91d629d4f814155478d745f3d7aa5432119003fc73c  scripts/research/quini6/q2-null-robustness/types.ts
b14b1d7a70d8d63ac457d62980b4c3a96362c3161d2e8d5e99e523709cdce6bd  scripts/research/quini6/q2-null-robustness/simulator.ts
3312f29d1fbdcdd330f30247d6a516660318bf9afaac3ddc3d1c52dad2f89ce0  scripts/research/quini6/q2-null-robustness/alternative-calibration.ts
aa7ac1714f1300e7692b50baa4fc26f9a8d4eb35e5248f584e9f63b54e40cde1  scripts/research/quini6/q2-null-robustness/report.ts
71be58f4a3f65c0a82ad2da83b7e81b441d85a1fa139a950d73ea3a1ea9c4fdf  scripts/research/quini6/q2-null-robustness/run-audit.ts
ca05f41b6335133b7401b6a7d62e29298498b246506bbddfffee404b9be030d9  scripts/research/quini6/q2-null-robustness/run-v011.ts
72d3d38a35f8c113394dda770abebc92cb64a5a89e30126cf038f00261ab1611  scripts/research/quini6/q2-null-robustness/spectral.ts
c0996aba81c704dd4f45386b8af341c3273444244acae0aec4112c2b902eca56  scripts/research/quini6/q2-null-robustness/spectral-audit-reference.ts
40a788b187b980d688414db9da1c572f32cd81f201ffb1d0589928b1fb9075b8  scripts/research/quini6/q2-null-robustness/spectral-audit.test.ts
bc954470b53a4d33fc24fe978238a5fa301efc1f803da7ff2e6df95d83ae48cb  scripts/research/quini6/q2-null-robustness/spectral-audit-cli.test.ts
4f6416da1b1635b8bfefdc0a01df3da5f6cdbfd0580f6c4aa7cd2c03514b6a15  scripts/research/quini6/q2-null-robustness/run-spectral-audit.ts
b846f26831ad9e832ee30f675f49be68d319742b0f90b60330f156f8ee147341  scripts/research/quini6/q2-null-robustness/q2-null-robustness.test.ts
```

Local-only historical report hashes (optional cross-check; **not** mandatory input in a clean checkout):

```text
e516ebf0eaeee82117afd90a4b8d4c81fadfccd974ed29822aa8ab03c03ca1a2  research/quini6/q2/q2-report.json
8890ab73b8df603c13b61406950466dc4b0859f02f424d98205faf0a048ef232  research/quini6/q2/Q2-REPORT.md
```

For a complete source inventory, the baseline Git tree additionally fixes every tracked file (including the remainder of Q2, Q0 and Q1); use `git diff --exit-code a868019 -- scripts/research/quini6/q2 scripts/research/quini6/q2-null-robustness research/quini6/q2 research/quini6/q2-null-robustness` and explicit SHA-256 comparisons. Compare optional local reports only if present. Fail if any mandatory source digest diverges; document a missing local-only report, never recreate it.

## 2. Frozen joint DGP specification

Denote series `s=0,1,2,3` in the exact order of the protocol. For a weight vector `w`, `F(w)` is the sequential probability-proportional-to-remaining-weight draw of six distinct balls: start pool `0..45`, in each of six steps draw using cumulative weights in current pool order, replace the chosen pool entry by the first remaining entry as in `q2/power.ts`, and advance. The distribution is invariant to common weight scaling. Numeric implementation uses the existing 32-bit uniforms and must log finite precision; no numeric extreme is to be silently rounded to an invalid draw.

Profiles use `j=0,…,45`: `U: w_j=1`; `S: w_j=2 if j<23 else 0.5`; `D: w_j=0.25+3.75j/45`; `T: w_j=3 if j<3 else 1`; `E+: w_0=10^6, others=1`; `E−: w_0=10^-6, others=1`. `W_t` means each contest uses that vector. The extreme profiles are stress inputs, not assumptions about actual lottery weights. Original 8 nonuniform profiles remain historical reference only; the grid deliberately adds extreme and joint designs rather than duplicating all prior single-series studies.

**Contemporaneous coupling c:** for each time t, generate an independent common six-vector of U[0,1) variates and independent six-vectors for each series. Independently for each s choose the common vector with probability c, otherwise its local vector; apply the same vector to F(w) for that series, in the same step order. For c=0 the innovation draws are independent; for c=1 with identical profiles they coincide. For c=0.7, two series share the common innovations with probability 0.49 (not a claim of correlation 0.7). Draw all common/local variates and per-series selectors at every t regardless of whether a subsequent sticky transition uses them; this fixes RNG consumption. This coupling preserves each single-series `F(w)` marginal while allowing unequal profiles and nontrivial cross-series dependence. It is a synthetic construction, not an estimate of physical coupling.

**Lag-L sticky transition:** initialize each of the first L contests independently across t from the coupled innovations with its fixed profile. For t>L, independently for each series select its own `S[s,t−L]` with probability q_s; otherwise take its coupled new innovation. A series with q_s=0 is IID over time; equal fixed-profile initialization makes every marginal exactly F(w) in the ideal generator. For L=1 and q_s>0, the 46 indicator lag-1 covariances are q_s times their positive variances, so B is false. For L=11, independent driving variables at different time indices and independent initial draws make each single-series residue chain independent of the other residues: every tested same-signal lag 1–10 covariance is zero, but lag-11 covariance is nonzero. Cross-series coupling is allowed at the same t; it does not create within-series dependence across distinct residue classes. Test these mathematical properties and initialization rather than using burn-in as proof.

**Pairwise-independent nonlinear stress:** G08 uses uniform subsets and three-contest blocks. Choose one phase H uniformly in {0,1,2} for the four-series vector and generate enough complete blocks before/after 1..N. Define block index `b=floor((t−H)/3)` and position `p=(t−H)−3b` for integer contest indices t, so p is 0, 1 or 2; generate covering blocks in increasing b. For each block and each series use two independent 53-bit integers U,V and W=(U+V) mod 2^53. To obtain coupling c=0.7, per block/series choose with probability c the block's common U,V pair, otherwise its independent series pair; independently across blocks. In each position map U, V or W to a subset by `rank=floor(9366819*z/2^53)` using exact integer arithmetic and zero-based lexicographic unranking of 6-subsets. Form each 53-bit integer from two `nextUint32` outputs as `(a>>>5)*2^26+(b>>>6)`. Uniformly randomized phase ensures strict stationarity of the joint sequence; every within-series pair of positions is independent, so all B covariances are zero, although three-way dependence in the latent construction remains. A coarsening to subsets may obscure some higher-order dependence; record it and do not claim a guaranteed detectable nonlinear alternative. Discrete rank probabilities differ from ideal uniform by at most one part in 2^53; the generator's actual finite distribution is the estimand.

### Primary joint grid and known truth sets

`A*` means the four A nulls, `B*` all four B nulls. A and B refer to the prospective null definitions in PROTOCOL §2. For IID changing profiles, each contest is generated from independent innovations over t; its time-centered lag covariance is zero even though the pooled Q2 B statistic may react to the deterministic mean change. `B_s` means B for series s. Candidate C's B permutation is deliberately challenged here and is not assumed valid.

| ID | DGP and c | True-null set I₀ |
|---|---|---|
| G01 | All U IID, c=0 | A*, B* |
| G02 | All U IID, c=0.7 | A*, B* |
| G03 | All S IID, c=0.7 | A*, B* |
| G04 | Profiles [U,S,D,T] IID, c=1 | A*, B* |
| G05 | All E+ IID, c=0.7 | A*, B* |
| G06 | All E− IID, c=0.7 | A*, B* |
| G07 | All S, lag L=11 sticky, q=[0.7,0.7,0.7,0.7], c=0.7 | A*, B* |
| G08 | Uniform pairwise-independent nonlinear blocks described above, c=0.7 | A*, B* |
| P01 | All T, lag L=1, q=[0.25,0,0,0], c=0.7 | A*, B1,B2,B3 |
| P02 | All S, lag L=1, q=[0.25,0.50,0.75,0], c=0.7 | A*, B3 |
| P03 | s0 uses U until contest 841, then w0=1.50 and others 1 from contest 842; s1–s3 S IID; c=0.7 | A1,A2,A3, B* |
| P04 | s0 as P03; s1 and s2 S lag-1 sticky q=0.25,0.50; s3 S IID; c=0.7 | A1,A2,A3, B0,B3 |

The shifted P03/P04 s0 is not necessarily stationary in the historical sense; the B-null definition here deliberately centers by time. Under iid innovations it satisfies that prospective null, even if pooled sample Pearson r is nonzero due to the mean profile. Report this interpretational extension prominently; if future scientific review refuses that B-null extension, it must be preregistered as a different protocol before execution, not silently reclassified after results.

### Power grid

For all five power cases, start with s0 using U, s1–s3 using S IID, c=0.7. `PA421`, `PA842`, `PA1262`: s0 is U before the named 1-based contest and uses w0=1.50 thereafter. `PAramp`: s0 w0=1 before 717, `1+0.50*(t−717)/(966−717)` for t=717..966, and 1.50 afterward; all other weights remain 1. Target A0; B0 remains a time-centered zero-covariance null because contests are independent over t. `PBsticky`: s0 U lag-1 sticky q=0.25 initialized from U, all A nulls true, B0 false; target B0. Other B nulls remain true. Generate all eight p-values and apply Holm; separately record false rejections using I₀. The fixed target ball 0 is specified for reproducibility and is not a recommendation. Unlike the historical generator's random target, these joint scenarios are newly defined, not identical replications of historical power.

## 3. Frozen candidates and joint p-value procedure

All procedures operate on one outer dataset; any fitted quantities are computed from that dataset only. The resampled statistics use N=1683, the same complete 46-ball/cut and 50×10 scans, plus-one `(1+#{T*≥Tobs})/(B+1)` with B=9,999 and `>=` ties. No sharing of finite reference distributions across outer datasets. Synchronized resampling induces correlation but is **not** in itself proof of valid p-values or of preservation of the true four-series law.

- **P, joint permutation A/B:** each inner replicate generates a uniformly random permutation of 1..N with Fisher–Yates/rejection sampling and applies the *same* permutation to the four complete contest rows. Recompute both statistics. Conditional randomization is justified by joint exchangeability under the corresponding null, not by weak stationarity or zero lag covariance alone; P03/P04 and G07/G08 are deliberately adverse. A failure on the general grid rules out the broad claim, not necessarily its narrower IID application.
- **E, fitted parametric A/B:** for each series estimate `p̃_j=clip(count_j/N,0.5/N,1−0.5/N)` and `ŵ_j=−log(1−p̃_j)` exactly as `fitManlyWalleniusWeightsFromSequence`. Each inner sequence is IID F(ŵ_s) by contest. Use the specified common/local variates with c=0.7, including for G01 and G04: this is an intentionally fixed working joint model, not an estimate of observed cross-series dependence. Recompute both statistics. Per-series plug-in does not guarantee conditional exactness, destroys serial dependence and can miss non-Wallenius co-occurrence and change in time; report boundary clipping. Test data-driven fitting under every partial null, not an oracle fit. The common coupling changes joint bootstrap covariance but not the marginal rule.
- **C, overlapping wild A / joint permutation B:** for each inner replicate generate independent Rademacher innovations ε_r for r=1−31,…,N; one common vector for all four series. Let `ζ_t=(Σ_{r=0}^{31} ε_{t−r})/sqrt(32)`. For each ball use `Y[s,t,j]=ζ_t(X[s,t,j]−X̄[s,j])`. For each admissible l evaluate the original A quadratic form with `p̂_L−p̂_R` replaced by `mean_{1..l}Y−mean_{l+1..N}Y`, and take its maximum; retain the original fixed denominator. For B use a fresh common whole-contest permutation as in P, independent of ε within the inner replicate. The stationary mean is imposed for A, while B is calibrated only against exchangeability; neither is assumed valid under the composite null. This prospective overlapping construction differs from the existing non-overlapping implementation and has not been coded or tested here.

All three candidates generate eight p-values, then one Holm adjustment per outer dataset. For baseline comparison, the original Q2 IID-uniform calibration may be reported as **exploratory** at its original settings; never substitute it for a candidate or its required per-dataset reference draws. CBB with centered bridge and the historical uncentered CBB, plus historical Rademacher b={8,16,32,64}, are exploratory sensitivity comparators; the uncentered B version is diagnostic only because it retains an alternative's serial autocorrelation.

## 4. Replication, randomness, analyses and outputs

Root seed ASCII `quini6-q2-calibration-v0.2.0`. Construct each xoshiro128** stream with the existing `Xoshiro128StarStar` and SHA-256-derived seed-word routine using the exact UTF-8 string `root|stage|scenario|rep=NNNNNN|role`, six-digit zero-padded zero-based rep index. Stages are `pilot`, `fwer`, `power`, `sensitivity`; scenario IDs are exactly those in the tables. Role names for data generation are `phase`, `common`, `local:s0` … `local:s3`, `select:s0` … `select:s3`, `transition:s0` … `transition:s3`; inner roles are `P:perm`, `E:common`, `E:local:s0` … `E:local:s3`, `E:select:s0` … `E:select:s3`, `C:multiplier`, `C:perm`. For G08, use these same roles per complete block rather than per contest. Each inner stream advances sequentially in replica order b=0..B−1. For identical methods/contrast evaluations, reuse the same outer dataset but never the same inner stream between methods or outer indices. Log seeds, counters and stream schedule, verify no derived-state collisions; deterministic parallel scheduling must not alter outputs. The simulation's binomial interpretation assumes ideal independent streams; a deterministic PRNG is a reproducible approximation, not a mathematical independence proof.

Pilot (exploratory, separate namespace): 20 outer datasets per primary FWER and power DGP and method, B=199; record CPU time, peak RAM, input/seed integrity, malformed draws, zero-variance counters, pairwise/lag invariants and estimated output size. Do not use pilot rejection rates to select a method or change the fixed grid. Primary M/B and alpha allocations are as in PROTOCOL §4–5. Every outer index and every candidate must be retained. CP bounds use binomial counts, not plus-one pseudo-counts; plus-one applies only to each inner p-value. At G/P nulls, compute `I(any Holm rejection indexed by I₀)`; at power alternatives, separately record `I(target Holm rejected)` and false rejections using the known I₀. Report exact one-sided CP bounds with Bonferroni allocation for the 36 FWER cells; two-sided CP 95% intervals are descriptive. Under common outer datasets, method comparisons are paired; do not pretend method results are independent, and do not use them for post-hoc selection.

Sensitivity after primary completion uses M=2,000 per cell and fresh `sensitivity` seeds. Run all 12 primary DGPs for: (a) C with overlapping b=8,16,64 and B=9,999; (b) the historical non-overlapping Rademacher A multiplier at b=8,16,32,64, paired with joint B permutation, and B=9,999; (c) centered circular block bootstrap A at b=16, paired with joint B permutation, and B=9,999. For (c), each replicate draws `ceil(N/16)` block start indices independently and uniformly from 1..N, synchronously across series, takes blocks of 16 with circular wrap, truncates the final block to N, subtracts the original per-series ball mean from the resampled indicators, and evaluates the same A left-versus-right statistic and denominator as candidate C. This is a proposed centered bridge, distinct from the historical uncentered diagnostic. Also run P and E for all 12 DGPs at B=1,999 and B=19,999. Run all three candidates with default B=9,999 on two added all-S stationary sticky scenarios, L=32 and L=64, q=0.7 for all four series and c=0.7 (A*, B* true); and two all-S IID scenarios with c=0 and c=1 (A*, B* true). The seed scenario string is the original scenario ID plus `:method=<P|E|C|NONOVERLAP|CBB>:setting=<value>`; for new cases use `L32`, `L64`, `C0`, `C1` as the ID. These cells remain descriptive with 95% CP intervals, no promotion or adjusted confirmatory claims. For inner Monte Carlo variability, on the first 100 datasets per primary scenario recompute each p-value with five fresh inner streams whose role suffix is `:diagnostic=0` through `:diagnostic=4`, report variation and Holm-decision disagreement; this is diagnostic, not an excuse to select a favorable stream or a substitute for M.

Future research-only outputs must be new and fail closed if a target exists, under a new run-specific subdirectory of `research/quini6/q2-calibration-v0.2.0/runs/` (large outputs may instead use a documented external artifact store and a committed hash manifest). Minimum machine-readable result contract: schema `quini6-q2-calibration-v0.2.0`, protocol commit/hash, source hashes, Node/OS/CPU and RNG versions, stage/scenario/method, truth-set IDs, M/B/seed namespace, completed/failed counts, FWER/power numerators and denominators, CP confidence/tail allocation/bounds, per-contrast raw/adjusted rejection counts, zero-variance and numerical warnings, and status `PASS_TOLERANCE`, `FAIL`, `INCONCLUSIVE`, `INCOMPLETE`, or `INFEASIBLE_NOT_RUN`. Companion Markdown must explicitly distinguish H_A false positives from H_B power and describe empirical vs certified claims. Hash result artifacts after completion. Never write over existing Q0/Q1/Q2 or v0.1.x artifacts.

## 5. Feasibility and stopping

Primary FWER count: `3×12×20,000×9,999 = 7,199,280,000` method–dataset–inner-replicate rounds. Power count: `3×5×5,000×9,999 = 749,925,000`; total 7,949,205,000 rounds, up to eight statistic evaluations each (63,593,640,000), before the repeated-MC diagnostic and sensitivities. Historical `Q2-PILOT-BENCHMARK.md` measured roughly 1.1354 ms A and 1.5836 ms B per single-series statistic. If naively applied to four A + four B evaluations per round, this implies about 24,015 CPU-hours, excluding generation, fitting, IO, pilot and diagnostics; C's optimized multiplier cost may differ greatly. This is an order-of-magnitude extrapolation, **not** a runtime measurement of the proposed methods.

In the pilot record CPU seconds, not just wall time, per method/scenario; estimate full compute with the slowest observed per-inner-round CPU time times 7,949,205,000, add measured per-outer overhead for `(12×20,000+5×5,000)×3` method/datasets and a 50% contingency, plus pilot, diagnostics and output costs. The repeated-MC diagnostic adds `3×17×100×5×9,999 = 254,974,500` method–dataset–inner rounds; include at least the slowest pilot per-round cost for those before approving resources. Sensitivity compute is separately estimated and authorized after the primary run. If that estimate exceeds 30,000 CPU-hours or resource authorization is absent, stop before evaluation as `INFEASIBLE_NOT_RUN`. Do not lower M/B or select an easier grid after the pilot. A separately versioned amendment may preregister an optimized implementation or alternative resource plan, with equivalence checks and fresh evaluation seeds. Store only aggregate counts plus deterministic checkpoints and hashes; do not commit billions of resamples. Runtime, parallelism, numerical equivalence and required storage are unresolved until measured.

## 6. Validation before a future run

1. Check source/artifact hashes, version, fixed contrast IDs/order, seed uniqueness, `N`, cut boundaries and `B+1` p-grid.
2. Test stationary marginal distributions, six distinct balls and coupling constructions, IID across t for P03/P04, nonzero theoretical lag-1 covariance for sticky series, zero theoretical lags 1–10 for lag-11 and triple-block cases, and exact truth sets. Empirical checks cannot replace the analytic arguments; fail on disagreement.
3. Compare A/B fast statistics with existing direct/reference implementations, permutation with exhaustive tiny fixtures, common-resampling alignment across four series, multiplier formula with direct summation, and Holm against hand-calculated ties and partial-null examples.
4. Test CP formulas at zero/all counts and boundary decisions; no favorable stopping or `NaN` omission. Compare deterministic results under different worker order and validate output schema/provenance.
5. Run the prespecified pilot; publish `NOT_RUN` for all confirmatory cells until completed. These are future implementation tasks, not tests reported as having run now.
