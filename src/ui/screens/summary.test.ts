import { describe, expect, it } from 'vitest';
import type { NewBest } from '../../core/stats';
import type { FoodSuggestion, SetLog } from '../../core/types';
import { FakeEl, asFake, useFakeDom } from './testDom';
import {
  barWidths,
  bestTexts,
  setsText,
  summaryScreen,
  volumeMode,
  volumeText,
  vsLastLine,
  vsLastRepsLine,
  type SummaryProps,
} from './summary';

useFakeDom();

const DATE = new Date(2026, 10, 13, 18, 0).getTime(); // Fri 13 Nov 2026
const NAMES: Record<string, string> = { row: 'DB Row', curl: 'Bicep Curl', pu: 'Push-up' };
const name = (id: string) => NAMES[id] ?? id;

let t = 0;
const log = (exerciseId: string, reps: number, weightKg: number, setIndex = 0): SetLog => ({
  sessionId: 's2',
  exerciseId,
  setIndex,
  reps,
  weightKg,
  restTakenSec: 60,
  startedAt: ++t,
  endedAt: ++t,
});

const LOGS = [log('row', 12, 22.5), log('row', 10, 22.5, 1), log('curl', 10, 12)];
// volume = 270 + 225 + 120 = 615

function props(over: Partial<SummaryProps> = {}): SummaryProps {
  return {
    dayName: 'Pull A',
    date: DATE,
    durationSec: 47 * 60,
    unit: 'kg',
    logs: LOGS,
    plannedExercises: 5,
    restOverruns: 1,
    skipped: [],
    vsLastPct: 8,
    last: { volumeKg: 569, reps: 30 },
    bests: [],
    name,
    ...over,
  };
}

function render(over: Partial<SummaryProps> = {}) {
  let done = 0;
  const el = asFake(summaryScreen(props(over), { onDone: () => done++ }));
  return { el, done: () => done };
}

const stat = (el: FakeEl, key: string) =>
  el.find((e) => e.getAttribute('data-stat') === key)[0] ?? null;
const statValue = (el: FakeEl, key: string) => stat(el, key)?.oneByClass('stat-value').textContent;
const attr = (el: FakeEl, a: string) => el.find((e) => e.hasAttribute(a));

describe('summary helpers', () => {
  it('volumeMode', () => {
    expect(volumeMode(615, 8, { volumeKg: 569, reps: 30 })).toBe('compare');
    expect(volumeMode(615, null, null)).toBe('first');
    expect(volumeMode(615, null, { volumeKg: 0, reps: 40 })).toBe('first');
    expect(volumeMode(0, null, { volumeKg: 0, reps: 40 })).toBe('bodyweight');
    expect(volumeMode(0, null, null)).toBe('bodyweight');
  });

  it('volumeText rounds in the display unit with commas', () => {
    expect(volumeText(7420.4, 'kg')).toBe('7,420');
    expect(volumeText(145.15, 'lb')).toBe('320');
  });

  it('barWidths: larger fills, a non-zero value keeps a sliver', () => {
    expect(barWidths(7420, 6870)).toEqual({ today: 100, last: 93 });
    expect(barWidths(50, 1000)).toEqual({ today: 5, last: 100 });
    expect(barWidths(1, 1000)).toEqual({ today: 4, last: 100 });
    expect(barWidths(0, 0)).toEqual({ today: 0, last: 0 });
  });

  it('vs-last lines', () => {
    expect(vsLastLine(8, 'Pull A')).toEqual({ text: '+8% vs last Pull A', tone: 'up' });
    expect(vsLastLine(0, 'Pull A')).toEqual({ text: 'Same as last Pull A', tone: 'flat' });
    expect(vsLastLine(-5, 'Pull A')).toEqual({ text: '−5% vs last Pull A', tone: 'down' });
    expect(vsLastRepsLine(42, 30, 'Push A').text).toBe('+12 reps vs last Push A');
    expect(vsLastRepsLine(29, 30, 'Push A')).toEqual({
      text: '−1 rep vs last Push A',
      tone: 'down',
    });
  });

  it('bestTexts for weighted and bodyweight bests', () => {
    const b: NewBest = {
      exerciseId: 'row',
      kind: 'reps',
      weightKg: 22.5,
      reps: 12,
      old: { weightKg: 22.5, reps: 10 },
    };
    expect(bestTexts(b, 'kg')).toEqual({ now: '12 × 22.5', was: 'was 10 × 22.5 kg' });
    const bw: NewBest = { ...b, weightKg: 0, old: { weightKg: 0, reps: 10 } };
    expect(bestTexts(bw, 'kg')).toEqual({ now: '12 reps', was: 'was 10 reps' });
  });

  it('setsText', () => {
    expect(setsText(LOGS.slice(0, 2), 'kg')).toBe('12×22.5, 10×22.5 kg');
    expect(setsText([], 'kg')).toBe('');
    expect(setsText([log('pu', 15, 0), log('pu', 12, 0, 1)], 'kg')).toBe('15, 12 reps');
  });
});

