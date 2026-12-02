import { describe, expect, it } from 'vitest';
import type { TodoStep, TodoTopic } from '../../core/types';
import { DETECTOR_IDS, detectors } from '../../core/todo/detectors';
import { isAppRoute } from '../../core/todo/routes';
import { checkHealthCopy } from '../../core/health/copy';
import { checkCopy } from '../../core/trainer/replies';
import { RULES } from '../../core/exercises';
import { TODO_TOPICS, TRAINER_KIT_DEFAULTS, topicsForRelease } from './topics';

type AskStep = Extract<TodoStep, { kind: 'ask' }>;
type AutoStep = Extract<TodoStep, { kind: 'auto' }>;
const asks = (t: TodoTopic) => t.steps.filter((s): s is AskStep => s.kind === 'ask');
const autos = (t: TodoTopic) => t.steps.filter((s): s is AutoStep => s.kind === 'auto');
const byId = (id: string): TodoTopic => {
  const t = TODO_TOPICS.find((x) => x.id === id);
  if (!t) throw new Error(`no topic ${id}`);
  return t;
};

function strings(t: TodoTopic): string[] {
  return [
    t.title,
    t.checkpoint ?? '',
    ...t.steps.flatMap((s) => [
      s.title,
      s.why ?? '',
      ...(s.kind === 'ask' ? s.options.map((o) => o.label) : []),
    ]),
  ].filter((x) => x !== '');
}

