// Temps de mes manches (mode Initié) : un historique par exercice, zone et nombre de questions,
// pour me challenger sur les manches qui existent déjà. Fonctions pures, sans base ni affichage.
//
// Chaque historique est un réglage de la base (« runTimes:<exercice>:<zone>:<nombre> ») : il suit ainsi
// l'export et la synchronisation. À la fusion, deux historiques sont réunis (voir storage/merge.ts).
import { CATEGORIES, COUNTS } from '../builder/options.ts';
import type { Device } from '../engine/grading.ts';
import type { ExerciseId } from '../game/exercises.ts';

/** Nombre de meilleurs temps affichés, et de temps récents gardés en plus. */
export const BEST_RUNS = 5;
export const RECENT_RUNS = 10;

export const RUN_TIMES_PREFIX = 'runTimes:';

export interface RunTime {
  /** Fin de la manche (ms) ; identifie aussi le temps. */
  at: number;
  /** Durée de la manche. */
  ms: number;
  /** Réponses justes du premier coup. */
  correct: number;
  total: number;
  device: Device;
}

/** Nombre de questions tel qu'on le choisit : 10, 20, 50 ou toute la zone. */
export type RunSize = number | 'all';

/**
 * Catégorie de taille d'une manche : « tout » si elle couvre toute la zone, sinon 10, 20 ou 50.
 * Null pour une taille quelconque (13 révisions dues…) : son temps ne se compare à rien.
 */
export function runSize(questions: number, zoneTotal: number): RunSize | null {
  if (questions <= 0) return null;
  if (questions === zoneTotal) return 'all';
  return COUNTS.includes(questions) ? questions : null;
}

/** L'exercice est-il chronométré ? Seulement ceux du mode Initié. */
export const isTimedExercise = (exercise: ExerciseId): boolean =>
  CATEGORIES.some((category) => category.mode === 'initie' && category.modes.some((mode) => mode.exercise === exercise));

export const runTimesKey = (exercise: ExerciseId, zoneId: string, size: RunSize) => `${RUN_TIMES_PREFIX}${exercise}:${zoneId}:${size}`;

/** Relit la clé d'un historique (null si ce n'en est pas une, ou si l'exercice n'existe plus). */
export function parseRunTimesKey(key: string): { exercise: ExerciseId; zoneId: string; size: RunSize } | null {
  if (!key.startsWith(RUN_TIMES_PREFIX)) return null;
  const [exercise, zoneId, size] = key.slice(RUN_TIMES_PREFIX.length).split(':');
  if (!exercise || !zoneId || !size || !isTimedExercise(exercise as ExerciseId)) return null;
  return { exercise: exercise as ExerciseId, zoneId, size: size === 'all' ? 'all' : Number(size) };
}

/** Du plus rapide au plus lent ; à égalité, le plus ancien garde sa place. */
const byTime = (a: RunTime, b: RunTime) => a.ms - b.ms || a.at - b.at;

export const bestRuns = (runs: readonly RunTime[]): RunTime[] => [...runs].sort(byTime).slice(0, BEST_RUNS);

/** Les derniers temps, du plus récent au plus ancien. */
export const recentRuns = (runs: readonly RunTime[]): RunTime[] => [...runs].sort((a, b) => b.at - a.at).slice(0, RECENT_RUNS);

/** Réunit deux historiques sans doublon, en gardant les meilleurs temps et les plus récents (triés par date). */
export function mergeRuns(a: readonly RunTime[], b: readonly RunTime[]): RunTime[] {
  const all = [...new Map([...b, ...a].map((run) => [run.at, run])).values()];
  const kept = new Set([...bestRuns(all), ...recentRuns(all)]);
  return [...kept].sort((x, y) => x.at - y.at);
}

/** Place d'un temps dans l'historique (1 = record). */
export const rankOf = (runs: readonly RunTime[], at: number): number => [...runs].sort(byTime).findIndex((run) => run.at === at) + 1;
