# Quini 6 Q2 — Robust Calibration Protocol v0.2.0

**Status:** prospective synthetic research design; no calibration algorithm or validation is delivered here. This protocol is proposed for registration on the merged PR commit, before any v0.2.0 feasibility pilot, implementation tuning, or evaluation. Record its Git commit and both document SHA-256 hashes with a UTC freeze timestamp before implementation or simulation; external time-stamped registration is recommended, not claimed here. The previous Q2 and robustness results were already known: this is not a preregistration of those historical analyses. Substantive changes after freeze require a new version, dated rationale, and fresh evaluation seeds; never silently relabel exploratory results as confirmatory.

**Scope:** synthetic sequences of 1,683 contests only; no new inference on the historical draws, no lottery number recommendations or prediction. A successful simulation would not imply predictability, physical randomness, manipulation, or betting advantage. A later historical analysis requires a separate protocol, integrity review, and authorization.

## 1. Rationale and audit of existing work

The source-level inventory, exact hashes, and local-only historical artifacts are in [TECHNICAL-SPECIFICATION.md](TECHNICAL-SPECIFICATION.md), §1. Q2 v1.0.3 already fixes the eight statistics, plus-one Monte Carlo p-values and Holm at 0.05. Its historical IID-uniform reference yielded adjusted p-values 0.001200 and 0.001750 for the two reported A contrasts; those conclusions are **not** revised here. Q2 also already studied 2,000 marginal null sequences per contrast and 1,000 power replicates per each of 15 alternatives. The merged robustness audits already evaluated 11 stationary scenarios (5,000 external sequences), alternative methods at M=300/B=199, Rademacher block sizes at M=1,500/B=199, and Manly weight recovery at R=500. They are inputs, not work to rerun and relabel as new validation.

Under a stationary split-weight profile the historical uniform reference gave Family B false-positive rate 0.1106; under stationary uniform partial refresh, Family A rejected at 0.4376. The two dependent audit scenarios have true B alternatives, so their B rejection rates are **power**, not FPR. The expanded block study found evidence of excess A rejections in persistent cases for all four sizes examined. Existing single-contrast simulations do not evaluate the joint probability of any false rejection across eight contrasts. Remaining gaps include joint global and partial-null FWER, non-exchangeable B-null processes, extreme weights, calibration with time-varying nuisance means, power after Holm, and computational feasibility.

The later spectral audit identified the finite-range integration defect and hardened the numerical routine. Its successive-refinement check is empirical, not a certified universal quadrature-error bound. This protocol neither modifies that mathematics nor treats its numerical output as an error certificate.

## 2. Estimands and the eight historical statistics

Let contest t=1,…,N=1,683 contain four sets `S[s,t]` of six **distinct** labels in `{0,…,45}`. Series are `tradicional`, `la_segunda`, `revancha`, `siempre_sale`; they are four extraction series in one contest, not assumed physically or statistically independent. Let `X[s,t,j]=1{j∈S[s,t]}`, `p0=6/46`, and `f=1,…,50` be the 46 indicators plus `sum`, `even_count`, `range`, `consecutive_pairs` defined in `q2/statistics.ts`.

For each s, exactly these eight Q2 IDs are retained, in the original family-major order:

1. `tradicional:A_marginal_break`
2. `la_segunda:A_marginal_break`
3. `revancha:A_marginal_break`
4. `siempre_sale:A_marginal_break`
5. `tradicional:B_temporal_dependence`
6. `la_segunda:B_temporal_dependence`
7. `revancha:B_temporal_dependence`
8. `siempre_sale:B_temporal_dependence`

A uses `T_A(s)=max_{250≤l≤N−250} Σ_j (p̂_L,j−p̂_R,j)²/[p0(1−p0)(1/l+1/(N−l))]`. B uses `T_B(s)=max_{f,k=1..10}|sqrt(N−k) r̂[f,k]|`, with the original lagged Pearson normalization and zero-variance convention (`r=Z=0`, flagged). Every resample repeats the whole maximum, not only the observed maximizer. These definitions are taken from `q2/statistics.ts`, `simulation.ts`, and `q2/types.ts`, not reconstructed from a label alone.

**New prospective scientific nulls**, not retroactive changes to Q2 v1.0.3:

- `H_A,s`: `E X[s,t,j]` is constant in t for every j. This allows stationary non-uniformity and serial dependence; a stationary dependent A rejection is a false rejection.
- `H_B,s`: for every f, k=1,…,10, and t>k, `Cov(f(S[s,t]),f(S[s,t−k]))=0`, using each time's own expectation. Stationary IID is sufficient, not necessary; non-linear or lag-11 dependence can also satisfy it. A persistent lag-1 process that violates this condition is an H_B alternative. Under changing marginal means, time-centered covariance is defined but the historical pooled Pearson statistic may respond to the change even when contests are independent. Such cases are deliberately difficult **B-null stress tests**, not an assertion that the original Q2 historical test was designed or validated for this broader null.

Both are marginal/process properties, not diagnoses of a physical mechanism. They are a deliberate prospective extension: a method shown valid under IID alone must not be described as valid for all of H_A or H_B. Other measures of nonstationarity and dependence are outside these eight nulls. For the finite simulation list, truth is fixed analytically by the DGP, never inferred from observed p-values.

## 3. Primary hypotheses, estimands, and multiplicity

At α=0.05, calculate eight raw p-values from each candidate and apply the existing Holm step-down (`q1/multiplicity.ts`) to all eight. Sort p-values ascending with ties in original index order; reject while `p_(r)≤α/(9−r)`, stop at the first failure. Holm's mathematical strong FWER guarantee requires each true-null p-value to be super-uniform under the relevant joint law, including partial alternatives; correlation alone does not invalidate Holm, but miscalibrated p-values do.

For method m and scenario d with known true-null index set I₀(d), the principal estimand is `FWER(m,d)=P{∃i∈I₀(d): Holm rejects i}`, over independent joint synthetic datasets **and** all fresh inner Monte Carlo randomness. Global null has all eight true. Partial null uses the explicit sets in the technical specification; rejection of a false null counts toward power, not FWER. Report k/M, two-sided 95% Clopper–Pearson (CP) intervals, and simultaneous one-sided CP bounds used for the gate. In global-null scenarios also report each marginal rejection rate and intersection/co-rejection summaries. In partial-null scenarios also report probability of any true discovery, each targeted alternative's rejection rate, and probability of both a false and a true rejection.

## 4. Prespecified design

**Primary evaluation:** 12 specified joint DGPs G01–G08 and P01–P04, with three prespecified candidate procedures, N=1,683, M=20,000 independently seeded joint datasets per DGP, and B=9,999 independent inner randomizations per dataset and procedure. This is a finite model grid, not a universal robustness claim. The exact weights, common-contest dependence, Markov initialization, truth sets and procedure definitions are frozen in the technical specification. Conditions include IID non-uniformity, asymmetric `10^6:1` and `10^-6:1` profiles, dependence shared across series, heterogeneous lag-1 persistence, lag-11 dependence, pairwise-independent nonlinear dependence, and abrupt time-varying marginals with temporally independent innovations.

**Primary alternatives/power:** five named single-series alternatives: abrupt first affected contest 421, 842 or 1262, gradual ramp contests 717–966, all with one weight increasing from 1 to 1.50; and stationary lag-1 sticky persistence `q=0.25`. M=5,000 joint datasets per alternative, B=9,999, all other series defined in the technical specification. Measure power **after all eight Holm adjustments**, with the targeted A or B contrast as appropriate. Null truth for the other contrasts is retained and FWER reported separately. These are prospective designs motivated by, but not copies of, the old five-scenario power gate; the other three series and joint dependence are now explicitly specified.

**Candidates:** (i) full-contest joint permutation for A/B, (ii) fitted IID Manly–Wallenius parametric bootstrap for A/B, and (iii) centered overlapping dependent Rademacher multiplier for A plus joint permutation for B. Full formulas, synchronisation and assumptions are in the technical specification. These are competing candidates, not recommendations or claims of current validity. The existing circular block bootstrap and non-overlapping multipliers are documented controls/sensitivities, not silently promoted: the uncentered B bootstrap is not a B-null test. Parametric and permutation procedures can fail under non-exchangeability, misspecified co-occurrence, rare balls or changing means; the proposed dependent multiplier may fail in finite samples or with memory longer than its bandwidth.

**Exploratory and sensitivity work:** a separate timing/integrity pilot precedes any full simulation; it makes no acceptance claim. After the frozen primary outcomes are complete, prespecified sensitivity analyses vary multiplier bandwidth {8,16,64}, compare previous non-overlapping Rademacher/CBB methods, inner B={1,999,19,999}, longer memory and alternative cross-series coupling. These are secondary; they cannot change the primary grid or rescue a failed gate. Further tuning and methods require a separately registered design and independent seeds.