describe('summaryScreen', () => {
  it('is the Energy summary with the hero and the kept "Workout done" heading', () => {
    const { el } = render();
    expect(el.getAttribute('data-screen')).toBe('summary');
    expect(el.classes).toContain('mood-energy');
    const h1 = el.byTag('h1')[0] as FakeEl;
    expect(h1.textContent).toContain('Workout done');
    expect(h1.oneByClass('sum-day').textContent).toBe('Pull A done');
    expect(el.oneByClass('sum-meta').textContent).toBe('Fri 13 Nov · 47 min');
  });

  it('with a previous session: volume, % pill and both bars', () => {
    const { el } = render();
    const card = el.oneByClass('sum-volume');
    expect(card.getAttribute('data-volume-mode')).toBe('compare');
    expect(statValue(el, 'volume')).toBe('615');
    expect(stat(el, 'volume')?.textContent).toContain('kg');
    const vs = attr(el, 'data-vs-last')[0] as FakeEl;
    expect(vs.textContent).toBe('+8% vs last Pull A');
    expect(vs.getAttribute('data-tone')).toBe('up');
    const bars = el.find((e) => e.hasAttribute('data-bar'));
    expect(bars.map((b) => b.getAttribute('data-bar'))).toEqual(['last', 'today']);
    expect(bars[0]?.oneByClass('sum-bar-value').textContent).toBe('569');
    expect(bars[1]?.oneByClass('sum-bar-value').textContent).toBe('615');
    expect(bars[1]?.oneByClass('sum-bar-fill').getAttribute('style')).toBe('width: 100%');
    // The bar track is decoration; the label and value carry the numbers.
    expect(bars[0]?.oneByClass('sum-bar-track').getAttribute('aria-hidden')).toBe('true');
  });

  it('without a previous session: the volume and a note, no bars', () => {
    const { el } = render({ vsLastPct: null, last: null });
    expect(el.oneByClass('sum-volume').getAttribute('data-volume-mode')).toBe('first');
    expect(statValue(el, 'volume')).toBe('615');
    expect(attr(el, 'data-vs-last')).toHaveLength(0);
    expect(attr(el, 'data-bar')).toHaveLength(0);
    expect(el.oneByClass('sum-volume-note').textContent).toBe(
      'Nothing to compare yet. Next Pull A shows the change.',
    );
  });

  it('a lower volume is shown neutral, not as a failure colour', () => {
    const { el } = render({ vsLastPct: -5, last: { volumeKg: 650, reps: 30 } });
    const vs = attr(el, 'data-vs-last')[0] as FakeEl;
    expect(vs.textContent).toBe('−5% vs last Pull A');
    expect(vs.classes).toContain('sum-vs-down');
  });

  it('bodyweight day: total reps in the card, no volume stat, no reps tile', () => {
    const logs = [log('pu', 15, 0), log('pu', 12, 0, 1)];
    const { el } = render({ dayName: 'Push A', logs, vsLastPct: null, last: null });
    expect(el.oneByClass('sum-volume').getAttribute('data-volume-mode')).toBe('bodyweight');
    expect(stat(el, 'volume')).toBeNull();
    expect(statValue(el, 'reps')).toBe('27');
    expect(el.oneByClass('sum-volume-label').textContent).toBe('Total reps');
    expect(el.oneByClass('sum-tiles').getAttribute('data-count')).toBe('3');
    expect(el.byClass('sum-tile').map((x) => x.getAttribute('data-stat'))).toEqual([
      'sets',
      'exercises',
      'overruns',
    ]);
  });

  it('bodyweight day without a previous one: the "Bodyweight day" note', () => {
    const logs = [log('pu', 15, 0), log('pu', 12, 0, 1)];
    const { el } = render({ dayName: 'Push A', logs, vsLastPct: null, last: null });
    expect(el.oneByClass('sum-volume-note').textContent).toBe('Bodyweight day. Reps are the score.');
  });

  it('dumbbell day with work sets: volume shown, never the "Bodyweight day" note', () => {
    const { el } = render({ vsLastPct: null, last: null });
    expect(statValue(el, 'volume')).toBe('615');
    expect(el.textContent).not.toContain('Bodyweight day');
  });

  it('dumbbell day with only warm-ups or skips: no "Bodyweight day" note', () => {
    const warm: SetLog = { ...log('row', 10, 10), warmup: true };
    for (const logs of [[warm], []]) {
      const { el } = render({ logs, skipped: ['row', 'curl'], vsLastPct: null, last: null });
      expect(el.textContent, JSON.stringify(logs)).not.toContain('Bodyweight day');
      expect(attr(el, 'data-vs-last')).toHaveLength(0);
    }
  });

  it('a warm-up with weight before 0 kg work sets is still a bodyweight day', () => {
    const logs: SetLog[] = [{ ...log('pu', 5, 10), warmup: true }, log('pu', 15, 0, 1)];
    const { el } = render({ dayName: 'Push A', logs, vsLastPct: null, last: null });
    expect(el.oneByClass('sum-volume-note').textContent).toBe('Bodyweight day. Reps are the score.');
  });

  it('bodyweight day with a previous one compares reps', () => {
    const logs = [log('pu', 15, 0), log('pu', 12, 0, 1)];
    const { el } = render({
      dayName: 'Push A',
      logs,
      vsLastPct: null,
      last: { volumeKg: 0, reps: 25 },
    });
    expect((attr(el, 'data-vs-last')[0] as FakeEl).textContent).toBe('+2 reps vs last Push A');
    expect(attr(el, 'data-bar')).toHaveLength(2);
  });

  it('tiles: sets, reps, exercises done of planned, long rests', () => {
    const { el } = render();
    expect(statValue(el, 'sets')).toBe('3');
    expect(statValue(el, 'reps')).toBe('32');
    expect(statValue(el, 'exercises')).toBe('2/5');
    expect(statValue(el, 'overruns')).toBe('1');
    expect(stat(el, 'overruns')?.oneByClass('sum-tile-label').textContent).toBe('long rest');
    expect(el.oneByClass('sum-tiles').getAttribute('data-count')).toBe('4');
  });

  it('new bests: a heading and a tile per best with its old value', () => {
    const bests: NewBest[] = [
      {
        exerciseId: 'row',
        kind: 'reps',
        weightKg: 22.5,
        reps: 12,
        old: { weightKg: 22.5, reps: 10 },
      },
      {
        exerciseId: 'curl',
        kind: 'weight',
        weightKg: 12,
        reps: 10,
        old: { weightKg: 10, reps: 10 },
      },
    ];
    const { el } = render({ bests });
    expect(el.oneByClass('sum-bests-title').textContent).toBe('2 new bests');
    const tiles = el.byClass('sum-best');
    expect(tiles.map((x) => x.getAttribute('data-best'))).toEqual(['row', 'curl']);
    expect(tiles[1]?.getAttribute('data-best-kind')).toBe('weight');
    expect(tiles[1]?.oneByClass('sum-best-name').textContent).toBe('Bicep Curl');
    expect(tiles[1]?.oneByClass('sum-best-now').textContent).toBe('10 × 12');
    expect(tiles[1]?.oneByClass('sum-best-was').textContent).toBe('was 10 × 10 kg');
  });

  it('no bests: no bests section', () => {
    expect(render().el.byClass('sum-bests')).toHaveLength(0);
  });

  it('keeps the set list with notes and skipped exercises', () => {
    const { el } = render({ skipped: ['curl', 'pu'], todayNotes: { row: 'seat 4', pu: 'wrist' } });
    expect(el.oneByClass('section-title').textContent).toBe('Sets');
    const items = el.oneByClass('set-list').children;
    expect(items.map((li) => li.byTag('strong')[0]?.textContent)).toEqual([
      'DB Row',
      'Bicep Curl',
      'Push-up',
    ]);
    expect(items[0]?.textContent).toContain('12×22.5, 10×22.5 kg');
    expect(items[0]?.oneByClass('today-note').textContent).toBe('“seat 4”');
    expect(items[1]?.textContent).toContain('10×12 kg · rest skipped');
    expect(items[2]?.classes).toContain('skipped');
    expect(items[2]?.textContent).toContain('skipped');
    expect(items[2]?.oneByClass('today-note').textContent).toBe('“wrist”');
  });

  it('mounts Fix, Focus and Coach in order, Coach last before Done', () => {
    const mk = () => document.createElement('section') as unknown as HTMLElement;
    const fixEl = mk();
    const focusEl = mk();
    const coachEl = mk();
    const { el } = render({ fixEl, focusEl, coachEl });
    const kids = el.children;
    const idx = (x: unknown) => kids.indexOf(asFake(x));
    expect(idx(fixEl)).toBeGreaterThan(kids.indexOf(el.oneByClass('sum-tiles')));
    expect(idx(focusEl)).toBeGreaterThan(idx(fixEl));
    expect(idx(coachEl)).toBeGreaterThan(kids.indexOf(el.oneByClass('set-list')));
    expect(kids.at(-1)?.classes).toContain('sticky-bottom');
  });

  it('leaves out absent Fix / Coach / Focus', () => {
    const { el } = render({ fixEl: null, coachEl: null, focusEl: null });
    expect(el.children.map((c) => c.tag)).toEqual(['header', 'section', 'div', 'h2', 'ul', 'div']);
  });

  it('Done calls onDone', () => {
    const { el, done } = render();
    const btn = el.byTag('button').find((b) => b.textContent === 'Done') as FakeEl;
    btn.click();
    expect(done()).toBe(1);
  });
});

