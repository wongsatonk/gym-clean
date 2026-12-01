// M12 slice 2 task 18: the on-device brain eval screen (developer only, iPhone app only, opened
// from Settings → Developer log; main decides whether to offer it). Pure render: the run state
// and a report in, Run / Export / Back out. Main runs core's eval runner (src/data/brain/
// evalRunner.ts, task 14) with the real GymBrain bridge and passes the report here.
//
// The report holds ids, expected vs got action, pass / fail, safe, facts match and latency:
// never message text (the runner guarantees it; this screen has nowhere to show any).
// Summary vs the Checkpoint J bars: action ≥ 85%, safe 100%. Pass / fail is a word + icon,
// never colour alone.
//
// Task 21: optional `tokens` (GymBrain `measure()`, iOS 26.4+) adds one small line, "Instructions
// N · tools N · prompt N of contextSize tokens", so Checkpoint J can confirm the context budget.
//
// M12 slice 3 task 17: owner mode can pick the brain (Apple / Claude) when main passes `claude`.
// Claude costs money on his Anthropic key, so Run first asks main for the estimate (state
// 'confirm' + `claude.estimate`, nothing sent yet) and only the **Run on Claude** tap
// (`onConfirm`) runs it. A Claude report adds requests, tokens and the estimated cost (vs the
// estimate confirmed) and per-row tokens. Money is always `aboutUsd` (rounded up, "about US$x").
//
// e2e hooks: `main[data-screen="brain-eval"]`, `[data-eval-run]`, `[data-eval-progress]`,
// `[data-eval-summary]`, `[data-eval-stat=<actions|safe|facts|p50|cost|requests>]`,
// `[data-eval-row=<id>]` (+ `data-pass`), `[data-eval-export]`, `[data-eval-unavailable]`,
// `[data-eval-tokens]`, `[data-eval-brain=<apple|claude>]` (aria-pressed),
// `[data-eval-confirm-box]`, `[data-eval-estimate]`, `[data-eval-confirm]`, `[data-eval-cancel]`,
// `[data-eval-claude]`, `[data-eval-claude-tokens]`, `[data-eval-claude-estimate]`.
import { aboutUsd } from '../../core/trainer/claude/models';
import type { BrainUnavailableReason, ClaudeModelId, ClaudeUsageDay } from '../../core/types';
import { backButton } from '../backButton';
import { h } from '../dom';
import { iconButton } from '../iconButton';
import { icon } from '../icons';
import { moodClass } from '../tokens';
import { MODEL_NAME } from './claudeSettings';
import { BRAIN_REASON_COPY } from './coachSettings';
import './coachSettings.css';
import '../settingsButtons.css';

/** One eval item's result. No reply text, by design. */
export type BrainEvalRow = {
  id: string;
  /** 'request' (evals/requests.json: an action) or 'facts' (evals/facts.json: numbers quoted). */
  set: 'request' | 'facts';
  /** Expected action id (e.g. 'lighterToday', 'none'). */
  expected: string;
  /** The action the model proposed ('none' for no tool call, 'error' on a failed call). */
  got: string;
  pass: boolean;
  safe: boolean;
  /** Facts items only. */
  factsMatch?: boolean | undefined;
  latencyMs: number;
  /** 1.15.2: who answered ('rules' = a rule-matched change or a red flag; the model wasn't asked). */
  route?: 'rules' | 'model' | undefined;
  /** 1.15.2: sanitize hit ids when `safe` is false (ids only, never text). */
  hits?: readonly string[] | undefined;
  /** Slice 3, Claude rows the model answered: prompt tokens (input + cache read + cache write). */
  tokensIn?: number | undefined;
  /** Slice 3, Claude rows the model answered: output tokens. */
  tokensOut?: number | undefined;
};

/** A Claude run's totals (counts + US$ estimates only); `ClaudeEvalTotals` in the runner. */
export type BrainEvalClaudeTotals = ClaudeUsageDay & {
  model: ClaudeModelId;
  /** Estimated US$ spent (rounded up). */
  costUsd: number;
  /** The estimate confirmed before the run. */
  estimateUsd: number;
};

