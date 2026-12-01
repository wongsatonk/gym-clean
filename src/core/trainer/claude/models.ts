/**
 * M12 slice 3 task 7: the Claude models as data, their prices and the cost math.
 *
 * Ids, labels and prices from docs/ios-setup.md "Slice 3 API notes" (checked 2026-12-01; US$ per
 * million tokens). Pure: no network, no native code. Costs are estimates shown to the user as
 * "about US$x"; they are always rounded **up** to the cent and an unknown model is priced as the
 * most expensive one, so the app never under-reports.
 */
import type { ClaudeModelId, ClaudeUsageDay } from '../../types';

export const CLAUDE_PRICES_CHECKED_ON = '2026-12-01';

/** US$ per million tokens. `cacheWrite` is the 5-minute TTL (1.25× input). */
export type ClaudePrice = Readonly<{
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}>;

export type ClaudeModelInfo = Readonly<{
  id: ClaudeModelId;
  /** Picker label (copy). */
  label: string;
  price: ClaudePrice;
  /** Send `fallbacks: "default"` + the plugin's beta header (Sonnet/Opus only; Haiku has none). */
  refusalFallback: boolean;
  checkedOn: string;
}>;

const model = (m: Omit<ClaudeModelInfo, 'checkedOn'>): ClaudeModelInfo =>
  Object.freeze({
    ...m,
    price: Object.freeze({ ...m.price }),
    checkedOn: CLAUDE_PRICES_CHECKED_ON,
  });

/** Cheapest → best (the picker's order). */
export const CLAUDE_MODELS: readonly ClaudeModelInfo[] = Object.freeze([
  model({
    id: 'claude-haiku-5-5',
    label: 'Fast and cheapest',
    price: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    refusalFallback: false,
  }),
  model({
    id: 'claude-sonnet-5-5',
    label: 'Natural, mid cost',
    price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
    refusalFallback: true,
  }),
  model({
    id: 'claude-opus-5-5',
    label: 'Best, most expensive',
    price: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
    refusalFallback: true,
  }),
]);

/** M12-s3-q3. */
export const DEFAULT_CLAUDE_MODEL: ClaudeModelId = 'claude-sonnet-5-5';

/**
 * Haiku charges more above 100K prompt tokens; that tier isn't modelled because our prompts stay
 * far below it (pinned by a test against `HEAVY_REQUEST_CHARS`).
 */
export const HAIKU_LOW_TIER_MAX_TOKENS = 100_000;

/**
 * Provisional upper bound on a request's characters besides the tools: instructions 3,000 +
 * context 8,000 + 8 turns × 600 + the new message 1,000 + read-tool results 4,000.
 */
export const HEAVY_REQUEST_CHARS = 3_000 + 8_000 + 8 * 600 + 1_000 + 4_000;

/**
 * Provisional average tokens per question (for the picker's "per 100 questions" line and the eval
 * estimate): uncached context + messages, a short reply, the cached tools + instructions prefix
 * read on some questions and written on others. Replace with measured numbers after Checkpoint N.
 */
export const TYPICAL_QUESTION: Readonly<Omit<ClaudeUsageDay, 'requests'>> = Object.freeze({
  inputTokens: 2500,
  outputTokens: 300,
  cacheReadTokens: 2000,
  cacheWriteTokens: 1000,
});

const MOST_EXPENSIVE: ClaudeModelInfo = CLAUDE_MODELS.reduce((a, b) =>
  b.price.output > a.price.output ? b : a,
);

export function isClaudeModelId(v: unknown): v is ClaudeModelId {
  return CLAUDE_MODELS.some((m) => m.id === v);
}

/** The model's data; an unknown id gets the most expensive model (never under-reports). */
export function claudeModel(id: string): ClaudeModelInfo {
  return CLAUDE_MODELS.find((m) => m.id === id) ?? MOST_EXPENSIVE;
}

/**
 * Which model to price a reply by: the one that answered (`response.model`, a server-side fallback
 * may differ) when present, else the one asked for. Unknown → the most expensive.
 */
export function pricedModel(answered: string | undefined, asked: ClaudeModelId): ClaudeModelId {
  if (answered === undefined) return asked;
  return claudeModel(answered).id;
}

const tokens = (v: number): number => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
/** US$ per Mtok → thousandths of a dollar per Mtok (integer, so sums don't drift). */
const milli = (usd: number): number => Math.round(usd * 1000);

/**
 * Estimated US$ for these token counts on `modelId`, rounded up to the cent (any spend ≥ US$0.01).
 * Input, output, cache reads and cache writes are each priced at their own rate.
 */
export function costEstimate(totals: ClaudeUsageDay, modelId: string): number {
  return centsUp(nanoUsd(totals, modelId));
}

/** tokens × (1e-3 US$ / 1e6 tokens) = nano-dollars (integer math, so sums don't drift). */
function nanoUsd(totals: ClaudeUsageDay, modelId: string): number {
  const p = claudeModel(modelId).price;
  return (
    tokens(totals.inputTokens) * milli(p.input) +
    tokens(totals.outputTokens) * milli(p.output) +
    tokens(totals.cacheReadTokens) * milli(p.cacheRead) +
    tokens(totals.cacheWriteTokens) * milli(p.cacheWrite)
  );
}

const centsUp = (nano: number): number => Math.ceil(nano / 1e7) / 100;

/** One reply's usage, as `parseClaudeResponse` gives it (structural, so models.ts stays leaf). */
export type ReplyUsage = {
  usage: ClaudeUsageDay;
  /** The model that answered (top-level `model`). */
  model?: string;
  /** `usage.iterations` when a server-side fallback ran: each attempt with its own model. */
  attempts?: readonly { model?: string; usage: ClaudeUsageDay }[];
};

/**
 * Estimated US$ for one reply (docs/ios-setup.md "Slice 3 API notes"): with `attempts`, each one
 * priced by its own model and added; otherwise `usage` priced by the answering model. A missing
 * model is the one asked for; an unknown one the most expensive. Rounded up to the cent once.
 */
export function replyCost(reply: ReplyUsage, asked: ClaudeModelId): number {
  if (reply.attempts && reply.attempts.length > 0)
    return centsUp(
      reply.attempts.reduce((sum, a) => sum + nanoUsd(a.usage, pricedModel(a.model, asked)), 0),
    );
  return centsUp(nanoUsd(reply.usage, pricedModel(reply.model, asked)));
}

/** The picker's "about US$x per 100 questions", from `TYPICAL_QUESTION`. */
export function perHundredQuestions(modelId: ClaudeModelId): number {
  const q = TYPICAL_QUESTION;
  return costEstimate(
    {
      requests: 100,
      inputTokens: q.inputTokens * 100,
      outputTokens: q.outputTokens * 100,
      cacheReadTokens: q.cacheReadTokens * 100,
      cacheWriteTokens: q.cacheWriteTokens * 100,
    },
    modelId,
  );
}

/** "about US$0.12" (or "US$0.00" when nothing was spent). */
export function aboutUsd(usd: number): string {
  const amount = `US$${(Number.isFinite(usd) && usd > 0 ? usd : 0).toFixed(2)}`;
  return usd > 0 ? `about ${amount}` : amount;
}
