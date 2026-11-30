import { CATEGORIES, QUESTION_BY_ID } from '../../data/atlas';
import { totalScore, type SessionState } from '../engine/session';
import type { PlayerData, RoundSummary, SessionSummary } from '../persistence/store';
import { DESTINATIONS, destinationIndex } from '../scoring';
import { addDays, dayNumber } from '../selection';
import type { CategoryId, ResultTier } from '../types';

/* ------------------------------------------------------------ summarize */

export function summarize(s: SessionState): SessionSummary {
  const rounds: RoundSummary[] = s.rounds
    .filter((r) => r.status)
    .map((r) => {
      const q = QUESTION_BY_ID.get(r.questionId)!;
      return {
        questionId: r.questionId,
        category: q.category,
        difficulty: q.difficulty,
        status: r.status!,
        points: r.result?.points ?? 0,
        tier: r.result?.tier ?? 'none',
        entityName: r.result?.entityName,
        input: r.input,
      };
    });
  return {
    id: s.id,
    mode: s.config.mode,
    label: s.config.label,
    dateKey: s.config.dateKey,
    startedAt: s.startedAt,
    endedAt: s.endedAt ?? s.startedAt,
    rounds,
    total: totalScore(s),
    maxTotal: rounds.length * 100,
  };
}

/** Destination reached by a finished journey. */
export function destinationFor(total: number, rounds = 7) {
  return DESTINATIONS[destinationIndex(rounds >= 7 ? total : (total / Math.max(1, rounds)) * 7)];
}

/* ------------------------------------------------------------ streaks */

