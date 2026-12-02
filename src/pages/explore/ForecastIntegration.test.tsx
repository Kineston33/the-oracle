import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Explore } from '../Explore';

vi.mock('@/components/oracle/CrystalSphere', () => ({ CrystalSphere: () => null }));
vi.mock('@/lib/api-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-client')>();
  return { ...actual, fetchCanonicalQuestionResolution: vi.fn().mockRejectedValue(new Error('offline')) };
});

const question = 'Will global battery storage exceed 1200 GW before 2029?';
const probability = (p: number) => ({
  probability: p, complementProbability: 1 - p, logProbability: Math.log(p),
  logComplementProbability: Math.log1p(-p), status: 'interior-normal',
});
function result(kind: 'empirical' | 'baseline' | 'partial-empirical' | 'partial-baseline' | 'abstain') {
  const abstain = kind === 'abstain';
  const partial = kind.startsWith('partial');
  const baseline = kind.includes('baseline');
  const distribution = abstain ? null : baseline ? [probability(0.5), probability(0.5)] : [probability(0.3), probability(0.7)];
  return {
    outcomeKind: abstain ? 'honest-abstention' : partial ? 'partial-execution' : baseline ? 'structural-baseline-forecast' : 'empirical-forecast',
    forecastKind: abstain ? 'abstained' : baseline ? 'structural-baseline-only' : 'empirical-forecast',
    isEmpiricalForecast: !baseline && !abstain, partialExecution: partial, pipelineInvoked: true,
    pipelineStatus: abstain ? 'honest-abstention' : partial ? 'partial-execution' : baseline ? 'structural-baseline-forecast' : 'successful-empirical-forecast',
    footingTier: abstain ? 'insufficient-basis-abstain' : baseline ? 'structural-symmetry-baseline-only' : 'defensible-low-confidence-exploratory',
    calibrationStatus: 'unverified-no-out-of-sample-evaluation', pipelineVersion: '2B-1.0.0',
    probabilityDistribution: distribution, ...(abstain ? { abstentionReason: 'no-defensible-theoretical-or-empirical-basis' } : {}),
    missingComponents: [], clarifyingQuestions: [],
    canonicalResolution: { draftCanonicalQuestion: question },
    pipeline: {
      outcomeSpace: { kind: 'binary', outcomeLabels: ['Yes', 'No'], horizonStartsAt: '2026-01-01T00:00:00Z', horizonEndsAt: '2029-12-31T23:59:59Z', eventDefinitionHash: 'sha256:abc' },
      probabilityDistribution: distribution,
      methods: { executedMethodIds: ['test-method'], skippedMethods: partial ? [{ methodId: 'skipped-method' }] : [], methodExecutionFailures: [] },
      evidenceCollection: { status: 'succeeded-with-evidence', retrievedEvidenceCount: 2, validatedQuantitativeEvidenceCount: 1,
        evidenceReferences: [{ title: 'Source title', publisher: 'Publisher', url: 'https://example.org/source' }] },
      uncertaintyDecomposition: { categoryDecompositions: [{ outcomeLabel: 'Yes', aleatoricVariance: 0.1, withinMethodParametricVariance: 0.03,
        betweenMethodDisagreementVariance: 0.02, parametricInterval: { kind: 'available', interval: { level: 0.9, lower: 0.1, median: 0.3, upper: 0.5, parameterName: 'theta', interpretation: 'epistemic-parameter-uncertainty-not-outcome-frequency' } } }] },
      limitations: ['Limited evidence'], missingRequirements: [],
    },
  };
}
const response = (body: unknown, status = 200, headers?: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers });

async function openExplore() {
  render(<MemoryRouter initialEntries={[`/explore?q=${encodeURIComponent(question)}`]}><Explore /></MemoryRouter>);
  await screen.findByRole('heading', { name: /what your question contains/i }, { timeout: 3000 });
  return userEvent.setup();
}

afterEach(() => vi.unstubAllGlobals());