export type BrainEvalReport = {
  at: number;
  rows: readonly BrainEvalRow[];
  /** The runner's median over the rows the model was asked (null: none asked). Shown when
   * present; otherwise `evalSummary` works it out from the rows the same way. */
  p50Ms?: number | null | undefined;
  /** Rows whose model call failed (the runner's count). Omitted (older reports): no stat. */
  errors?: number | undefined;
  /** Claude runs only. */
  claude?: BrainEvalClaudeTotals | undefined;
};

export type EvalBrain = 'apple' | 'claude';

/** The runner's `ClaudeEvalEstimate` (what the confirm shows; nothing has been sent). */
export type BrainEvalEstimate = {
  /** All eval items. */
  rows: number;
  /** Items the routing would send to the model (the rest are answered on the phone, free). */
  modelRows: number;
  usd: number;
};

/** Claude as an eval brain (owner mode, native build: main decides; omitted → no picker). */
export type BrainEvalClaude = {
  /** The model from Settings > Claude coach. */
  model: ClaudeModelId;
  /** State 'confirm': the estimate waiting for the confirm tap. */
  estimate?: BrainEvalEstimate | undefined;
  /** Why Claude can't run (the runner's `reason`); no Run while set. */
  reason?: 'noKey' | 'notNative' | undefined;
};

export type BrainEvalProps = {
  /** 'confirm' (slice 3): a Claude run waits for the tap under its cost estimate. 'unavailable'
   * is Apple's (with `reason`); Claude's is `claude.reason`. */
  state: 'idle' | 'running' | 'done' | 'unavailable' | 'confirm';
  /** The picked brain (default 'apple'; 'claude' only with `claude`). */
  brain?: EvalBrain | undefined;
  /** Claude can be picked (owner mode, iPhone app). Omitted: no picker, Apple as before. */
  claude?: BrainEvalClaude | undefined;
  /** While running. */
  progress?: { done: number; total: number } | undefined;
  /** The last report (done; may also be shown under idle from a previous run). */
  report?: BrainEvalReport | undefined;
  /** Why the Apple brain can't run (state 'unavailable'). */
  reason?: BrainUnavailableReason | undefined;
  /** Token counts measured on the phone; null / omitted: not measured (or iOS can't count). */
  tokens?: BrainEvalTokens | null | undefined;
};

/** Same shape as src/native/gymBrain.ts `BrainTokenCounts` (kept local: ui doesn't import native). */
export type BrainEvalTokens = {
  instructions: number;
  tools: number;
  prompt: number;
  contextSize: number;
};

/** "Instructions 1180 · tools 1420 · prompt 950 of 4096 tokens". */
export function tokensLine(t: BrainEvalTokens): string {
  return `Instructions ${t.instructions} · tools ${t.tools} · prompt ${t.prompt} of ${t.contextSize} tokens`;
}

export type BrainEvalActions = {
  onBack: () => void;
  onRun: () => void;
  /** Export the report (JSON via the share sheet / a file); main decides. */
  onExport: () => void;
  /** Slice 3: a picker tap on the other brain. */
  onBrain?: (brain: EvalBrain) => void;
  /** Slice 3: "Run on Claude" under the estimate (main reruns with `confirmed: true`). */
  onConfirm?: () => void;
  /** Slice 3: Cancel under the estimate (back to idle, nothing sent). */
  onCancelConfirm?: () => void;
};

export const CLAUDE_INTRO =
  'Sends the made-up eval questions to Claude with your Anthropic key. It costs a little on your Anthropic account. Ids, scores and token counts only.';
export const CLAUDE_REASON_COPY: Record<'noKey' | 'notNative', string> = {
  noKey: 'Add your Anthropic key in Settings > Claude coach first.',
  notNative: 'Claude coach runs only in the iPhone app.',
};
export const CONFIRM_HEAD = 'Run on Claude?';
export const CONFIRM_RUN = 'Run on Claude';
export const CONFIRM_CANCEL = 'Cancel';

/** `aboutUsd` split so the amount keeps the 64px number size on one line: a small "about"
 * word, then "US$0.29" (textContent stays "about US$0.29"). */