export function streaks(data: PlayerData, today: string): { current: number; best: number } {
  const days = Object.keys(data.dailies).map(dayNumber).sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  let prev: number | null = null;
  for (const d of days) {
    run = prev != null && d === prev + 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  const set = new Set(Object.keys(data.dailies));
  let cursor = set.has(today) ? today : addDays(today, -1);
  let current = 0;
  while (set.has(cursor)) {
    current++;
    cursor = addDays(cursor, -1);
  }
  return { current, best };
}

/* ------------------------------------------------------------ stats */

/** Daily and archive quests (older saves may also hold sessions from modes that no longer exist). */
const isJourney = (s: SessionSummary) => s.mode === 'daily' || s.mode === 'archive';

export interface Stats {
  journeys: number;
  dailies: number;
  totalPoints: number;
  answered: number;
  averageJourney: number;
  averageRound: number;
  personalBest: number;
  previousScore: number | null;
  perfectMatches: number;
  tierCounts: Record<ResultTier, number>;
  categories: { id: CategoryId; label: string; avg: number; count: number }[];
  bestQuestion: { questionId: string; points: number; entityName?: string } | null;
  history: { sessionId: string; label: string; when: number; questionId: string; input?: string; entityName?: string; points: number; tier: ResultTier }[];
  streak: { current: number; best: number };
}

export function computeStats(data: PlayerData, today: string): Stats {
  const journeys = data.sessions.filter(isJourney);
  const rounds = data.sessions.flatMap((s) => s.rounds);
  const answered = rounds.filter((r) => r.status === 'answered');
  const tierCounts = { perfect: 0, nearly: 0, family: 0, close: 0, distant: 0, loose: 0, unranked: 0, none: 0 } as Record<ResultTier, number>;
  for (const r of rounds) tierCounts[r.tier]++;
  const categories = CATEGORIES.map((c) => {
    const rs = rounds.filter((r) => r.category === c.id);
    return { id: c.id as CategoryId, label: c.label, count: rs.length, avg: rs.length ? rs.reduce((a, r) => a + r.points, 0) / rs.length : 0 };
  });
  const best = [...answered].sort((a, b) => b.points - a.points)[0];
  const lastJourney = journeys[journeys.length - 1];
  return {
    journeys: journeys.length,
    dailies: Object.keys(data.dailies).length,
    totalPoints: rounds.reduce((a, r) => a + r.points, 0),
    answered: answered.length,
    averageJourney: journeys.length ? journeys.reduce((a, s) => a + (s.total / Math.max(1, s.rounds.length)) * 7, 0) / journeys.length : 0,
    averageRound: rounds.length ? rounds.reduce((a, r) => a + r.points, 0) / rounds.length : 0,
    personalBest: Math.max(0, ...journeys.map((s) => s.total)),
    previousScore: lastJourney ? lastJourney.total : null,
    perfectMatches: tierCounts.perfect,
    tierCounts,
    categories,
    bestQuestion: best ? { questionId: best.questionId, points: best.points, entityName: best.entityName } : null,
    history: data.sessions
      .flatMap((s) => s.rounds.map((r) => ({ sessionId: s.id, label: s.label, when: s.endedAt, questionId: r.questionId, input: r.input, entityName: r.entityName, points: r.points, tier: r.tier })))
      .reverse(),
    streak: streaks(data, today),
  };
}

/** Record a finished session (pure). */
export function recordSession(data: PlayerData, state: SessionState, now = Date.now()) {
  const summary = summarize(state);
  if (data.sessions.some((s) => s.id === summary.id)) return { data, summary };
  const unrankedNew = state.rounds
    .filter((r) => r.result?.tier === 'unranked')
    .map((r) => ({ questionId: r.questionId, questionVersion: QUESTION_BY_ID.get(r.questionId)?.version ?? 1, entityId: r.result!.entityId, name: r.result!.entityName, timestamp: now }));
  const next: PlayerData = {
    ...data,
    sessions: [...data.sessions, summary].slice(-500),
    dailies: { ...data.dailies },
    unranked: [...data.unranked, ...unrankedNew].slice(-500),
    recentQuestions: [...data.recentQuestions.filter((id) => !summary.rounds.some((r) => r.questionId === id)), ...summary.rounds.map((r) => r.questionId)].slice(-80),
    inProgress: { ...data.inProgress },
  };
  if (summary.mode === 'daily' && summary.dateKey && !next.dailies[summary.dateKey]) {
    next.dailies[summary.dateKey] = { sessionId: summary.id, total: summary.total, completedAt: now };
  }
  return { data: next, summary };
}

/* ------------------------------------------------------------ sharing */

/** One symbol per question, in the game's tier colours; a Perfect Match shines. */
export const SHARE_SYMBOL: Record<ResultTier, string> = { perfect: '🌟', nearly: '🟨', family: '🟩', close: '🟦', distant: '🟪', loose: '⬜', unranked: '⬜', none: '⬛' };

/** How the whole journey went, at a glance: the Summit earns the trophy. */
export function shareBadge(total: number, rounds = 7): string {
  const j = rounds >= 7 ? total : (total / Math.max(1, rounds)) * 7;
  return j >= 600 ? '🏆' : j >= 450 ? '🚀' : j >= 300 ? '⛵' : '🧭';
}

/** "SIMMLY — DAILY QUEST #10" (or "… QUEST #4 · ARCHIVES" for a replayed one). */
export function shareTitle(s: SessionSummary): string {
  if (s.dateKey) return `SIMMLY — ${s.mode === 'daily' ? 'DAILY QUEST' : 'QUEST'} #${dayNumber(s.dateKey) + 1}${s.mode === 'archive' ? ' · ARCHIVES' : ''}`;
  return `SIMMLY — ${s.label.toUpperCase()}`;
}

/**
 * The share text — only the quest's date, the score and one symbol per question:
 *
 *   SIMMLY | NOVEMBER 24
 *
 *   🚀 465 / 700
 *   🌟🟦🟨⬛🟪⬜🟩
 *
 * No links, no answers, no extra copy.
 */
export function shareText(s: SessionSummary): string {
  const when = s.dateKey ? new Date(`${s.dateKey}T12:00:00`) : new Date(s.endedAt);
  const date = when.toLocaleDateString('en-US', { month: 'long', day: 'numeric' }).toUpperCase();
  return [`SIMMLY | ${date}`, '', `${shareBadge(s.total, s.rounds.length)} ${s.total} / ${s.maxTotal}`, s.rounds.map((r) => SHARE_SYMBOL[r.tier]).join('')].join('\n');
}
