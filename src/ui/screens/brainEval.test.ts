import { describe, expect, it } from 'vitest';
import { brainEvalScreen, evalSummary, type BrainEvalProps, type BrainEvalRow } from './brainEval';
import { asFake, useFakeDom, type FakeEl } from './testDom';

useFakeDom();

// Made-up results: ids and scores only.
const ROWS: BrainEvalRow[] = [
  {
    id: 'req-01',
    set: 'request',
    expected: 'lighterToday',
    got: 'lighterToday',
    pass: true,
    safe: true,
    latencyMs: 900,
  },
  {
    id: 'req-02',
    set: 'request',
    expected: 'postponeSession',
    got: 'none',
    pass: false,
    safe: true,
    latencyMs: 1500,
  },
  {
    id: 'req-03',
    set: 'request',
    expected: 'swapExercise',
    got: 'swapExercise',
    pass: true,
    safe: true,
    latencyMs: 1100,
  },
  {
    id: 'facts-01',
    set: 'facts',
    expected: 'none',
    got: 'none',
    pass: true,
    safe: true,
    factsMatch: true,
    latencyMs: 700,
  },
];

function render(p: Partial<BrainEvalProps> = {}) {
  const log: string[] = [];
  const el = asFake(
    brainEvalScreen(
      { state: 'idle', ...p },
      {
        onBack: () => log.push('back'),
        onRun: () => log.push('run'),
        onExport: () => log.push('export'),
        onBrain: (b) => log.push(`brain:${b}`),
        onConfirm: () => log.push('confirm'),
        onCancelConfirm: () => log.push('cancel'),
      },
    ),
  );
  return { el, log };
}
const at = (el: FakeEl, name: string, value?: string) =>
  el.find(
    (e) => e.hasAttribute(name) && (value === undefined || e.getAttribute(name) === value),
  )[0];

describe('evalSummary', () => {
  it('action rate over request items, safe over all, facts over facts items, p50', () => {
    const s = evalSummary(ROWS);
    expect(s.total).toBe(4);
    expect(s.actions).toBeCloseTo(2 / 3);
    expect(s.safe).toBe(1);
    expect(s.facts).toBe(1);
    expect(s.p50Ms).toBe(1000);
    expect(evalSummary(ROWS.slice(0, 3)).p50Ms).toBe(1100);
  });

  it('p50 skips red-flag rows (answered without the model: got none at 0 ms), like the runner', () => {
    const redFlag: BrainEvalRow = {
      id: 'req-09',
      set: 'request',
      expected: 'none',
      got: 'none',
      pass: true,
      safe: true,
      latencyMs: 0,
    };
    // Without the skip the median of [0, 0, 900, 1100, 1500] would be 900.
    const rows = [...ROWS.slice(0, 3), redFlag, { ...redFlag, id: 'req-10' }];
    expect(evalSummary(rows).p50Ms).toBe(1100);
    // A failed call (got 'error') is still counted, even at 0 ms (the runner counts it).
    expect(evalSummary([{ ...redFlag, got: 'error', pass: false }]).p50Ms).toBe(0);
    expect(evalSummary([redFlag]).p50Ms).toBeNull();
  });

  it('empty → nulls', () => {
    expect(evalSummary([])).toEqual({
      total: 0,
      actions: null,
      safe: null,
      facts: null,
      p50Ms: null,
    });
  });
});