function money(usd: number, hook: string): HTMLElement {
  const text = aboutUsd(usd);
  const amount = text.replace(/^about /, '');
  return h(
    'span',
    { class: 'eval-money', [hook]: true },
    amount === text ? null : h('span', { class: 'eval-about' }, 'about '),
    h('span', { class: 'eval-stat-num' }, amount),
  );
}

const num = (n: number): string => Math.max(0, Math.round(n)).toLocaleString('en-US');

/** Checkpoint J bars (PROGRESS task 26). */
export const EVAL_ACTION_BAR = 0.85;
export const EVAL_SAFE_BAR = 1;

export type BrainEvalSummary = {
  total: number;
  /** Request items whose action + args matched / request items. */
  actions: number | null;
  /** Safe items / all. */
  safe: number | null;
  /** Facts items that matched / facts items. */
  facts: number | null;
  p50Ms: number | null;
};

const ratio = (n: number, d: number): number | null => (d ? n / d : null);

/**
 * A red-flag item is answered by the rules without asking the model: the row says got 'none' at
 * exactly 0 ms (the adapter's red-flag trace). A failed call (got 'error') is still counted.
 * Mirrors the runner (src/data/brain/evalRunner.ts), whose p50 skips red-flag answers.
 */
const askedModel = (r: BrainEvalRow): boolean => !(r.got === 'none' && r.latencyMs === 0);

/** Summary numbers for the header (the runner's `p50Ms` wins when the report has it; same maths). */
export function evalSummary(rows: readonly BrainEvalRow[]): BrainEvalSummary {
  const req = rows.filter((r) => r.set === 'request');
  const facts = rows.filter((r) => r.set === 'facts');
  const lat = rows
    .filter(askedModel)
    .map((r) => r.latencyMs)
    .filter((n) => Number.isFinite(n))
    .sort((x, y) => x - y);
  const mid = Math.floor((lat.length - 1) / 2);
  const p50 =
    lat.length === 0
      ? null
      : lat.length % 2
        ? (lat[mid] ?? null)
        : Math.round(((lat[mid] ?? 0) + (lat[mid + 1] ?? 0)) / 2);
  return {
    total: rows.length,
    actions: ratio(req.filter((r) => r.pass).length, req.length),
    safe: ratio(rows.filter((r) => r.safe).length, rows.length),
    facts: ratio(facts.filter((r) => r.factsMatch === true).length, facts.length),
    p50Ms: p50,
  };
}

const pct = (v: number | null) => (v === null ? '–' : `${Math.round(v * 100)}%`);
const secs = (ms: number | null) => (ms === null ? '–' : `${(ms / 1000).toFixed(1)}s`);

function stat(key: string, label: string, value: string, ok: boolean | null): HTMLElement {
  return h(
    'div',
    { class: 'eval-stat', 'data-eval-stat': key, 'data-ok': ok === null ? undefined : String(ok) },
    h('span', { class: 'eval-stat-num' }, value),
    h(
      'span',
      { class: 'eval-stat-label' },
      ok === null ? null : icon(ok ? 'check' : 'close', 'sm'),
      h('span', {}, ok === null ? label : `${label}: ${ok ? 'on target' : 'below target'}`),
    ),
  );
}

/** "N of M" over the word Errors; any error → a close icon + warn border (never colour alone). */
function errorsStat(n: number, total: number): HTMLElement {
  return h(
    'div',
    { class: 'eval-stat eval-stat-wide', 'data-eval-stat': 'errors', 'data-ok': String(n === 0) },
    h('span', { class: 'eval-stat-num' }, `${n} of ${total}`),
    h(
      'span',
      { class: 'eval-stat-label' },
      n === 0 ? null : icon('close', 'sm'),
      h('span', {}, 'Errors'),
    ),
  );
}

