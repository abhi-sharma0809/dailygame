import { describe, expect, it } from 'vitest';
import { ATLAS, QUESTION_BY_ID, QUESTIONS } from '../src/data/atlas';
import { compact, normalize } from '../src/game/answerResolution/resolver';
import { buildQuestion, evaluate, resolveAnswer } from '../src/game/engine/questions';
import { addDays, dailyQuestionIds } from '../src/game/selection';
import { TIER_POINTS, type TierId } from '../src/game/types';

/* The 2026-11-30 content expansion: 150 questions that join the daily rotation
 * on their added= date without changing any earlier Daily Quest. */

const EXPANSION = '2026-11-30';
const NEW = QUESTIONS.filter((q) => q.added === EXPANSION);
const Q = (id: string) => buildQuestion(QUESTION_BY_ID.get(id)!);
const lock = (id: string, text: string) => {
  const q = Q(id);
  const r = resolveAnswer(q, text);
  if (r.kind !== 'accept') throw new Error(`${id}: "${text}" → ${r.kind}${'message' in r ? `: ${r.message}` : ''}`);
  return evaluate(q, r.entity.id);
};

describe('expansion bank', () => {
  it('adds exactly 150 questions to the original 101', () => {
    expect(NEW).toHaveLength(150);
    expect(QUESTIONS.filter((q) => !q.added)).toHaveLength(101);
  });
  it('gives every new question a full, explained board', () => {
    for (const q of NEW) {
      expect(q.prompt, q.id).toMatch(/^Name /);
      expect(q.hint && q.rationale && q.dims.length, q.id).toBeTruthy();
      expect(q.board.length, q.id).toBeGreaterThanOrEqual(14);
      expect(q.board.some((b) => b.tier === 'perfect'), q.id).toBe(true);
      expect(q.board.filter((b) => b.tier === 'perfect').length, q.id).toBeLessThanOrEqual(3);
      for (const b of q.board) expect(b.why.split(/\s+/).length, `${q.id}: ${b.name}`).toBeGreaterThanOrEqual(3);
    }
  });
  it('never reuses a reference within a universe', () => {
    const refs = QUESTIONS.map((q) => `${q.universe}|${buildQuestion(q).reference.id}`);
    expect(new Set(refs).size).toBe(refs.length);
  });
  it('resolves every ranked answer and each of its aliases to the right entity', () => {
    for (const def of NEW) {
      const q = buildQuestion(def);
      for (const r of q.ranked) {
        for (const text of [r.entity.name, ...r.entity.aliases]) {
          const res = resolveAnswer(q, text);
          const ok = (res.kind === 'accept' || res.kind === 'confirm') ? res.entity.id === r.entity.id : res.kind === 'choose' && res.options.some((o) => o.id === r.entity.id);
          expect(ok, `${def.id}: "${text}" → ${res.kind}`).toBe(true);
        }
      }
    }
  });
});