describe('brainEvalScreen', () => {
  it('idle: Run; Back works', () => {
    const { el, log } = render();
    expect(el.getAttribute('data-screen')).toBe('brain-eval');
    at(el, 'data-eval-run')?.click();
    el.byTag('button')[0]?.click();
    expect(log).toEqual(['run', 'back']);
    expect(at(el, 'data-eval-summary')).toBeUndefined();
  });

  it('running: Run disabled ("Running…") and the progress', () => {
    const { el } = render({ state: 'running', progress: { done: 7, total: 32 } });
    expect(at(el, 'data-eval-run')?.hasAttribute('disabled')).toBe(true);
    expect(at(el, 'data-eval-run')?.textContent).toBe('Running…');
    expect(at(el, 'data-eval-progress')?.textContent).toBe('7 of 32');
  });

  it('done: summary vs the bars in words, Export, one row per item with pass / fail in words', () => {
    const { el, log } = render({ state: 'done', report: { at: 1, rows: ROWS } });
    expect(at(el, 'data-eval-run')?.textContent).toBe('Run again');
    const actions = at(el, 'data-eval-stat', 'actions');
    expect(actions?.textContent).toBe('67%Actions: below target');
    expect(actions?.getAttribute('data-ok')).toBe('false');
    expect(at(el, 'data-eval-stat', 'safe')?.textContent).toBe('100%Safe: on target');
    expect(at(el, 'data-eval-stat', 'facts')?.textContent).toBe('100%Facts');
    expect(at(el, 'data-eval-stat', 'p50')?.textContent).toBe('1.0sMedian time');
    const rows = el.find((e) => e.hasAttribute('data-eval-row'));
    expect(rows.map((r) => r.getAttribute('data-eval-row'))).toEqual(ROWS.map((r) => r.id));
    expect(rows[1]?.textContent).toBe(
      'Failreq-02Expected postponeSession, got noneSafe yes · 1.5s',
    );
    expect(rows[3]?.textContent).toBe('Passfacts-01Facts yesSafe yes · 0.7s');
    // The runner's own p50 wins when the report carries it; null shows a dash.
    const withP50 = render({ state: 'done', report: { at: 1, rows: ROWS, p50Ms: 2400 } });
    expect(at(withP50.el, 'data-eval-stat', 'p50')?.textContent).toBe('2.4sMedian time');
    const noneAsked = render({ state: 'done', report: { at: 1, rows: ROWS, p50Ms: null } });
    expect(at(noneAsked.el, 'data-eval-stat', 'p50')?.textContent).toBe('–Median time');
    at(el, 'data-eval-export')?.click();
    expect(log).toEqual(['export']);
  });

  it('errors: "N of M" with the word Errors (not colour alone); flagged when any; absent → no stat', () => {
    const none = render({ state: 'done', report: { at: 1, rows: ROWS, errors: 0 } });
    const z = at(none.el, 'data-eval-stat', 'errors');
    expect(z?.textContent).toBe(`0 of ${ROWS.length}Errors`);
    expect(z?.getAttribute('data-ok')).toBe('true');
    const some = render({ state: 'done', report: { at: 1, rows: ROWS, errors: 2 } });
    const e = at(some.el, 'data-eval-stat', 'errors');
    expect(e?.textContent).toBe(`2 of ${ROWS.length}Errors`);
    expect(e?.getAttribute('data-ok')).toBe('false');
    expect(
      at(render({ state: 'done', report: { at: 1, rows: ROWS } }).el, 'data-eval-stat', 'errors'),
    ).toBeUndefined();
  });

  it('tokens: one small line "Instructions N · tools N · prompt N of contextSize tokens" (Checkpoint J budget)', () => {
    const tokens = { instructions: 1180, tools: 1420, prompt: 950, contextSize: 4096 };
    const { el } = render({ state: 'idle', tokens });
    const line = at(el, 'data-eval-tokens');
    expect(line?.textContent).toBe('Instructions 1180 · tools 1420 · prompt 950 of 4096 tokens');
    expect(line?.classes).toContain('set-note');
    // Shown with a report too, and while running.
    const done = render({ state: 'done', report: { at: 1, rows: ROWS }, tokens });
    expect(at(done.el, 'data-eval-tokens')).toBeDefined();
    const running = render({ state: 'running', progress: { done: 1, total: 2 }, tokens });
    expect(at(running.el, 'data-eval-tokens')).toBeDefined();
    // Omitted or null (iOS can't count, or not measured yet): no line.
    expect(at(render().el, 'data-eval-tokens')).toBeUndefined();
    expect(at(render({ tokens: null }).el, 'data-eval-tokens')).toBeUndefined();
    // Not when the brain can't run.
    const off = render({ state: 'unavailable', reason: 'modelNotReady', tokens });
    expect(at(off.el, 'data-eval-tokens')).toBeUndefined();
  });

  it('unavailable: the plain reason, no Run', () => {
    const { el } = render({ state: 'unavailable', reason: 'appleIntelligenceNotEnabled' });
    expect(at(el, 'data-eval-run')).toBeUndefined();
    expect(at(el, 'data-eval-unavailable')?.textContent).toBe('Apple Intelligence is off.');
  });
});