describe('Explore forecast integration', () => {
  it('accepts a new question, analyses it first and does not request a forecast automatically', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(result('empirical')));
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={['/explore']}><Explore /></MemoryRouter>);
    await user.type(screen.getByRole('textbox', { name: 'Your question' }), question);
    await user.click(screen.getByRole('button', { name: /consult the oracle/i }));
    expect(await screen.findByRole('heading', { name: /what your question contains/i }, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText('Question reading')).toBeInTheDocument();
    expect(screen.queryByText('Demonstration reading')).not.toBeInTheDocument();
    expect(screen.getByText(/No forecast produced by this reading/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Request forecast' }));
    expect(await screen.findByRole('heading', { name: 'Empirical forecast' })).toBeInTheDocument();
    expect(fetchMock.mock.calls[0][1].body).toBe(JSON.stringify({ question }));
  });

  it('waits for explicit request, sends only the question and renders the actual result', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(result('empirical')));
    vi.stubGlobal('fetch', fetchMock);
    const user = await openExplore();
    expect(fetchMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Request forecast' }));
    const panel = screen.getByRole('region', { name: 'Request a forecast' });
    expect(await within(panel).findByRole('heading', { name: 'Empirical forecast' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe('/v1/forecasts');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', body: JSON.stringify({ question }) });
    expect(within(panel).getByText('30%')).toBeInTheDocument();
    expect(within(panel).getByText('70%')).toBeInTheDocument();
    expect(within(panel).getByText('unverified-no-out-of-sample-evaluation')).toBeInTheDocument();
    expect(within(panel).getByText(/test-method/)).toBeInTheDocument();
    expect(within(panel).getByText('Limited evidence')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'Source title' })).toHaveAttribute('href', 'https://example.org/source');
    expect(within(panel).getByText(/not an official publication/i)).toBeInTheDocument();
    await user.click(within(panel).getByText('Uncertainty'));
    expect(within(panel).getByText(/90% credible interval for parameter theta/i)).toBeInTheDocument();
  });

  it.each([
    ['baseline', 'Structural baseline', /not an empirical forecast/i],
    ['partial-empirical', 'Partial execution', /surviving result is empirical/i],
    ['partial-baseline', 'Partial execution', /non-empirical structural baseline/i],
  ] as const)('labels %s without confusing its basis', async (kind, title, notice) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(result(kind))));
    const user = await openExplore();
    await user.click(screen.getByRole('button', { name: 'Request forecast' }));
    const panel = screen.getByRole('region', { name: 'Request a forecast' });
    expect(await within(panel).findByRole('heading', { name: title })).toBeInTheDocument();
    expect(within(panel).getByText(notice)).toBeInTheDocument();
    if (kind.startsWith('partial')) expect(within(panel).getByText(/skipped-method/)).toBeInTheDocument();
  });

  it('does not display numerical underflow or saturation as exact certainty', async () => {
    const body = result('empirical');
    const extreme = [
      { probability: 0, complementProbability: 1, logProbability: -800, logComplementProbability: 0, status: 'underflow-to-zero' },
      { probability: 1, complementProbability: 0, logProbability: 0, logComplementProbability: -800, status: 'saturated-to-one' },
    ];
    body.probabilityDistribution = extreme;
    body.pipeline.probabilityDistribution = extreme;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(body)));
    const user = await openExplore();
    await user.click(screen.getByRole('button', { name: 'Request forecast' }));
    expect(await screen.findByText(/not exact zero/i)).toBeInTheDocument();
    expect(screen.getByText(/rounded, not exact/i)).toBeInTheDocument();
  });

  it.each(['before', 'pipeline'] as const)('explains %s abstention without a probability', async (path) => {
    const body = path === 'pipeline' ? result('abstain') : {
      outcomeKind: 'honest-abstention', forecastKind: 'abstained', isEmpiricalForecast: false,
      pipelineInvoked: false, footingTier: 'insufficient-basis-abstain', probabilityDistribution: null,
      abstentionReason: 'expired-horizon', missingComponents: ['horizon'], clarifyingQuestions: ['What is the deadline?'],
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(body)));
    const user = await openExplore();
    await user.click(screen.getByRole('button', { name: 'Request forecast' }));
    const panel = screen.getByRole('region', { name: 'Request a forecast' });
    expect(await within(panel).findByRole('heading', { name: 'Abstention' })).toBeInTheDocument();
    expect(within(panel).getByText(/no probability was produced/i)).toBeInTheDocument();
    expect(within(panel).queryByLabelText('Forecast distribution')).not.toBeInTheDocument();
    if (path === 'before') expect(within(panel).getByText('What is the deadline?')).toBeInTheDocument();
  });

  it('shows service errors, honours retry delay, and retries only when requested', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(response({ error: 'provider_rate_limited', retryable: true, retryAfterMs: 100 }, 429))
      .mockResolvedValueOnce(response(result('empirical')));
    vi.stubGlobal('fetch', fetchMock);
    const user = await openExplore();
    await user.click(screen.getByRole('button', { name: 'Request forecast' }));
    expect(await screen.findByText(/provider quota is limited/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled(), { timeout: 2500 });
    expect(fetchMock).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Empirical forecast' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not display a probability from an invalid response and allows a manual retry', async () => {
    const body = result('empirical');
    body.pipeline.outcomeSpace.outcomeLabels = ['Yes', 'No', 'Other'];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(body)));
    const user = await openExplore();
    await user.click(screen.getByRole('button', { name: 'Request forecast' }));
    expect(await screen.findByText(/response that could not be used/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Forecast distribution')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  it('does not offer a retry for a non-retryable provider configuration error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ error: 'provider_auth_error', retryable: false }, 502)));
    const user = await openExplore();
    await user.click(screen.getByRole('button', { name: 'Request forecast' }));
    expect(await screen.findByText(/provider is not available or is not configured/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('prevents duplicate submissions and discards an in-flight result when the question is edited', async () => {
    let finish: (value: Response) => void = () => {};
    const fetchMock = vi.fn().mockImplementation(() => new Promise<Response>((resolve) => { finish = resolve; }));
    vi.stubGlobal('fetch', fetchMock);
    const user = await openExplore();
    await user.click(screen.getByRole('button', { name: 'Request forecast' }));
    expect(screen.getByText(/requesting a forecast/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Request forecast' })).not.toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Your question' }), ' changed');
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => finish(response(result('empirical'))));
    expect(screen.queryByRole('heading', { name: 'Empirical forecast' })).not.toBeInTheDocument();
    expect(screen.getByText(/submit the edited question/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
