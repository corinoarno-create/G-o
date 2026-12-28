// Lecture et enregistrement des temps de mes manches.
import type { WorldData } from '../data/world.ts';
import type { SessionSummary } from '../game/session.ts';
import { eligibleIds, type PreparedGame } from '../game/start.ts';
import { detectDevice } from '../lib/device.ts';
import { getSetting, putSetting } from '../storage/db.ts';
import { progressDb } from '../storage/progress-db.ts';
import type { ExerciseId } from '../game/exercises.ts';
import { bestRuns, isTimedExercise, mergeRuns, parseRunTimesKey, recentRuns, runSize, runTimesKey, type RunSize, type RunTime } from './run-times.ts';

/** Historique d'une manche, avec le temps qu'on vient de faire. */
export interface FinishedRun {
  runs: RunTime[];
  current: RunTime;
}

export const loadRuns = async (key: string): Promise<RunTime[]> => getSetting<RunTime[]>(await progressDb(), key, []);

/** Enregistre le temps d'une manche terminée. Null si elle n'entre dans aucun historique. */
export async function saveRun(world: WorldData, game: PreparedGame, summary: SessionSummary): Promise<FinishedRun | null> {
  const { request } = game;
  if (request.kind !== 'builder' || !isTimedExercise(request.exercise)) return null;
  const size = runSize(summary.total, eligibleIds(world, request.exercise, request.zone).length);
  if (size === null) return null;
  const key = runTimesKey(request.exercise, request.zone.id, size);
  const current: RunTime = {
    at: Date.now(),
    ms: Math.round(summary.durationMs),
    correct: summary.firstTryCorrect,
    total: summary.total,
    device: detectDevice(),
  };
  const runs = mergeRuns(await loadRuns(key), [current]);
  await putSetting(await progressDb(), key, runs);
  return { runs, current };
}

/** Record d'une manche : son meilleur temps. */
export interface RunRecord {
  exercise: ExerciseId;
  zoneId: string;
  size: RunSize;
  best: RunTime;
  /** Dernière fois que j'ai joué cette manche (ms). */
  lastAt: number;
}

/** Tous mes records, la manche jouée le plus récemment d'abord. */
export async function loadRecords(): Promise<RunRecord[]> {
  const settings = await (await progressDb()).getAll('settings');
  return settings
    .flatMap(({ key, value }) => {
      const parsed = parseRunTimesKey(key);
      const runs = Array.isArray(value) ? (value as RunTime[]) : [];
      return parsed && runs.length ? [{ ...parsed, best: bestRuns(runs)[0]!, lastAt: recentRuns(runs)[0]!.at }] : [];
    })
    .sort((a, b) => b.lastAt - a.lastAt);
}