describe('summaryScreen stall card (M10)', () => {
  const STALLS = [
    {
      exerciseId: 'row',
      line: 'DB Row: same best set for 3 sessions.',
      options: ['lighter', 'addSet'] as const,
    },
    {
      exerciseId: 'pu',
      line: 'Push-up: same best set for 4 sessions.',
      options: ['addSet'] as const,
    },
  ];
  const coachEl = () => {
    const c = document.createElement('section');
    c.setAttribute('data-coach-summary', '');
    return c;
  };

  function renderStall(over: Partial<SummaryProps>, withAction = true) {
    const calls: [string, string][] = [];
    const el = asFake(
      summaryScreen(props(over), {
        onDone: () => {},
        onStallOption: withAction ? (id, o) => calls.push([id, o]) : undefined,
      }),
    );
    return { el, calls };
  }
  const cards = (el: FakeEl) => attr(el, 'data-stall');

  it('nothing changes without stall props or without the callback', () => {
    const plain = asFake(summaryScreen(props(), { onDone: () => {} }));
    expect(attr(plain, 'data-stall-cards')).toHaveLength(0);
    expect(cards(renderStall({ stalls: STALLS }, false).el)).toHaveLength(0);
    expect(cards(renderStall({ stalls: [] }).el)).toHaveLength(0);
    expect(
      cards(renderStall({ stalls: [{ exerciseId: 'row', line: 'x', options: [] }] }).el),
    ).toHaveLength(0);
  });

  it('renders right under the Coach section, before Done', () => {
    const { el } = renderStall({ stalls: STALLS, coachEl: coachEl() });
    const kids = el.children;
    const coachAt = kids.findIndex((k) => k.hasAttribute('data-coach-summary'));
    const stallAt = kids.findIndex((k) => k.hasAttribute('data-stall-cards'));
    const doneAt = kids.findIndex((k) => k.classes.includes('sticky-bottom'));
    expect(coachAt).toBeGreaterThan(-1);
    expect(stallAt).toBe(coachAt + 1);
    expect(doneAt).toBe(stallAt + 1);
  });

  it('shows the stall line and only the given options, each calling onStallOption', () => {
    const { el, calls } = renderStall({ stalls: STALLS });
    const [row, pu] = cards(el);
    expect(row?.getAttribute('data-stall')).toBe('row');
    expect(row?.oneByClass('stall-line').textContent).toBe('DB Row: same best set for 3 sessions.');
    expect(row?.oneByClass('stall-label').textContent).toBe('Plateau');
    const rowBtns = row?.byTag('button') ?? [];
    expect(rowBtns.map((b) => b.textContent)).toEqual(['Go lighter', 'Add a set']);
    expect(rowBtns.every((b) => b.getAttribute('type') === 'button')).toBe(true);
    expect(rowBtns.every((b) => b.byTag('svg').length === 1)).toBe(true);
    // Secondary buttons: Done stays the only action-colour fill.
    expect(el.find((e) => e.getAttribute('data-variant') === 'main')).toHaveLength(1);
    expect(pu?.byTag('button').map((b) => b.textContent)).toEqual(['Add a set']);
    rowBtns[0]?.click();
    rowBtns[1]?.click();
    pu?.byTag('button')[0]?.click();
    expect(calls).toEqual([
      ['row', 'lighter'],
      ['row', 'addSet'],
      ['pu', 'addSet'],
    ]);
  });
});

