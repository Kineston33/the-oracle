import { useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { formatDateTime } from '@/lib/format';
import { requestForecast, type ForecastClientResponse } from '@/lib/forecast-client';
import type { ForecastProbability, ForecastResult } from '@/lib/forecast-contract';
import styles from './ForecastPanel.module.css';

type Failure = Exclude<ForecastClientResponse, { kind: 'result' }>;
type State =
  | { kind: 'ready' }
  | { kind: 'loading' }
  | { kind: 'result'; result: ForecastResult }
  | { kind: 'error'; failure: Failure; retryAt: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function stringList(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === 'string') ? value : null;
}
function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
function percent(value: number): string {
  if (value > 0.9999 && value < 1) return `100% − ${percent(1 - value)}`;
  const percentage = value * 100;
  return percentage !== 0 && percentage < 0.001 ? `${percentage.toExponential(3)}%` : `${Number(percentage.toPrecision(5))}%`;
}
function displayProbability(entry: ForecastProbability): string {
  if (entry.status === 'underflow-to-zero') return 'Below numeric precision (not exact zero)';
  if (entry.status === 'saturated-to-one') return 'Approximately 100% (rounded, not exact)';
  if (entry.probability > 0 && entry.probability < 1 && entry.probability > 0.9999) {
    return `Less than 100% (complement: ${percent(entry.complementProbability)})`;
  }
  return percent(entry.probability);
}
function publicUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function Evidence({ value }: { value: unknown }) {
  if (!isRecord(value)) return <p>Evidence details were not provided.</p>;
  const retrieved = count(value.retrievedEvidenceCount);
  const quantitative = count(value.validatedQuantitativeEvidenceCount);
  const references = Array.isArray(value.evidenceReferences) ? value.evidenceReferences.filter(isRecord) : [];
  return (
    <div>
      <p>Collection status: {typeof value.status === 'string' ? value.status : 'not provided'}.</p>
      {retrieved !== null ? <p>Retrieved evidence: {retrieved}.</p> : null}
      {quantitative !== null ? <p>Validated quantitative evidence: {quantitative}.</p> : null}
      {references.length > 0 ? (
        <ul className={styles.list}>
          {references.map((ref, index) => {
            const title = typeof ref.title === 'string' ? ref.title : 'Untitled reference';
            const url = publicUrl(ref.url);
            return (
              <li key={index}>
                {url ? <a href={url} target="_blank" rel="noopener noreferrer">{title}</a> : title}
                {typeof ref.publisher === 'string' ? ` — ${ref.publisher}` : ''}
                {typeof ref.publishedAt === 'string' ? ` (${ref.publishedAt})` : ''}
                {typeof ref.note === 'string' && ref.note ? `: ${ref.note}` : ''}
              </li>
            );
          })}
        </ul>
      ) : <p>No displayable evidence references were provided in this response.</p>}
    </div>
  );
}

function ParametricInterval({ value }: { value: unknown }) {
  if (!isRecord(value)) return <span> Parametric interval: not provided.</span>;
  if (value.kind === 'omitted' && typeof value.reason === 'string') {
    return <span> Parametric interval omitted: {value.reason}.</span>;
  }
  const interval = value.interval;
  if (value.kind !== 'available' || !isRecord(interval) || !finite(interval.level) ||
      interval.level <= 0 || interval.level >= 1 || !finite(interval.lower) || !finite(interval.upper) ||
      !finite(interval.median) || interval.lower < 0 || interval.upper > 1 ||
      interval.lower > interval.median || interval.median > interval.upper ||
      typeof interval.parameterName !== 'string' ||
      interval.interpretation !== 'epistemic-parameter-uncertainty-not-outcome-frequency') {
    return <span> Parametric interval: not provided in a displayable form.</span>;
  }
  return <span> {percent(interval.level)} credible interval for parameter {interval.parameterName}: {percent(interval.lower)}–{percent(interval.upper)} (not an outcome-frequency interval).</span>;
}

function Uncertainty({ value }: { value: unknown }) {
  if (!isRecord(value) || !Array.isArray(value.categoryDecompositions)) {
    return <p>Uncertainty details were not provided.</p>;
  }
  const categories = value.categoryDecompositions.filter(isRecord).filter((item) =>
    typeof item.outcomeLabel === 'string' && finite(item.aleatoricVariance) &&
    finite(item.withinMethodParametricVariance) && finite(item.betweenMethodDisagreementVariance),
  );
  if (categories.length === 0) return <p>Uncertainty details were not provided in a displayable form.</p>;
  return (
    <div>
      <p>Variance components are not probability ranges.</p>
      <ul className={styles.list}>
        {categories.map((item, index) => (
          <li key={index}>
            {String(item.outcomeLabel)}: outcome variance {String(item.aleatoricVariance)};
            {' '}within-method parameter variance {String(item.withinMethodParametricVariance)};
            {' '}between-method disagreement variance {String(item.betweenMethodDisagreementVariance)}.
            <ParametricInterval value={item.parametricInterval} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function ResultView({ result, question }: { result: ForecastResult; question: string }) {
  const partial = result.outcomeKind === 'partial-execution';
  const abstained = result.outcomeKind === 'honest-abstention';
  const baseline = result.forecastKind === 'structural-baseline-only';
  const label = abstained ? 'Abstention' : partial ? 'Partial execution' : baseline ? 'Structural baseline' : 'Empirical forecast';
  const pipeline = result.pipeline;
  const methods = pipeline?.methods ? stringList(pipeline.methods.executedMethodIds) : null;
  const skipped = pipeline?.methods && Array.isArray(pipeline.methods.skippedMethods)
    ? pipeline.methods.skippedMethods.filter(isRecord).filter((item) => typeof item.methodId === 'string') : [];
  const failures = pipeline?.methods && Array.isArray(pipeline.methods.methodExecutionFailures)
    ? pipeline.methods.methodExecutionFailures.filter(isRecord).filter((item) => typeof item.methodId === 'string') : [];
  const canonical = result.canonicalResolution;
  const draft = canonical && typeof canonical.draftCanonicalQuestion === 'string' ? canonical.draftCanonicalQuestion : null;
  return (
    <div className={styles.result}>
      <div className={styles.resultHead}>
        <h3 className={styles.resultTitle}>{label}</h3>
        <Badge tone={abstained ? 'caution' : partial ? 'gold' : baseline ? 'neutral' : 'violet'} mono>{label}</Badge>
      </div>
      <p className={styles.question}>Question: {question}</p>
      {draft ? <p>Server interpretation: {draft}</p> : null}
      {partial ? <p>Some methods did not complete. {baseline ? 'This partial result is a non-empirical structural baseline.' : 'The surviving result is empirical; it may still be uncalibrated.'}</p> : null}
      {!partial && baseline ? <p>Structural baseline based on outcome symmetry, not an empirical forecast.</p> : null}
      {abstained ? (
        <>
          <p>No probability was produced. {result.message ?? 'The engine did not find a defensible basis for a distribution.'}</p>
          {result.abstentionReason ? <p>Reason: {result.abstentionReason}</p> : null}
          {result.abstentionReasons?.length ? <ul className={styles.list}>{result.abstentionReasons.map((reason, i) => <li key={i}>{reason}</li>)}</ul> : null}
          {result.missingComponents?.length ? <p>Unresolved components: {result.missingComponents.join(', ')}.</p> : null}
          {result.clarifyingQuestions?.length ? <ul className={styles.list}>{result.clarifyingQuestions.map((q, i) => <li key={i}>{q}</li>)}</ul> : null}
        </>
      ) : result.probabilityDistribution && pipeline ? (
        <div className={styles.distribution} aria-label="Forecast distribution">
          {result.probabilityDistribution.map((entry, index) => (
            <div className={styles.outcome} key={pipeline.outcomeSpace.outcomeLabels[index]}>
              <span>{pipeline.outcomeSpace.outcomeLabels[index]}</span>
              <strong>{displayProbability(entry)}</strong>
            </div>
          ))}
        </div>
      ) : null}
      <dl className={styles.facts}>
        <div><dt>Basis</dt><dd>{result.footingTier}</dd></div>
        <div><dt>Calibration</dt><dd>{result.calibrationStatus ?? 'Not provided'}</dd></div>
        <div><dt>Pipeline</dt><dd>{result.pipelineInvoked ? (result.pipelineStatus ?? 'Invoked') : 'Not invoked'}</dd></div>
        {pipeline ? <div><dt>Horizon</dt><dd>{formatDateTime(pipeline.outcomeSpace.horizonStartsAt)} – {formatDateTime(pipeline.outcomeSpace.horizonEndsAt)}</dd></div> : null}
        {result.pipelineVersion ? <div><dt>Pipeline version</dt><dd>{result.pipelineVersion}</dd></div> : null}
      </dl>
      {pipeline ? (
        <>
          <details className={styles.details} open>
            <summary>Method and evidence</summary>
            <p>Executed methods: {methods === null ? 'not provided' : methods.length ? methods.join(', ') : 'none reported'}.</p>
            {skipped.length ? <p>Skipped methods: {skipped.map((item) => String(item.methodId)).join(', ')}.</p> : null}
            {failures.length ? <p>Methods with execution failures: {failures.map((item) => String(item.methodId)).join(', ')}.</p> : null}
            <Evidence value={pipeline.evidenceCollection} />
          </details>
          <details className={styles.details}>
            <summary>Uncertainty</summary>
            <Uncertainty value={pipeline.uncertaintyDecomposition} />
          </details>
          {pipeline.limitations?.length ? <div><h4>Limitations</h4><ul className={styles.list}>{pipeline.limitations.map((item, i) => <li key={i}>{item}</li>)}</ul></div> : <p>Methodological limitations were not provided.</p>}
          {pipeline.missingRequirements?.length ? <div><h4>Missing requirements</h4><ul className={styles.list}>{pipeline.missingRequirements.map((item, i) => <li key={i}>{item}</li>)}</ul></div> : null}
        </>
      ) : null}
      <p className={styles.notice}>This result is not an official publication. Publication is a separate process.</p>
    </div>
  );
}

function canRetry(failure: Failure): boolean {
  if (failure.kind === 'cancelled' || failure.kind === 'network-error' || failure.kind === 'timeout' || failure.kind === 'invalid-response') return true;
  if (failure.kind === 'http-error' && failure.retryable !== undefined) return failure.retryable;
  return 'status' in failure && (failure.status === 429 || failure.status >= 500);
}
function failureText(failure: Failure): string {
  if (failure.kind === 'timeout') return 'The request timed out. It may still have been processed; retrying starts a new request.';
  if (failure.kind === 'cancelled') return 'The request was cancelled. The server may still have processed it.';
  if (failure.kind === 'network-error') return 'The forecast service could not be reached. Check your connection and try again.';
  if (failure.kind === 'invalid-response' || failure.kind === 'non-json') return 'The service returned a response that could not be used. No forecast was displayed.';
  if (failure.kind !== 'http-error') return 'The forecast service could not complete the request. No forecast was displayed.';
  if (failure.status === 429) return 'The forecast service is busy or its provider quota is limited. Please wait before retrying.';
  if (failure.status === 400 || failure.status === 413 || failure.status === 422) return 'The request could not be accepted. Please review and edit the question.';
  if (failure.error === 'ai_provider_unconfigured' || failure.error === 'provider_auth_error' || failure.error === 'provider_model_unavailable') return 'The forecast provider is not available or is not configured. Please try again later.';
  return 'The forecast service could not complete the request. No forecast was displayed.';
}

export function ForecastPanel({ question }: { question: string }) {
  const [state, setState] = useState<State>({ kind: 'ready' });
  const [now, setNow] = useState(() => Date.now());
  const active = useRef<AbortController | null>(null);

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);
  useEffect(() => {
    if (state.kind !== 'error' || state.retryAt <= now) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [state, now]);

  const submit = async () => {
    if (active.current || (state.kind === 'error' && Date.now() < state.retryAt)) return;
    const controller = new AbortController();
    active.current = controller;
    setState({ kind: 'loading' });
    const response = await requestForecast(question, { signal: controller.signal, timeoutMs: 60_000 });
    if (active.current !== controller) return;
    active.current = null;
    if (response.kind === 'result') {
      setState({ kind: 'result', result: response.result });
    } else {
      const delay = 'retryAfterMs' in response ? response.retryAfterMs ?? 0 : 0;
      const time = Date.now();
      setNow(time);
      setState({ kind: 'error', failure: response, retryAt: time + delay });
    }
  };
  const waiting = state.kind === 'error' && now < state.retryAt;

  return (
    <section className={styles.panel} aria-labelledby="forecast-heading">
      <div className={styles.head}>
        <p className="eyebrow eyebrow--violet">Forecast engine</p>
        <h2 id="forecast-heading">Request a forecast</h2>
        <p>The question will be sent to the server and its AI interpretation provider. The engine may abstain instead of producing a probability.</p>
      </div>
      {state.kind === 'ready' ? <Button onClick={submit}>Request forecast</Button> : null}
      {state.kind === 'loading' ? (
        <div className={styles.progress} role="status" aria-live="polite">
          <p>Requesting a forecast. This may take a little time.</p>
          <Button variant="ghost" size="sm" onClick={() => active.current?.abort()}>Cancel request</Button>
        </div>
      ) : null}
      {state.kind === 'result' ? <ResultView result={state.result} question={question} /> : null}
      {state.kind === 'error' ? (
        <div role="alert">
          <Callout tone="caution" title="Forecast service error">{failureText(state.failure)}</Callout>
          {canRetry(state.failure) ? (
            <div className={styles.retry}>
              <Button variant="secondary" onClick={submit} disabled={waiting}>Try again</Button>
              {waiting ? <p>Retry available in {Math.ceil((state.retryAt - now) / 1000)} seconds.</p> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