## 5. Preregistered decisions and precision

For the 3×12 primary FWER cells, compute exact one-sided upper CP limits with per-cell tail probability `0.05/36`. Accept **empirical tolerance** for a candidate only if all 12 upper limits are ≤0.060; fail if any simultaneous lower CP limit at the same tail allocation is >0.060; otherwise inconclusive. The 0.010 margin is a prespecified engineering tolerance above 0.05, not a proof of exact FWER ≤0.05, statistical equivalence to 0.05, or universal control. All 36 cells must be present and numerically valid. Selection occurs only after all cells complete; no stopping on favorable interim outcomes. Approximate 95% two-sided half-width near 0.05 with M=20,000 is 0.0030; simultaneous upper bounds are wider. At `p≈0.00625`, B=9,999 gives a conditional binomial standard error about 0.00079, and the p-value grid has step 0.0001. Inner randomization is freshly drawn per outer dataset so the outer binomial estimand includes this randomness. Shared fixed reference distributions across outer datasets are prohibited for primary decisions.

Power is a separate gate: for each candidate passing the FWER tolerance, all five targeted Holm-adjusted power probabilities must have one-sided CP lower bounds ≥0.80, using tail `0.05/15` across 3×5 method/scenario cells. Otherwise the candidate is not promoted, even if it controls size. This is an adopted design objective, not a universal requirement. If multiple candidates pass both gates, use the fixed priority `overlapping-wild/permutation`, then `joint-permutation`, then `Manly-parametric`; if none passes, record **NO METHOD PROMOTED**. The result still describes only the finite grid and the stated tolerance.

Secondary marginal p-value diagnostics inspect empirical `P(p_i≤0.05/k)` for k=1,…,8, including k=8 (0.00625), separately for each true-null contrast and the full eight-contrast FWER. Provide counts and CP intervals; do not infer uniform validity from a single threshold or treat a 95% interval containing α as equivalence. For exploratory equivalence at α=0.05, preregister the band [0.045,0.055] and require an entire simultaneous CP interval inside it; it is distinct from the one-sided FWER tolerance. Intervals at α/8 are interpreted on their own scale, not against the α=0.05 band.

## 6. Failure conditions and safeguards

Do not drop, replace, or rerun inconvenient replicates: invalid six-ball draws, missing outcomes, seed collisions, NaN/non-finite statistics, bad Holm inputs, inconsistent truth sets, failed numerical convergence, missing source hashes, or an output write error invalidate the affected cell and block promotion. Preserve failed counts and logs. Q2's documented zero-variance B convention is not an error by itself; report its frequency, especially for extremely rare or nearly certain balls. No ad hoc exclusion, seed change, bandwidth or M/B adjustment is allowed after viewing outcomes.

A first predeclared pilot measures cost and validates invariants only. Before starting the primary job, stop if its conservative extrapolation exceeds **30,000 CPU-hours** or available resources; report `INFEASIBLE_NOT_RUN`, not a pass. Checkpoints may resume exact missing replicate indices only; no significance-based early stopping. If execution is interrupted, report actual completed M and `INCOMPLETE`, with no gate decision.

## 7. Roadmap and known limits

1. Freeze and register this protocol and hashes; audit the existing generators and provenance without rerunning historical reports.
2. Implement joint DGPs, independent seed namespaces, three candidate procedures, output validation and truth labels in a separate research-only change; test algebra against existing Q2 and independent small cases. No implementation is claimed in v0.2.0.
3. Run the locked, independently seeded feasibility pilot; publish cost and generator/invariant failures. Amend and re-register before evaluation if the fixed budget is infeasible.
4. Only if feasible, execute the complete primary FWER/power grids, publish counts, intervals, seeds, environment and negative/inconclusive results, then separately run sensitivities.
5. Any future historical application requires a distinct protocol and new review, with assumptions and the untouched Q2 v1.0.3 evidence reported side by side.

Finite samples, finite DGP coverage, approximate resampling, numerical tails, rare-event discreteness, unknown real cross-series dependence and untested long memory limit any extrapolation. A non-rejection is not proof of independence, stationarity or equivalence. Methods may fail all gates; this is an expected scientific outcome, not a reason to loosen criteria.