describe('summaryScreen M7 protein line', () => {
  const hasFuel = (el: FakeEl) => el.find((e) => e.hasAttribute('data-fuel-protein')).length;

  it('hidden without the fuel prop or with null (no targets)', () => {
    expect(hasFuel(render().el)).toBe(0);
    expect(hasFuel(render({ fuel: null }).el)).toBe(0);
  });

  it('shown after the stat tiles with the hint', () => {
    const { el } = render({
      fuel: { proteinG: 85, targetG: 130, hint: '45 g protein to go today' },
    });
    expect(hasFuel(el)).toBe(1);
    const kids = el.children.map(
      (c) => c.classes.join(' ') + (c.hasAttribute('data-fuel-protein') ? ' FUEL' : ''),
    );
    const tiles = kids.findIndex((k) => k.includes('sum-tiles'));
    expect(kids[tiles + 1]).toContain('FUEL');
    expect(el.textContent).toContain('45 g protein to go today');
  });
});

describe('summaryScreen M12 1b post-workout meal idea', () => {
  // Made-up suggestion (the M10 coach food suggestion shape, core suggestFood).
  const IDEA: FoodSuggestion = {
    label: 'Chicken rice bowl',
    ref: { recipeId: 'r1' },
    amount: { servings: 1 },
    macros: { kcal: 520, proteinG: 38 },
    why: 'Fits your 45 g protein left',
  };
  const ideaOf = (el: FakeEl) => el.find((e) => e.hasAttribute('data-meal-idea'));

  it('hidden without mealIdea, with null, or without onLogMealIdea', () => {
    expect(ideaOf(render().el)).toHaveLength(0);
    expect(ideaOf(render({ mealIdea: null }).el)).toHaveLength(0);
    expect(ideaOf(render({ mealIdea: { suggestion: IDEA } }).el)).toHaveLength(0);
  });

  it('shown right after the protein line; Log hands the suggestion back', () => {
    const logged: FoodSuggestion[] = [];
    const el = asFake(
      summaryScreen(
        props({
          fuel: { proteinG: 85, targetG: 130, hint: '45 g protein to go today' },
          mealIdea: { suggestion: IDEA },
        }),
        { onDone: () => {}, onLogMealIdea: (s) => logged.push(s) },
      ),
    );
    const kids = el.children.map(
      (c) =>
        (c.hasAttribute('data-fuel-protein') && 'FUEL') ||
        (c.hasAttribute('data-meal-idea') && 'IDEA') ||
        c.tag,
    );
    expect(kids.indexOf('IDEA')).toBe(kids.indexOf('FUEL') + 1);
    expect(el.textContent).toContain('Chicken rice bowl');
    expect(el.textContent).toContain('1 serving · 520 kcal · 38 g protein');
    el.find((e) => e.hasAttribute('data-meal-idea-log'))[0]?.click();
    expect(logged).toEqual([IDEA]);
  });

  it('logged: shows "Logged" and no Log button', () => {
    const el = asFake(
      summaryScreen(props({ mealIdea: { suggestion: IDEA, logged: true } }), {
        onDone: () => {},
        onLogMealIdea: () => {},
      }),
    );
    expect(el.find((e) => e.hasAttribute('data-meal-idea-log'))).toHaveLength(0);
    expect(el.find((e) => e.hasAttribute('data-meal-idea-logged'))).toHaveLength(1);
  });
});