describe('TODO_TOPICS', () => {
  it('has the 12 topics of the SPEC table plus the 1.13.0 to 1.18.0 ones, in order, with their checkpoints', () => {
    expect(TODO_TOPICS.map((t) => [t.id, t.checkpoint])).toEqual([
      ['claude-coach', 'Checkpoint N'],
      ['wrist-ears', 'Checkpoint L'],
      ['easier-first-run', 'Checkpoint K4'],
      ['library-abs', 'Checkpoint K3'],
      ['one-arm-sets', 'Checkpoint K2'],
      ['coach-calendar', 'Checkpoint I'],
      ['coach-iphone', 'Checkpoint J'],
      ['trainer-kit-gym', 'Checkpoint J'],
      ['published-look', 'Checkpoint K'],
      ['health-week', 'Checkpoint H'],
      ['iphone-week', 'Checkpoint G'],
      ['coach-gym', 'Checkpoint E'],
      ['hands-free', 'Checkpoint B3'],
      ['camera', 'Checkpoints C + F1'],
      ['food-photos', 'Checkpoint D'],
      ['vesync', 'VeSync check'],
      ['apple-card', 'Decision M12-q1'],
      ['trainer-kit', 'Decision M12-q4'],
      ['claude', 'Decision: Claude brain'],
      ['resign', 'Re-sign (M9-q1)'],
    ]);
  });

  it('all came with 1.12.0, except the trainer-kit gym topic (1.13.0), the iPhone coach (1.14.0) and the published look (1.15.0)', () => {
    const since: Record<string, string> = {
      'trainer-kit-gym': '1.13.0',
      'coach-iphone': '1.14.0',
      'published-look': '1.15.0',
      'one-arm-sets': '1.15.1',
      'library-abs': '1.16.0',
      'easier-first-run': '1.16.3',
      'wrist-ears': '1.17.0',
      'claude-coach': '1.18.0',
    };
    for (const t of TODO_TOPICS) expect(t.since, t.id).toBe(since[t.id] ?? '1.12.0');
  });

  it('topicsForRelease keeps a topic back until the app reaches its release', () => {
    const ids = (release: string) => topicsForRelease(release).map((t) => t.id);
    expect(ids('1.12.0')).toHaveLength(12);
    expect(ids('1.12.0')).not.toContain('trainer-kit-gym');
    expect(ids('1.12.3')).toEqual(ids('1.12.0'));
    const after114 = [
      'coach-iphone',
      'published-look',
      'one-arm-sets',
      'library-abs',
      'easier-first-run',
      'wrist-ears',
      'claude-coach',
    ];
    expect(ids('1.13.0')).toEqual(
      TODO_TOPICS.map((t) => t.id).filter((id) => !after114.includes(id)),
    );
    expect(ids('1.13.4')).toEqual(ids('1.13.0'));
    const after115 = [
      'published-look',
      'one-arm-sets',
      'library-abs',
      'easier-first-run',
      'wrist-ears',
      'claude-coach',
    ];
    expect(ids('1.14.0')).toEqual(
      TODO_TOPICS.map((t) => t.id).filter((id) => !after115.includes(id)),
    );
    const not = (...out: string[]) =>
      TODO_TOPICS.map((t) => t.id).filter((id) => !out.includes(id));
    expect(ids('1.15.0')).toEqual(
      not('one-arm-sets', 'library-abs', 'easier-first-run', 'wrist-ears', 'claude-coach'),
    );
    expect(ids('1.15.1')).toEqual(
      not('library-abs', 'easier-first-run', 'wrist-ears', 'claude-coach'),
    );
    const upTo1162 = not('easier-first-run', 'wrist-ears', 'claude-coach');
    expect(ids('1.16.0')).toEqual(upTo1162);
    // The 1.16.x patches (1.16.1 Coach acts, 1.16.2 coach facts) add no topic.
    expect(ids('1.16.2')).toEqual(upTo1162);
    // Checkpoint K4 comes with 1.16.3, Checkpoint L with 1.17.0.
    expect(ids('1.16.3')).toEqual(not('wrist-ears', 'claude-coach'));
    // Checkpoint N comes with 1.18.0.
    expect(ids('1.17.0')).toEqual(not('claude-coach'));
    expect(ids('1.18.0')).toEqual(TODO_TOPICS.map((t) => t.id));
    expect(ids('1.11.0')).toEqual([]);
    // Data order is kept, and another list can be passed in.
    expect(topicsForRelease('1.12.0', [byId('trainer-kit-gym'), byId('resign')])).toEqual([
      byId('resign'),
    ]);
  });

  it('marks the iPhone-only topics native and only the re-sign topic recurring', () => {
    expect(TODO_TOPICS.filter((t) => t.platform === 'native').map((t) => t.id)).toEqual([
      'claude-coach',
      'wrist-ears',
      'coach-iphone',
      'health-week',
      'iphone-week',
      'vesync',
      'resign',
    ]);
    expect(TODO_TOPICS.filter((t) => t.recurring).map((t) => t.id)).toEqual(['resign']);
  });

  it('has unique topic ids, unique step ids per topic and unique option ids per step', () => {
    const ids = TODO_TOPICS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of TODO_TOPICS) {
      const steps = t.steps.map((s) => s.id);
      expect(new Set(steps).size, t.id).toBe(steps.length);
      expect(steps, t.id).not.toContain(''); // '' is the skip answer's step id
      for (const s of asks(t)) {
        const opts = s.options.map((o) => o.id);
        expect(opts.length, `${t.id}/${s.id}`).toBeGreaterThan(0);
        expect(new Set(opts).size, `${t.id}/${s.id}`).toBe(opts.length);
      }
    }
  });

  it('uses only registered detectors', () => {
    for (const t of TODO_TOPICS)
      for (const s of autos(t)) {
        expect(DETECTOR_IDS).toContain(s.detector);
        expect(typeof detectors[s.detector]).toBe('function');
      }
  });

  it('every Try it is a known route', () => {
    for (const t of TODO_TOPICS)
      for (const s of t.steps)
        if (s.tryIt !== undefined) expect(isAppRoute(s.tryIt), s.id).toBe(true);
  });

  it('every string passes checkCopy and is short', () => {
    for (const t of TODO_TOPICS)
      for (const s of strings(t)) {
        expect(checkCopy(s), s).toEqual({ ok: true, hits: [] });
        expect(s.length, s).toBeLessThanOrEqual(160);
      }
  });

  it('holds the thresholds as data', () => {
    const p = (topic: string, step: string) =>
      autos(byId(topic)).find((s) => s.id === step)?.params;
    expect(p('iphone-week', 'sessions')).toEqual({ min: 3 });
    expect(p('health-week', 'seven-days')).toEqual({ min: 7 });
    expect(p('coach-gym', 'changes')).toEqual({ min: 2 });
    expect(p('camera', 'full-session')).toEqual({ min: 6 });
    expect(p('camera', 'learning')).toEqual({ min: 3 });
    expect(p('food-photos', 'days')).toEqual({ min: 7 });
    expect(p('resign', 'days-left')).toEqual({ minDaysLeft: 3 });
    expect(p('trainer-kit-gym', 'effort')).toEqual({ min: 6 });
    expect(p('trainer-kit-gym', 'warm-ups')).toEqual({ min: 1 });
    expect(p('trainer-kit-gym', 'measurement')).toEqual({ min: 1 });
    expect(p('vesync', 'body-comp')).toEqual({ min: 1 });
    expect(p('coach-iphone', 'apple-answers')).toEqual({ min: 5 });
    expect(p('coach-iphone', 'mic')).toEqual({ min: 3 });
    expect(p('coach-iphone', 'check-in')).toEqual({ min: 1 });
    expect(p('one-arm-sets', 'one-arm-set')).toEqual({ min: 1 });
    expect(p('claude-coach', 'claude-answers')).toEqual({ min: 5 });
  });

  it('has the auto steps of the SPEC table', () => {
    expect(
      Object.fromEntries(TODO_TOPICS.map((t) => [t.id, autos(t).map((s) => s.detector)])),
    ).toEqual({
      'claude-coach': ['claudeKeySaved', 'claudeAnswers'],
      'wrist-ears': [],
      'easier-first-run': [],
      'library-abs': [],
      'one-arm-sets': ['oneSidedSet'],
      'coach-calendar': ['chatAsked', 'proposalOutcome', 'calendarAfterSession'],
      'coach-iphone': ['appleAnswers', 'micUses', 'reminderOn', 'checkInDone'],
      'trainer-kit-gym': ['effortSets', 'warmupSession', 'intakeDone', 'measurementLogged'],
      'published-look': [],
      'health-week': ['healthConnected', 'healthDays'],
      'iphone-week': ['nativeApp', 'nativeSessions'],
      'coach-gym': ['coachChanges', 'legSwapSession'],
      'hands-free': ['handsFreeSession'],
      camera: ['cameraSession', 'learningCamera'],
      'food-photos': ['foodModel', 'photoMealDays'],
      vesync: ['bodyCompDays'],
      'apple-card': [],
      'trainer-kit': [],
      claude: [],
      resign: ['resignDaysLeft'],
    });
  });

  it('asks the questions folded into topics (M12-q2, M12-q3, week scope, WHOOP, M4f-q8)', () => {
    expect(asks(byId('coach-calendar')).map((s) => s.id)).toEqual([
      'felt-off',
      'motion',
      'old-days',
      'block-size',
      'week-scope',
    ]);
    const whoop = asks(byId('health-week')).find((s) => s.id === 'whoop-types');
    expect(whoop?.multi).toBe(true);
    expect(whoop?.options.map((o) => o.id)).toEqual([
      'weight',
      'workouts',
      'activeCalories',
      'sleep',
      'restingHr',
      'hrv',
    ]);
    expect(asks(byId('camera')).map((s) => s.id)).toContain('commit-landmarks');
  });

  describe('Claude coach (1.18.0, Checkpoint N)', () => {
    const topic = byId('claude-coach');

    it('is iPhone-only, titled as in the plan, not recurring, no decision steps', () => {
      expect(topic.title).toBe('Claude coach');
      expect(topic.checkpoint).toBe('Checkpoint N');
      expect(topic.platform).toBe('native');
      expect(topic.since).toBe('1.18.0');
      expect(topic.recurring).toBeUndefined();
      for (const s of asks(topic)) expect(s.setting, s.id).toBeUndefined();
    });

    it('auto steps first: the key saved (to its own screen), then 5 Claude answers', () => {
      expect(topic.steps.slice(0, 2).map((s) => [s.id, s.kind, s.tryIt])).toEqual([
        ['key-saved', 'auto', 'settings/claude'],
        ['claude-answers', 'auto', 'coach'],
      ]);
      const [key, answers] = autos(topic);
      expect(key?.detector).toBe('claudeKeySaved');
      expect(key?.params).toBeUndefined();
      expect(answers?.detector).toBe('claudeAnswers');
    });

    it('asks: like a person, wrong actions, the daily cost, anything sent you did not expect', () => {
      expect(asks(topic).map((s) => [s.id, s.options.map((o) => o.id), s.note])).toEqual([
        ['like-a-person', ['yes', 'mostly', 'no'], 'optional'],
        ['wrong-action', ['no', 'yes'], 'optional'],
        ['cost', ['fine', 'high', 'notLooked'], 'optional'],
        ['unexpected', ['no', 'yes'], 'optional'],
      ]);
      expect(asks(topic).find((s) => s.id === 'cost')?.tryIt).toBe('settings/claude');
      for (const s of asks(topic)) expect(s.multi, s.id).toBeUndefined();
    });

    it('never asks for the key here and never shows a key-like string', () => {
      const text = strings(topic).join(' ');
      expect(text).not.toMatch(/sk-ant|type your key|api key:/i);
      expect(text).toMatch(/never in a chat/i);
    });

    it('says "you", never he or she', () => {
      expect(strings(topic).join(' ')).not.toMatch(/\b(he|his|him|she|her|hers|wife|husband)\b/i);
    });
  });

  describe('wrist and ears (1.17.0, Checkpoint L)', () => {
    const topic = byId('wrist-ears');
    const step = (id: string) => asks(topic).find((s) => s.id === id);
    const text = (id: string) => `${step(id)?.title} ${step(id)?.why ?? ''}`;

    it('is iPhone-only, titled as in the plan, ask steps only (no new detector), no decisions', () => {
      expect(topic.title).toBe('Wrist and ears');
      expect(topic.checkpoint).toBe('Checkpoint L');
      expect(topic.since).toBe('1.17.0');
      expect(topic.platform).toBe('native');
      expect(topic.recurring).toBeUndefined();
      // The whole to-do list is owner-only (M13); the topic itself needs no flag.
      expect(topic.owner).toBeUndefined();
      expect(autos(topic)).toEqual([]);
      for (const s of asks(topic)) {
        expect(s.setting, s.id).toBeUndefined();
        expect(s.note, s.id).toBe('optional');
      }
    });

    it('asks the SPEC Checkpoint L list in order, ending with the head clips and anything off', () => {
      expect(asks(topic).map((s) => [s.id, s.options.map((o) => o.id), s.multi, s.tryIt])).toEqual([
        ['phone-place', ['pocket', 'floor', 'neither', 'notYet'], true, 'today'],
        ['watch-buttons', ['yes', 'mostly', 'no'], undefined, 'today'],
        ['haptics', ['both', 'one', 'neither'], undefined, undefined],
        ['walk-away', ['yes', 'mostly', 'no', 'untried'], undefined, undefined],
        ['queued-taps', ['yes', 'some', 'no', 'untried'], undefined, undefined],
        ['hr-rest', ['yes', 'mostly', 'no'], undefined, 'settings/watch'],
        ['back-down', ['right', 'early', 'late', 'notSeen'], undefined, undefined],
        ['health-sheet', ['yes', 'no', 'notYet'], undefined, undefined],
        ['save-off', ['asExpected', 'workout', 'noHr', 'notYet'], undefined, 'settings/watch'],
        ['save-on', ['yes', 'no', 'notYet'], undefined, 'settings/watch'],
        ['whoop-double', ['no', 'yes', 'noWhoop', 'notYet'], undefined, undefined],
        ['head-hints', ['yes', 'missed', 'extra', 'untried'], undefined, 'settings/airpods'],
        ['head-counts', ['none', 'few', 'many', 'untried'], undefined, 'settings/airpods'],
        ['head-clips', ['all', 'some', 'notYet'], undefined, 'settings/headclip'],
        ['anything-off', ['nothing', 'something'], undefined, undefined],
      ]);
    });

    it('covers pocket vs floor, the watch buttons incl. Next arm, and both haptics', () => {
      expect(text('phone-place')).toMatch(/pocket/i);
      expect(text('phone-place')).toMatch(/floor/i);
      expect(text('phone-place')).toMatch(/unlocked/i);
      for (const w of [/Set done/, /Start now/, /Pause/, /Next arm/])
        expect(text('watch-buttons')).toMatch(w);
      expect(text('haptics')).toMatch(/10 s/);
      expect(text('haptics')).toMatch(/rest ends/i);
    });

    it('covers walking away, taps queued out of reach, and the back-down line timing', () => {
      expect(text('walk-away')).toMatch(/walk(ed)? away/i);
      expect(text('queued-taps')).toMatch(/out of reach/i);
      expect(text('back-down')).toContain('Heart rate back down');
      expect(step('back-down')?.options.map((o) => o.label)).toEqual([
        'About right',
        'Too early',
        'Too late',
        "Didn't see it",
      ]);
    });

    it('covers the Health sheet, Save off (no workout, heart rate still there), Save on and WHOOP', () => {
      expect(text('health-sheet')).toMatch(/first watch workout/i);
      expect(text('save-off')).toMatch(/Save to Apple Health off/);
      expect(text('save-off')).toMatch(/no workout/i);
      expect(text('save-off')).toMatch(/heart rate/i);
      expect(text('save-on')).toMatch(/Save to Apple Health on/);
      expect(text('whoop-double')).toMatch(/WHOOP/);
      expect(text('whoop-double')).toMatch(/twice/i);
    });

    it('covers head hints (looking around vs still), head counts and the owner clip recorder', () => {
      expect(text('head-hints')).toMatch(/look(ed)? around/i);
      expect(text('head-hints')).toMatch(/still/i);
      expect(text('head-counts')).toMatch(/calf raise/i);
      expect(text('head-counts')).toMatch(/shrug/i);
      // The recorder is the owner-only surface (OwnerSurface 'headClip'); to-dos are owner-only.
      expect(text('head-clips')).toMatch(/Record head/);
      expect(text('head-clips')).toMatch(/clean/i);
      expect(text('head-clips')).toMatch(/mistakes/i);
      // The way there names a real button: Settings → AirPods → "Record head-motion clip".
      expect(text('head-clips')).toMatch(/Settings, AirPods, Record head-motion clip\./);
      expect(text('head-clips')).not.toMatch(/Owner tools/);
    });

    it('says "you", never he or she; heart-rate wording passes the M11 list too', () => {
      expect(strings(topic).join(' ')).not.toMatch(/\b(he|his|him|she|her|hers|wife|husband)\b/i);
      for (const s of strings(topic)) expect(checkHealthCopy(s), s).toEqual({ ok: true, hits: [] });
    });
  });

  describe('easier first run (1.16.3, Checkpoint K4)', () => {
    const topic = byId('easier-first-run');
    const step = (id: string) => asks(topic).find((x) => x.id === id);
    const text = (id: string) => `${step(id)?.title} ${step(id)?.why ?? ''}`;

    it('is for both apps, titled as in the plan, ask steps only (no new detector), no decisions', () => {
      expect(topic.title).toBe('Easier first run');
      expect(topic.checkpoint).toBe('Checkpoint K4');
      expect(topic.since).toBe('1.16.3');
      expect(topic.platform).toBe('any');
      expect(topic.recurring).toBeUndefined();
      expect(topic.owner).toBeUndefined();
      expect(autos(topic)).toEqual([]);
      for (const s of asks(topic)) {
        expect(s.setting, s.id).toBeUndefined();
        expect(s.note, s.id).toBe('optional');
      }
    });

    it('asks every SPEC K4 question in order, with the region default and the Thai year folded in', () => {
      expect(asks(topic).map((s) => [s.id, s.options.map((o) => o.id), s.multi, s.tryIt])).toEqual([
        ['fresh-install', ['fresh', 'spare', 'notYet'], undefined, 'settings'],
        ['units-first', ['yes', 'lb', 'notFirst'], undefined, undefined],
        ['health-fill', ['all', 'some', 'none', 'noHealth'], undefined, undefined],
        ['ends-today', ['yes', 'no'], undefined, undefined],
        ['easier-read', ['yes', 'mostly', 'no'], undefined, 'settings'],
        [
          'too-much-text',
          ['firstRun', 'fuel', 'settings', 'coach', 'learn', 'other', 'none'],
          true,
          undefined,
        ],
        ['swipes-ios', ['yes', 'mostly', 'no'], undefined, undefined],
        ['swipe-off', ['back', 'pages', 'sheet', 'meal', 'none'], true, undefined],
        ['unit-switch', ['yes', 'mostly', 'no', 'untried'], undefined, 'fuel'],
        ['buttons-look', ['yes', 'mostly', 'no'], undefined, 'today'],
        ['buttons-hit', ['yes', 'mostly', 'no'], undefined, undefined],
        ['thai-year', ['no', 'yes'], undefined, 'calendar'],
      ]);
    });

    it('says how to start fresh: back up first, then reinstall or a spare install', () => {
      expect(text('fresh-install')).toMatch(/Back up/);
      expect(text('fresh-install')).toMatch(/reinstall/i);
      expect(text('fresh-install')).toMatch(/spare install/i);
    });

    it('checks the first run: Units first with kg + cm on a Thai-region phone, Health, Not now, Today', () => {
      expect(text('units-first')).toMatch(/Units/);
      expect(text('units-first')).toMatch(/\bkg\b/);
      expect(text('units-first')).toMatch(/\bcm\b/);
      expect(text('units-first')).toMatch(/Thai-region/);
      expect(step('health-fill')?.title).toMatch(/^In the iPhone app, /);
      for (const w of [
        /height/i,
        /birth year/i,
        /sex/i,
        /weight/i,
        /From Apple Health/,
        /asks once/i,
      ])
        expect(text('health-fill')).toMatch(w);
      expect(text('ends-today')).toMatch(/Set up Fuel/);
      expect(text('ends-today')).toMatch(/Not now/);
      expect(text('ends-today')).toMatch(/Today/);
    });

    it('asks about reading, every swipe (incl. a sheet that bounces back), the switch and the buttons', () => {
      expect(text('easier-read')).toMatch(/Text size/);
      expect(step('too-much-text')?.title).toMatch(/too much text/i);
      for (const w of [/left edge/i, /between pages/i, /close a sheet/i, /meal/i])
        expect(text('swipes-ios')).toMatch(w);
      expect(step('swipe-off')?.options.find((o) => o.id === 'sheet')?.label).toMatch(/bounced/i);
      for (const w of [/Set up Fuel/, /weigh-in/i, /Measurements/])
        expect(text('unit-switch')).toMatch(w);
      expect(text('buttons-look')).toMatch(/round buttons/i);
      expect(text('buttons-hit')).toMatch(/gym/i);
    });

    it('checks dates for a Buddhist-era year like 2569', () => {
      expect(text('thai-year')).toMatch(/2569/);
      expect(text('thai-year')).toMatch(/Calendar/);
    });

    it('says "you", never he or she, and names no one', () => {
      const all = strings(topic).join(' ');
      expect(all).not.toMatch(/\b(he|his|him|she|her|hers|wife|husband|man|woman)\b/i);
      expect(all).toMatch(/\byou\b/i);
    });
  });

  describe('library, abs and background (1.16.0, Checkpoint K3)', () => {
    const topic = byId('library-abs');

    it('is for both apps, titled as in the plan, ask steps only (no new detector), no decisions', () => {
      expect(topic.title).toBe('Library, abs and background');
      expect(topic.checkpoint).toBe('Checkpoint K3');
      expect(topic.platform).toBe('any');
      expect(topic.recurring).toBeUndefined();
      expect(topic.owner).toBeUndefined();
      expect(autos(topic)).toEqual([]);
      for (const s of asks(topic)) {
        expect(s.setting, s.id).toBeUndefined();
        expect(s.note, s.id).toBe('optional');
      }
    });

    it('asks every SPEC K3 question in order, with the battery comparison and M13c-q5 folded in', () => {
      expect(asks(topic).map((s) => [s.id, s.options.map((o) => o.id), s.multi, s.tryIt])).toEqual([
        ['glow-reads', ['yes', 'mostly', 'no'], undefined, 'today'],
        ['battery', ['same', 'glowMore', 'notYet'], undefined, 'settings'],
        ['warm', ['no', 'yes'], undefined, undefined],
        ['search-finds', ['yes', 'mostly', 'no'], undefined, 'today'],
        [
          'search-missed',
          ['exercises', 'thai', 'dates', 'chat', 'meals', 'settings', 'none'],
          true,
          undefined,
        ],
        ['badges-setup', ['yes', 'mostly', 'no', 'untried'], undefined, 'today'],
        ['abs-focus', ['yes', 'mostly', 'no', 'untried'], undefined, 'coach'],
        ['abs-after-block', ['offer', 'keep', 'ask'], undefined, undefined],
        ['coach-plan', ['yes', 'mostly', 'no'], undefined, 'coach'],
        ['claude-card', ['clear', 'unclear', 'notSeen'], undefined, undefined],
        ['library-find', ['nothing', 'something'], undefined, 'today'],
        ['photo-library', ['yes', 'no', 'notYet'], undefined, 'fuel'],
        ['photo-recognised', ['yes', 'no', 'noModel', 'notYet'], undefined, undefined],
      ]);
    });

    it('the battery step compares an hour of Moving glow with an hour of Plain and asks for the %', () => {
      const s = asks(topic).find((x) => x.id === 'battery');
      const text = `${s?.title} ${s?.why}`;
      expect(text).toMatch(/hour/i);
      expect(text).toMatch(/Moving glow/);
      expect(text).toMatch(/\bPlain\b/);
      expect(text).toMatch(/battery %/i);
      expect(text).toMatch(/note/i);
    });

    it('search covers Thai words, dates, chat and meals; M13c-q5 offers the default first', () => {
      const why = asks(topic).find((x) => x.id === 'search-finds')?.why ?? '';
      for (const w of [/Thai/, /yesterday/, /chat/i, /meal/i]) expect(why).toMatch(w);
      const q5 = asks(topic).find((x) => x.id === 'abs-after-block');
      expect(q5?.options[0]?.label).toMatch(/as now/i);
    });

    it('the photo-library steps say they are for the iPhone app (steps have no platform field)', () => {
      for (const id of ['photo-library', 'photo-recognised'])
        expect(asks(topic).find((x) => x.id === id)?.title, id).toMatch(/^In the iPhone app, /);
    });

    it('says "you", never he or she', () => {
      expect(strings(topic).join(' ')).not.toMatch(/\b(he|his|him|she|her|hers|wife|husband)\b/i);
    });
  });

  describe('one-arm sets (1.15.1, Checkpoint K2)', () => {
    const topic = byId('one-arm-sets');

    it('is for both apps, titled as in the plan, not recurring, no decision steps', () => {
      expect(topic.title).toBe('One-arm sets');
      expect(topic.platform).toBe('any');
      expect(topic.recurring).toBeUndefined();
      expect(topic.owner).toBeUndefined();
      for (const s of asks(topic)) expect(s.setting, s.id).toBeUndefined();
    });

    it('auto step first: a set finished on both sides, with a Try it', () => {
      expect(topic.steps.slice(0, 1).map((s) => [s.id, s.kind, s.tryIt])).toEqual([
        ['one-arm-set', 'auto', 'today'],
      ]);
    });

    it('asks the Checkpoint K2 questions and folds in M13b-q1 and q2', () => {
      expect(asks(topic).map((s) => [s.id, s.options.map((o) => o.id), s.note])).toEqual([
        ['in-view', ['yes', 'mostly', 'no'], 'optional'],
        ['arm-counts', ['none', 'few', 'many'], 'optional'],
        ['next-arm-easy', ['yes', 'mostly', 'no'], 'optional'],
        ['setup-card', ['yes', 'mostly', 'no'], 'optional'],
        ['one-leg', ['fine', 'oneTotal', 'untried'], 'optional'],
        ['set-number', ['lower', 'higher'], 'optional'],
      ]);
    });
  });

  describe('trainer kit at the gym (1.13.0, feeds Checkpoint J)', () => {
    const topic = byId('trainer-kit-gym');

    it('is for both the web app and the iPhone app, titled as in the plan', () => {
      expect(topic.title).toBe('Trainer kit at the gym');
      expect(topic.platform).toBe('any');
      expect(topic.recurring).toBeUndefined();
    });

    it('auto steps first, each with a Try it', () => {
      expect(topic.steps.slice(0, 4).map((s) => [s.id, s.kind, s.tryIt])).toEqual([
        ['effort', 'auto', 'today'],
        ['warm-ups', 'auto', 'today'],
        ['intake', 'auto', 'intake'],
        ['measurement', 'auto', 'fuel/measurements'],
      ]);
    });

    it('asks about warm-up weights, effort, short on time, setup cues and anything off', () => {
      expect(asks(topic).map((s) => [s.id, s.options.map((o) => o.id)])).toEqual([
        ['warmup-weights', ['right', 'light', 'heavy']],
        ['effort-helped', ['yes', 'mostly', 'no']],
        ['short-on-time', ['fit', 'over', 'untried']],
        ['setup-cues', ['helpful', 'many', 'notNeeded']],
        ['anything-off', ['nothing', 'something']],
      ]);
      for (const s of asks(topic)) {
        expect(s.note, s.id).toBe('optional');
        expect(s.multi, s.id).toBeUndefined();
        expect(s.setting, s.id).toBeUndefined();
      }
    });
  });

  describe('coach on your iPhone (1.14.0, Checkpoint J)', () => {
    const topic = byId('coach-iphone');

    it('is iPhone-only, titled as in the plan, not recurring, no decision steps', () => {
      expect(topic.title).toBe('Coach on your iPhone');
      expect(topic.checkpoint).toBe('Checkpoint J');
      expect(topic.platform).toBe('native');
      expect(topic.recurring).toBeUndefined();
      for (const s of asks(topic)) expect(s.setting, s.id).toBeUndefined();
    });

    it('auto steps first, each with a Try it (reminders to its own screen)', () => {
      expect(topic.steps.slice(0, 4).map((s) => [s.id, s.kind, s.tryIt])).toEqual([
        ['apple-answers', 'auto', 'coach'],
        ['mic', 'auto', 'coach'],
        ['reminder', 'auto', 'settings/reminders'],
        ['check-in', 'auto', 'coach'],
      ]);
    });

    it('asks about wrong answers, a wrong action, the voice, the mic and the trainer kit', () => {
      expect(asks(topic).map((s) => [s.id, s.options.map((o) => o.id), s.note])).toEqual([
        ['wrong-answers', ['none', 'few', 'many'], 'optional'],
        ['wrong-action', ['no', 'yes'], 'optional'],
        ['voice', ['right', 'much', 'little'], 'optional'],
        ['mic-heard', ['mostly', 'half', 'rarely'], 'optional'],
        ['kit-off', ['nothing', 'something'], 'optional'],
      ]);
      expect(asks(topic).find((s) => s.id === 'voice')?.tryIt).toBe('settings/coach');
      for (const s of asks(topic)) expect(s.multi, s.id).toBeUndefined();
    });
  });

  describe('published look (1.15.0, Checkpoint K)', () => {
    const topic = byId('published-look');

    it('is for both apps, titled as in the plan, ask steps only, no decision steps', () => {
      expect(topic.title).toBe('Published look');
      expect(topic.checkpoint).toBe('Checkpoint K');
      expect(topic.platform).toBe('any');
      expect(topic.recurring).toBeUndefined();
      expect(topic.owner).toBeUndefined();
      expect(autos(topic)).toEqual([]);
    });

    it('asks what still looks home-made, what assumed you, the first launch and the second install', () => {
      expect(asks(topic).map((s) => [s.id, s.options.map((o) => o.id), s.note])).toEqual([
        ['home-made', ['nothing', 'something'], 'optional'],
        ['assumed-you', ['no', 'yes'], 'optional'],
        ['first-launch', ['fine', 'much'], 'optional'],
        ['second-install', ['iphone', 'pwa', 'notYet'], 'optional'],
      ]);
      for (const s of asks(topic)) {
        expect(s.multi, s.id).toBeUndefined();
        expect(s.setting, s.id).toBeUndefined();
      }
      expect(asks(topic).find((s) => s.id === 'first-launch')?.tryIt).toBe('welcome');
    });

    it('says nothing about who the second person is', () => {
      const text = strings(topic).join(' ');
      expect(text).not.toMatch(/\b(he|his|him|she|her|hers|wife|husband)\b/i);
    });
  });

  it('the VeSync topic gains an iPhone-only body fat / lean mass auto step, after its question', () => {
    const t = byId('vesync');
    expect(t.platform).toBe('native');
    expect(t.steps.map((s) => [s.id, s.kind])).toEqual([
      ['types', 'ask'],
      ['body-comp', 'auto'],
    ]);
    expect(t.steps[1]?.tryIt).toBe('settings/health');
  });

  it('offers every learning exercise (from the rule data) in the miscount question', () => {
    const step = asks(byId('camera')).find((s) => s.id === 'miscounted');
    expect(step?.multi).toBe(true);
    const learning = RULES.filter((r) => r.status === 'learning').map((r) => r.exerciseId);
    expect(learning.length).toBeGreaterThan(0);
    expect(step?.options.map((o) => o.id)).toEqual([...learning, 'none']);
    for (const o of step?.options ?? []) expect(o.label).not.toMatch(/_/);
  });

  describe('decision steps', () => {
    const decisions = TODO_TOPICS.flatMap((t) =>
      asks(t)
        .filter((s) => s.setting !== undefined)
        .map((s) => ({ topic: t.id, step: s })),
    );

    it('only the four decision topics set a setting, each its own key', () => {
      expect(decisions.map((d) => [d.topic, d.step.setting?.key, d.step.setting?.path])).toEqual([
        ['apple-card', 'coach', 'appleCardReasons'],
        ['trainer-kit', 'trainerKit', ''],
        ['claude', 'coach', 'claudeWanted'],
        ['resign', 'signing', 'signing'],
      ]);
    });

    it('map only their own options; an unmapped option leaves the setting alone', () => {
      for (const { step } of decisions) {
        const opts = step.options.map((o) => o.id);
        for (const k of Object.keys(step.setting?.values ?? {})) expect(opts).toContain(k);
      }
      const values = (topic: string) =>
        decisions.find((d) => d.topic === topic)?.step.setting?.values;
      expect(values('apple-card')).toEqual({ yes: true, no: false });
      expect(values('trainer-kit')).toEqual({ keep: TRAINER_KIT_DEFAULTS });
      expect(values('claude')).toEqual({ yes: 'yes', later: 'later', no: 'no' });
      expect(values('resign')).toEqual({ free: 'free', paid: 'paid' });
    });

    it('never asks for the Claude key: no note on the Claude decision', () => {
      const step = asks(byId('claude'))[0];
      expect(step?.note).toBe('none');
      // 1.18.0: the key's own screen exists now; the step points there.
      expect(step?.why).toBe(
        'Your key goes in Settings > Coach > Claude coach. It is never asked for here.',
      );
      expect(step?.tryIt).toBe('settings/claude');
      expect(strings(byId('claude')).join(' ')).not.toMatch(/paste|type your key|api key:/i);
    });
  });

  it('trainer-kit defaults are the M12-q4 defaults', () => {
    expect(TRAINER_KIT_DEFAULTS).toEqual({
      measurementSites: [
        'leftArm',
        'rightArm',
        'chest',
        'waist',
        'hips',
        'leftThigh',
        'rightThigh',
      ],
      e1rmFormula: 'epley',
      warmups: 'firstHeavyLift',
      reviewWeeks: 5,
    });
  });
});