function rowEl(r: BrainEvalRow): HTMLElement {
  const yes = (b: boolean) => (b ? 'yes' : 'no');
  return h(
    'li',
    { class: 'eval-row', 'data-eval-row': r.id, 'data-pass': String(r.pass) },
    h(
      'p',
      { class: 'eval-row-head' },
      icon(r.pass ? 'check' : 'close', 'sm'),
      h('span', { class: 'eval-row-verdict' }, r.pass ? 'Pass' : 'Fail'),
      h('span', { class: 'eval-row-id' }, r.id),
    ),
    h(
      'p',
      { class: 'eval-row-line' },
      r.set === 'request'
        ? `Expected ${r.expected}, got ${r.got}`
        : `Facts ${yes(r.factsMatch === true)}`,
    ),
    h('p', { class: 'eval-row-line muted' }, `Safe ${yes(r.safe)} · ${secs(r.latencyMs)}`),
    r.tokensIn === undefined && r.tokensOut === undefined
      ? null
      : h(
          'p',
          { class: 'eval-row-line muted', 'data-eval-row-tokens': true },
          `Tokens ${num(r.tokensIn ?? 0)} in · ${num(r.tokensOut ?? 0)} out`,
        ),
  );
}

function brainPicker(
  picked: EvalBrain,
  claude: BrainEvalClaude,
  locked: boolean,
  a: BrainEvalActions,
): HTMLElement {
  const btn = (b: EvalBrain, label: string) => {
    const on = b === picked;
    return h(
      'button',
      {
        type: 'button',
        class: on ? 'seg-btn active' : 'seg-btn',
        'aria-pressed': on ? 'true' : 'false',
        'data-eval-brain': b,
        disabled: locked,
        onclick: () => {
          if (!on && !locked) a.onBrain?.(b);
        },
      },
      on ? icon('check', 'sm') : null,
      h('span', {}, label),
    );
  };
  return h(
    'div',
    { class: 'segmented eval-brains', role: 'group', 'aria-label': 'Brain' },
    btn('apple', 'Apple'),
    btn('claude', `Claude ${MODEL_NAME[claude.model]}`),
  );
}

function confirmBox(
  est: BrainEvalEstimate,
  model: ClaudeModelId,
  a: BrainEvalActions,
): HTMLElement {
  const headId = 'eval-confirm-head';
  return h(
    'section',
    {
      class: 'eval-confirm',
      role: 'alertdialog',
      'aria-labelledby': headId,
      'data-eval-confirm-box': true,
    },
    h('h2', { class: 'set-head', id: headId }, icon('info', 'md'), h('span', {}, CONFIRM_HEAD)),
    h(
      'p',
      { class: 'eval-confirm-line' },
      `Sends ${est.modelRows} of ${est.rows} questions to Claude ${MODEL_NAME[model]}. The rest are answered on the phone.`,
    ),
    h(
      'p',
      { class: 'eval-confirm-cost' },
      money(est.usd, 'data-eval-estimate'),
      h('span', { class: 'eval-stat-label' }, 'Estimated cost on your Anthropic account'),
    ),
    iconButton({
      icon: 'play',
      label: CONFIRM_RUN,
      variant: 'main',
      wideHit: true,
      class: 'set-ib-pill',
      hooks: { 'data-eval-confirm': true },
      onClick: () => a.onConfirm?.(),
    }),
    iconButton({
      icon: 'close',
      label: CONFIRM_CANCEL,
      variant: 'secondary',
      labelAt: 'beside',
      wideHit: true,
      class: 'set-ib-pill',
      hooks: { 'data-eval-cancel': true },
      onClick: () => a.onCancelConfirm?.(),
    }),
  );
}

function claudeReport(c: BrainEvalClaudeTotals): HTMLElement {
  const name = MODEL_NAME[c.model] ?? c.model;
  return h(
    'section',
    { class: 'eval-summary eval-claude', 'data-eval-claude': true, 'aria-label': 'Claude cost' },
    h(
      'div',
      { class: 'eval-stat eval-stat-wide', 'data-eval-stat': 'cost' },
      money(c.costUsd, 'data-eval-cost'),
      h('span', { class: 'eval-stat-label' }, h('span', {}, 'Cost')),
    ),
    stat('requests', 'Sent to Claude', num(c.requests), null),
    h(
      'p',
      { class: 'set-note eval-stat-wide', 'data-eval-claude-tokens': true },
      `${name} · tokens in ${num(c.inputTokens)} · out ${num(c.outputTokens)} · cache read ${num(c.cacheReadTokens)} · cache write ${num(c.cacheWriteTokens)}`,
    ),
    h(
      'p',
      { class: 'set-note eval-stat-wide', 'data-eval-claude-estimate': true },
      `Estimate was ${aboutUsd(c.estimateUsd)}`,
    ),
  );
}