describe('summaryScreen M13b one-sided sets', () => {
  const sided = (r: number, l: number, kg: number, i: number): SetLog => ({
    ...log('row', Math.min(r, l), kg, i),
    sides: { right: { reps: r, partials: 0 }, left: { reps: l, partials: 0 } },
  });

  it('a one-sided exercise lists one line per set, "R 12 · L 11 × 20 kg"', () => {
    const logs = [sided(12, 11, 20, 0), sided(10, 10, 20, 1), log('curl', 10, 12)];
    const { el } = render({ logs, skipped: ['row'] });
    const items = el.oneByClass('set-list').children;
    const lines = items[0]?.byClass('side-set') ?? [];
    expect(lines.map((l) => l.textContent)).toEqual(['R 12 · L 11 × 20 kg', 'R 10 · L 10 × 20 kg']);
    expect(lines[0]?.getAttribute('aria-label')).toBe('Right 12, left 11 reps × 20 kg');
    expect(items[0]?.textContent).toContain('rest skipped');
    // Two-sided exercises keep the old one-line text.
    expect(items[1]?.byClass('side-set')).toHaveLength(0);
    expect(items[1]?.textContent).toContain('10×12 kg');
  });

  it('total reps count the lower side (SetLog.reps), as stored', () => {
    const { el } = render({ logs: [sided(12, 11, 20, 0)] });
    expect(el.find((e) => e.getAttribute('data-stat') === 'reps')[0]?.textContent).toContain('11');
  });
});