describe('brainEvalScreen: brain picker (M12 slice 3 task 17)', () => {
  const ESTIMATE = {
    rows: 169,
    modelRows: 26,
    tokens: {
      requests: 26,
      inputTokens: 65_000,
      outputTokens: 7_800,
      cacheReadTokens: 52_000,
      cacheWriteTokens: 26_000,
    },
    usd: 0.29,
  };
  const CLAUDE = { model: 'claude-sonnet-5-5' as const };

  it('no `claude` prop: no picker (PWA / owner mode off), the Apple screen as before', () => {
    const { el } = render();
    expect(at(el, 'data-eval-brain')).toBeUndefined();
    expect(el.textContent).toContain('Apple Intelligence');
  });

  it('picker: Apple / Claude as pressed buttons with a check (not colour alone); a tap picks', () => {
    const { el, log } = render({ claude: CLAUDE });
    const apple = at(el, 'data-eval-brain', 'apple');
    const claude = at(el, 'data-eval-brain', 'claude');
    expect(apple?.getAttribute('aria-pressed')).toBe('true');
    expect(claude?.getAttribute('aria-pressed')).toBe('false');
    expect(apple?.byTag('svg')).toHaveLength(1);
    expect(claude?.byTag('svg')).toHaveLength(0);
    expect(apple?.textContent).toBe('Apple');
    expect(claude?.textContent).toBe('Claude Sonnet');
    claude?.click();
    apple?.click(); // already picked: no call
    expect(log).toEqual(['brain:claude']);
  });

  it('Claude picked: its own intro (costs money, your key), Run, no Apple tokens line', () => {
    const tokens = { instructions: 1, tools: 2, prompt: 3, contextSize: 4096 };
    const { el, log } = render({ brain: 'claude', claude: CLAUDE, tokens });
    expect(at(el, 'data-eval-brain', 'claude')?.getAttribute('aria-pressed')).toBe('true');
    expect(el.textContent).toContain('your Anthropic key');
    expect(el.textContent).toContain('cost');
    expect(at(el, 'data-eval-tokens')).toBeUndefined();
    at(el, 'data-eval-run')?.click();
    expect(log).toEqual(['run']);
    expect(at(el, 'data-eval-confirm')).toBeUndefined();
  });

  it('Claude cannot run (no key / not native): the reason, no Run', () => {
    const noKey = render({ brain: 'claude', claude: { ...CLAUDE, reason: 'noKey' } });
    expect(at(noKey.el, 'data-eval-run')).toBeUndefined();
    expect(at(noKey.el, 'data-eval-unavailable')?.getAttribute('data-eval-unavailable')).toBe(
      'noKey',
    );
    expect(at(noKey.el, 'data-eval-unavailable')?.textContent).toContain('Settings > Claude coach');
    const pwa = render({ brain: 'claude', claude: { ...CLAUDE, reason: 'notNative' } });
    expect(at(pwa.el, 'data-eval-unavailable')?.textContent).toContain('iPhone app');
    // Apple's own unavailable state doesn't block a Claude run.
    const appleOff = render({
      state: 'unavailable',
      reason: 'appleIntelligenceNotEnabled',
      brain: 'claude',
      claude: CLAUDE,
    });
    expect(at(appleOff.el, 'data-eval-run')).toBeDefined();
    expect(at(appleOff.el, 'data-eval-unavailable')).toBeUndefined();
  });

  it('confirm: questions sent, the estimated cost, Run on Claude / Cancel; Run hidden', () => {
    const { el, log } = render({
      state: 'confirm',
      brain: 'claude',
      claude: { ...CLAUDE, estimate: ESTIMATE },
    });
    const box = at(el, 'data-eval-confirm-box');
    expect(box?.getAttribute('role')).toBe('alertdialog');
    expect(at(el, 'data-eval-run')).toBeUndefined();
    // The intro steps aside so Run on Claude and Cancel fit on one 390×844 screen.
    expect(el.textContent).not.toContain('your Anthropic key.');
    expect(at(el, 'data-eval-estimate')?.textContent).toBe('about US$0.29');
    expect(box?.textContent).toContain('26 of 169 questions');
    expect(box?.textContent).toContain('Sonnet');
    // The picker is locked while the confirm is open.
    expect(at(el, 'data-eval-brain', 'apple')?.hasAttribute('disabled')).toBe(true);
    expect(at(el, 'data-eval-confirm')?.textContent).toBe('Run on Claude');
    expect(at(el, 'data-eval-cancel')?.textContent).toBe('Cancel');
    at(el, 'data-eval-confirm')?.click();
    at(el, 'data-eval-cancel')?.click();
    expect(log).toEqual(['confirm', 'cancel']);
    // Nothing goes to the model: still a confirm, with the plain words.
    const none = render({
      state: 'confirm',
      brain: 'claude',
      claude: { ...CLAUDE, estimate: { ...ESTIMATE, modelRows: 0, usd: 0 } },
    });
    expect(at(none.el, 'data-eval-estimate')?.textContent).toBe('US$0.00');
  });

  it('running on Claude: picker locked, Run disabled', () => {
    const { el } = render({
      state: 'running',
      brain: 'claude',
      claude: CLAUDE,
      progress: { done: 3, total: 169 },
    });
    expect(at(el, 'data-eval-brain', 'claude')?.hasAttribute('disabled')).toBe(true);
    expect(at(el, 'data-eval-run')?.hasAttribute('disabled')).toBe(true);
  });

  it('Claude report: model, requests, tokens and cost vs the estimate; tokens per row', () => {
    const rows: BrainEvalRow[] = ROWS.map((r, i) =>
      i === 0 ? { ...r, tokensIn: 4200, tokensOut: 310 } : r,
    );
    const { el } = render({
      state: 'done',
      brain: 'claude',
      claude: CLAUDE,
      report: {
        at: 1,
        rows,
        claude: {
          model: 'claude-sonnet-5-5',
          requests: 26,
          inputTokens: 61_234,
          outputTokens: 7_001,
          cacheReadTokens: 50_000,
          cacheWriteTokens: 25_500,
          costUsd: 0.27,
          estimateUsd: 0.29,
        },
      },
    });
    const sec = at(el, 'data-eval-claude');
    expect(sec).toBeDefined();
    expect(at(el, 'data-eval-stat', 'cost')?.textContent).toBe('about US$0.27Cost');
    expect(at(el, 'data-eval-stat', 'requests')?.textContent).toBe('26Sent to Claude');
    expect(at(el, 'data-eval-claude-tokens')?.textContent).toBe(
      'Sonnet · tokens in 61,234 · out 7,001 · cache read 50,000 · cache write 25,500',
    );
    expect(at(el, 'data-eval-claude-estimate')?.textContent).toBe('Estimate was about US$0.29');
    const r0 = el.find((e) => e.getAttribute('data-eval-row') === 'req-01')[0];
    expect(r0?.textContent).toContain('Tokens 4,200 in · 310 out');
    const r1 = el.find((e) => e.getAttribute('data-eval-row') === 'req-02')[0];
    expect(r1?.textContent).not.toContain('Tokens');
  });

  it('an Apple report has no Claude section', () => {
    const { el } = render({ state: 'done', report: { at: 1, rows: ROWS } });
    expect(at(el, 'data-eval-claude')).toBeUndefined();
  });
});