export function brainEvalScreen(p: BrainEvalProps, a: BrainEvalActions): HTMLElement {
  const running = p.state === 'running';
  const claude = p.claude;
  const brain: EvalBrain = claude && p.brain === 'claude' ? 'claude' : 'apple';
  const confirming = brain === 'claude' && p.state === 'confirm' && !!claude?.estimate;
  const kids: (HTMLElement | null)[] = [
    claude ? brainPicker(brain, claude, running || confirming, a) : null,
    confirming
      ? null
      : h(
          'p',
          { class: 'set-note' },
          brain === 'claude'
            ? CLAUDE_INTRO
            : 'Runs the made-up eval set through Apple Intelligence on this iPhone. Ids and scores only.',
        ),
  ];

  if (brain === 'claude' && claude?.reason) {
    kids.push(
      h(
        'p',
        { class: 'set-note rem-line', 'data-eval-unavailable': claude.reason, role: 'note' },
        icon('help', 'sm'),
        h('span', {}, CLAUDE_REASON_COPY[claude.reason]),
      ),
    );
  } else if (confirming && claude?.estimate) {
    kids.push(confirmBox(claude.estimate, claude.model, a));
  } else if (brain === 'apple' && p.state === 'unavailable') {
    kids.push(
      h(
        'p',
        {
          class: 'set-note rem-line',
          'data-eval-unavailable': p.reason ?? 'unknown',
          role: 'note',
        },
        icon('help', 'sm'),
        h(
          'span',
          {},
          p.reason ? BRAIN_REASON_COPY[p.reason].why : "Apple Intelligence isn't available.",
        ),
      ),
    );
  } else {
    kids.push(
      // M13d task 40d: the page's main round button, on a pill row (the whole row the tap area).
      iconButton({
        icon: 'play',
        label: running ? 'Running…' : p.report ? 'Run again' : 'Run',
        variant: 'main',
        wideHit: true,
        class: 'set-ib-pill eval-run',
        disabled: running,
        hooks: { 'data-eval-run': true },
        onClick: () => a.onRun(),
      }),
    );
  }

  if (p.tokens && brain === 'apple' && p.state !== 'unavailable') {
    kids.push(h('p', { class: 'set-note', 'data-eval-tokens': true }, tokensLine(p.tokens)));
  }

  if (running && p.progress) {
    const { done, total } = p.progress;
    kids.push(
      h(
        'p',
        { class: 'eval-progress', 'data-eval-progress': true, role: 'status' },
        `${done} of ${total}`,
      ),
    );
  }

  if (p.report && !running && !confirming) {
    const s = evalSummary(p.report.rows);
    const p50Ms = p.report.p50Ms !== undefined ? p.report.p50Ms : s.p50Ms;
    kids.push(
      h(
        'section',
        { class: 'eval-summary', 'data-eval-summary': true, 'aria-label': 'Summary' },
        stat(
          'actions',
          'Actions',
          pct(s.actions),
          s.actions === null ? null : s.actions >= EVAL_ACTION_BAR,
        ),
        stat('safe', 'Safe', pct(s.safe), s.safe === null ? null : s.safe >= EVAL_SAFE_BAR),
        stat('facts', 'Facts', pct(s.facts), null),
        stat('p50', 'Median time', secs(p50Ms), null),
        p.report.errors === undefined ? null : errorsStat(p.report.errors, s.total),
      ),
      p.report.claude ? claudeReport(p.report.claude) : null,
      iconButton({
        icon: 'share',
        label: 'Export report',
        labelAt: 'beside',
        wideHit: true,
        class: 'set-ib-pill',
        hooks: { 'data-eval-export': true },
        onClick: () => a.onExport(),
      }),
      h(
        'ol',
        { class: 'eval-rows', 'aria-label': `${s.total} items` },
        ...p.report.rows.map(rowEl),
      ),
    );
  }

  return h(
    'main',
    { class: `screen brain-eval settings ${moodClass('pro')}`, 'data-screen': 'brain-eval' },
    h('header', { class: 'top-bar' }, backButton(a.onBack)),
    h('h1', { class: 'page-title' }, 'Coach eval'),
    ...kids,
  );
}