describe('expansion answers by tier, across categories', () => {
  it.each<[string, string, TierId | 'unranked']>([
    // exact canonical, strong
    ['animal_elephant', 'Woolly mammoth', 'perfect'],
    ['tv_survivor', 'Big Brother', 'perfect'],
    ['movie_jaws', 'The Meg', 'nearly'],
    ['country_india', 'Pakistan', 'perfect'],
    ['city_las_vegas', 'Macau', 'perfect'],
    ['food_coca_cola', 'Pepsi', 'perfect'],
    ['game_lol', 'Dota 2', 'perfect'],
    ['sport_cricket', 'Baseball', 'perfect'],
    ['person_einstein', 'Isaac Newton', 'perfect'],
    ['char_grinch', 'Ebenezer Scrooge', 'perfect'],
    ['obj_pen', 'Pencil', 'perfect'],
    // aliases, case and punctuation
    ['animal_elephant', 'MAMMOTH', 'perfect'],
    ['tv_peaky', 'boardwalk empire', 'perfect'],
    ['tv_atla', 'korra', 'perfect'],
    ['movie_godfather', 'Godfather 2', 'perfect'],
    ['movie_top_gun', 'top gun maverick', 'perfect'],
    ['game_portal', 'talos principle', 'perfect'],
    ['person_mj', 'prince', 'perfect'],
    ['char_yoda', 'baby yoda', 'perfect'],
    ['char_bond', 'ethan-hunt', 'perfect'],
    ['obj_vacuum', '  broom  ', 'perfect'],
    ['food_lemon', 'tangerine', 'family'],
    ['country_ireland', 'Scotland', 'perfect'],
    ['country_ireland', 'Wales', 'perfect'],
    // moderate and weak
    ['animal_cat', 'dog', 'close'],
    ['tv_lost', 'Survivor', 'distant'],
    ['city_rome', 'Kyoto', 'distant'],
    ['food_steak', 'tofu', 'loose'],
    ['sport_chess', 'curling', 'close'],
    ['movie_scream', 'The Sixth Sense', 'loose'],
    // valid but unranked: a real answer of the right kind that isn't on the board
    ['animal_kangaroo', 'giraffe', 'unranked'],
    ['tv_greys', 'Seinfeld', 'unranked'],
    ['food_banana', 'blueberry', 'unranked'],
    ['person_snoop', 'Meryl Streep', 'unranked'],
    ['sport_surfing', 'darts', 'unranked'],
  ])('%s: "%s" → %s', (qid, text, tier) => {
    const r = lock(qid, text);
    expect(r.tier).toBe(tier);
    expect(r.points).toBe(tier === 'unranked' ? 30 : TIER_POINTS[tier]);
  });
  it('corrects small typos on new answers', () => {
    expect(lock('tv_sherlock', 'Elemantary').entityName).toBe('Elementary');
    expect(lock('animal_octopus', 'cuttlefsh').entityName).toBe('Cuttlefish');
  });
  it('rejects invalid answers with a reason', () => {
    const cases: [string, string, RegExp][] = [
      ['tv_squid_game', 'Titanic', /movie/],
      ['food_banana', 'pizza', /isn't a fruit/],
      ['food_coca_cola', 'cheeseburger', /isn't a drink/],
      ['food_coca_cola', 'Diet Coke', /kind of/],
      ['animal_parrot', 'macaw', /kind of/],
      ['animal_snake', 'python', /kind of/],
      ['obj_vacuum', 'roomba', /kind of/],
      ['char_superman', 'superman', /itself/],
      ['person_messi', 'messi', /itself/],
      ['sport_mma', 'qzqzqz', /isn't in the Atlas/],
    ];
    for (const [qid, text, msg] of cases) {
      const r = resolveAnswer(Q(qid), text);
      expect(r.kind, `${qid}: ${text}`).toBe('reject');
      if (r.kind === 'reject') expect(r.message, `${qid}: ${text}`).toMatch(msg);
    }
  });
  it('keeps new aliases from colliding with other entries', () => {
    for (const u of Object.values(ATLAS.universes)) {
      const owner = new Map<string, string>();
      for (const e of u.entities) owner.set(compact(normalize(e.name)), e.id);
      for (const e of u.entities) for (const a of e.aliases) {
        const o = owner.get(compact(normalize(a)));
        expect(o === undefined || o === e.id, `${u.id}: alias "${a}" of ${e.name}`).toBe(true);
      }
    }
  });
});

describe('expansion and the daily draw', () => {
  it('leaves every Daily Quest before the expansion unchanged', () => {
    // captured from the 101-question bank before the expansion
    expect(dailyQuestionIds('2026-11-15')).toEqual(['movie_home_alone', 'country_canada', 'food_apple', 'animal_shark', 'game_animal_crossing', 'tv_seinfeld', 'sport_volleyball']);
    expect(dailyQuestionIds('2026-11-29')).toEqual(['animal_wolf', 'tv_got', 'movie_lion_king', 'food_pizza', 'char_iron_man', 'obj_watch', 'country_brazil']);
    for (let d = 0; d < 15; d++) for (const id of dailyQuestionIds(addDays('2026-11-15', d))) expect(QUESTION_BY_ID.get(id)!.added).toBe('');
  });
  it('brings every new question into rotation within a month, without close repeats', () => {
    const newIds = new Set(NEW.filter((q) => !q.retired).map((q) => q.id));
    const seen = new Set<string>();
    const last = new Map<string, number>();
    for (let d = 0; d < 400; d++) {
      const ids = dailyQuestionIds(addDays(EXPANSION, d));
      expect(new Set(ids.map((x) => QUESTION_BY_ID.get(x)!.category)).size).toBe(7);
      for (const x of ids) {
        if (last.has(x)) expect(d - last.get(x)!).toBeGreaterThanOrEqual(8);
        last.set(x, d);
        if (newIds.has(x) && d < 31) seen.add(x);
      }
    }
    expect(seen.size).toBe(newIds.size);
  });
});

describe('retired questions', () => {
  const RETIRED = QUESTIONS.filter((q) => q.retired);
  it('retires the too-niche games from 2026-12-01', () => {
    expect(RETIRED.map((q) => q.id).sort()).toEqual(['game_dark_souls', 'game_halo', 'game_lol', 'game_overwatch', 'game_portal', 'game_skyrim']);
    for (const q of RETIRED) expect(q.retired).toBe('2026-12-01');
  });
  it('never draws a retired question on or after its retirement day', () => {
    for (let d = 0; d < 400; d++) {
      const day = addDays('2026-11-30', d);
      for (const id of dailyQuestionIds(day)) {
        const r = QUESTION_BY_ID.get(id)!.retired;
        expect(!r || day < r, `${day}: ${id}`).toBe(true);
      }
    }
  });
  it('leaves earlier quests alone (2026-11-30 still has Portal)', () => {
    expect(dailyQuestionIds('2026-11-30')).toEqual(['person_ali', 'char_wednesday', 'obj_candle', 'animal_bat', 'tv_lost', 'game_portal', 'sport_curling']);
  });
});
