// Calculs de la page « Ma progression » : de quoi me challenger (refonte du 28/12/2026).
// Fonctions pures, à partir des cartes mémoire et du journal ; l'affichage est dans ProgressScreen.tsx.
import type { WorldData } from '../data/world.ts';
import { median } from '../engine/grading.ts';
import { isScheduled, masteryOf, parseCardKey, trackOf, type MemoryCard, type Skill, type Srs } from '../engine/srs.ts';
import { EXERCISES, type ExerciseId } from '../game/exercises.ts';
import { itemCountry, itemIds } from '../game/items.ts';
import { EXERCISES_FOR_SKILL } from '../game/questions.ts';
import { weakness } from '../game/selection.ts';
import type { Zone } from '../map/zones.ts';
import type { CardRecord, ReviewRecord } from '../storage/schema.ts';

/** Nombre de points faibles listés, et travaillés d'un coup. */
export const WEAK_COUNT = 10;
/** Nombre de propositions « À relancer ». */
export const NEGLECTED_COUNT = 5;
/** Expert : nombre d'éléments déjà travaillés dans une région pour la proposer (la plus petite manche). */
export const EXPERT_MIN_SEEN = 10;
/** Période sur laquelle on regarde ce que je joue peu, et mes temps de réponse. */
export const RECENT_DAYS = 30;
/** Écart d'une capitale : moyenne de ses derniers placements (elle suit ainsi mes progrès). */
export const PLACEMENTS_KEPT = 3;

/** Minuit (heure locale) du jour donné, décalé de quelques jours. */
export function startOfDay(date: Date, offsetDays = 0): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offsetDays);
}

const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
const mean = (values: number[]): number | null => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null);

/** Continents du jeu (l'Antarctique n'a pas de case dans le carnet). */
export const regionsOf = (zones: Zone[]): Zone[] => zones.filter((zone) => zone.kind === 'continent' && zone.id !== 'antarctica');

/** Exercice qui représente une compétence (pour la rejouer). */
export const exerciseOfSkill = (skill: Skill): ExerciseId => EXERCISES_FOR_SKILL[skill][0]!;

/** Exercice d'une réponse : le drapeau se joue dans les deux sens, que la façon de répondre distingue. */
export const exerciseOfReview = (review: Pick<ReviewRecord, 'skill' | 'mode'>): ExerciseId =>
  review.skill === 'flag' && review.mode === 'choice' ? 'country-to-flag' : exerciseOfSkill(review.skill);

// --- Mes 7 derniers jours ----------------------------------------------------------------------

export interface PeriodStats {
  daysPlayed: number;
  /** Questions jouées (premières réponses). */
  questions: number;
  /** Part de réussite du premier coup (null sans question). */
  accuracy: number | null;
  /** Éléments devenus « acquis » pendant la période. */
  acquired: number;
}

/**
 * Les 7 derniers jours et les 7 d'avant. Des périodes glissantes plutôt que des semaines du lundi au dimanche :
 * on compare toujours autant de jours.
 */
export function comparePeriods(reviews: ReviewRecord[], srs: Srs, now: Date): { current: PeriodStats; previous: PeriodStats } {
  const start = startOfDay(now, -6);
  const previousStart = startOfDay(now, -13);
  const played = (from: Date, to: Date | null) => {
    const inside = reviews.filter((r) => r.at >= from && (!to || r.at < to));
    const first = inside.filter((r) => r.firstAttempt);
    return {
      daysPlayed: new Set(inside.map((r) => dayKey(r.at))).size,
      questions: first.length,
      accuracy: first.length ? first.filter((r) => r.correct).length / first.length : null,
    };
  };

  // Le journal garde les notes, pas le niveau de maîtrise : on rejoue l'histoire des cartes récentes.
  const recentKeys = new Set(reviews.filter((r) => r.at >= previousStart && r.grade && isScheduled(r.skill)).map((r) => r.cardKey));
  const histories = new Map<string, ReviewRecord[]>();
  for (const review of reviews) {
    if (!review.grade || !recentKeys.has(review.cardKey)) continue;
    const list = histories.get(review.cardKey);
    if (list) list.push(review);
    else histories.set(review.cardKey, [review]);
  }
  const isStrong = (card: MemoryCard | null) => card !== null && ['acquired', 'mastered'].includes(masteryOf(card));
  let acquired = 0;
  let previousAcquired = 0;
  for (const history of histories.values()) {
    history.sort((a, b) => a.at.getTime() - b.at.getTime());
    let card: MemoryCard | null = null;
    let atPreviousStart = false;
    let atStart = false;
    for (const review of history) {
      card = srs.review(card ?? srs.newCard(review.at), review.grade!, review.at).card;
      if (review.at < previousStart) atPreviousStart = isStrong(card);
      if (review.at < start) atStart = isStrong(card);
    }
    if (isStrong(card) && !atStart) acquired += 1;
    if (atStart && !atPreviousStart) previousAcquired += 1;
  }

  return {
    current: { ...played(start, null), acquired },
    previous: { ...played(previousStart, start), acquired: previousAcquired },
  };
}

// --- À relancer --------------------------------------------------------------------------------

export interface NeglectedItem {
  exercise: ExerciseId;
  zone: Zone;
  /** Dernière fois que je l'ai joué (null : jamais). */
  lastAt: Date | null;
  /** Questions jouées ces 30 derniers jours. */
  recent: number;
  /** Nombre d'éléments qu'on peut demander : toute la région, ou en Expert seulement ceux déjà travaillés. */
  total: number;
}

export const isExpert = (exercise: ExerciseId): boolean => trackOf(EXERCISES[exercise].skill) === 'expert';

/**
 * Exercices × régions que je joue le moins : d'abord ceux où j'ai le moins joué ces 30 derniers jours (rapporté au
 * nombre d'éléments), puis les plus anciens. Les propositions varient l'exercice et la région. En Expert,
 * on ne propose que ce que j'ai déjà travaillé : les régions où j'ai vu assez d'éléments dans cet exercice.
 */
export function neglected(world: WorldData, zones: Zone[], reviews: ReviewRecord[], now: Date, count = NEGLECTED_COUNT): NeglectedItem[] {
  const since = startOfDay(now, -RECENT_DAYS);
  const played = new Map<string, { lastAt: Date; recent: number; seen: Set<string> }>();
  for (const review of reviews) {
    if (!review.firstAttempt) continue;
    const key = `${exerciseOfReview(review)}|${itemCountry(world, review.entityId)?.continent}`;
    const entry = played.get(key) ?? { lastAt: review.at, recent: 0, seen: new Set<string>() };
    if (review.at > entry.lastAt) entry.lastAt = review.at;
    if (review.at >= since) entry.recent += 1;
    entry.seen.add(review.entityId);
    played.set(key, entry);
  }
  const candidates = (Object.keys(EXERCISES) as ExerciseId[])
    .flatMap((exercise) =>
      regionsOf(zones).map((zone): NeglectedItem => {
        const entry = played.get(`${exercise}|${zone.id}`);
        const total = isExpert(exercise) ? (entry?.seen.size ?? 0) : itemIds(world, exercise, zone.entityIds).length;
        return { exercise, zone, lastAt: entry?.lastAt ?? null, recent: entry?.recent ?? 0, total };
      }),
    )
    .filter((item) => item.total >= (isExpert(item.exercise) ? EXPERT_MIN_SEEN : 1))
    .sort((a, b) => a.recent / a.total - b.recent / b.total || (a.lastAt?.getTime() ?? 0) - (b.lastAt?.getTime() ?? 0));

  const chosen: NeglectedItem[] = [];
  while (chosen.length < count) {
    const free = candidates.filter((item) => !chosen.includes(item));
    const next =
      free.find((item) => chosen.every((c) => c.exercise !== item.exercise && c.zone.id !== item.zone.id)) ??
      free.find((item) => chosen.every((c) => c.exercise !== item.exercise)) ??
      free[0];
    if (!next) break;
    chosen.push(next);
  }
  return chosen;
}

// --- À renforcer -------------------------------------------------------------------------------

export interface WeakItem {
  entityId: string;
  skill: Skill;
  exercise: ExerciseId;
  lapses: number;
}

/** Cartes déjà vues les plus fragiles, classées comme le contenu « Points faibles » d'une manche. */
export function weakItems(world: WorldData, cards: Map<string, CardRecord>, now: Date): WeakItem[] {
  return [...cards.values()]
    .filter((record) => record.card.reps > 0 && isScheduled(parseCardKey(record.key).skill) && masteryOf(record.card) !== 'mastered' && itemCountry(world, record.entityId) !== undefined)
    .sort((a, b) => weakness(b.card, now) - weakness(a.card, now))
    .slice(0, WEAK_COUNT)
    .map((record) => {
      const { entityId, skill } = parseCardKey(record.key);
      return { entityId, skill, exercise: exerciseOfSkill(skill), lapses: record.card.lapses };
    });
}

// --- Mes chiffres précis -----------------------------------------------------------------------

export interface CapitalPrecision {
  zone: Zone;
  /** Moyenne des écarts de la zone (km). */
  averageKm: number;
  /** Nombre de capitales de la zone. */
  total: number;
  /** Capitales déjà placées, de la mieux à la moins bien placée. */
  capitals: Array<{ entityId: string; km: number }>;
}

/** Précision des capitales placées : le Monde, puis chaque région où j'ai joué. */
export function capitalPrecision(world: WorldData, zones: Zone[], reviews: ReviewRecord[]): CapitalPrecision[] {
  const distances = new Map<string, number[]>();
  const placed = reviews
    .filter((r) => r.skill === 'locate-capital' && r.firstAttempt && r.distanceKm !== undefined)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  for (const review of placed) distances.set(review.entityId, [...(distances.get(review.entityId) ?? []), review.distanceKm!]);
  return [...zones.filter((zone) => zone.kind === 'world'), ...regionsOf(zones)].flatMap((zone) => {
    const ids = itemIds(world, 'locate-capital', zone.entityIds);
    const capitals = ids
      .filter((id) => distances.has(id))
      .map((entityId) => ({ entityId, km: mean(distances.get(entityId)!.slice(-PLACEMENTS_KEPT))! }))
      .sort((a, b) => a.km - b.km);
    const averageKm = mean(capitals.map((c) => c.km));
    return averageKm === null ? [] : [{ zone, averageKm, total: ids.length, capitals }];
  });
}

export interface ResponseTime {
  exercise: ExerciseId;
  /** Temps médian des 30 derniers jours (ms). */
  ms: number;
  /** Temps médian des 30 jours d'avant (null si je n'y ai pas joué). */
  previousMs: number | null;
  /** Par région, de la plus rapide à la plus lente. */
  regions: Array<{ zone: Zone; ms: number }>;
}

/** Temps de réponse par exercice : premières réponses justes, sans indice. Médiane, pour ignorer les interruptions. */
export function responseTimes(world: WorldData, zones: Zone[], reviews: ReviewRecord[], now: Date): ResponseTime[] {
  const since = startOfDay(now, -RECENT_DAYS);
  const before = startOfDay(now, -2 * RECENT_DAYS);
  const useful = reviews.filter((r) => r.firstAttempt && r.correct && !r.usedHint && r.at >= before);
  return (Object.keys(EXERCISES) as ExerciseId[]).flatMap((exercise) => {
    const mine = useful.filter((r) => exerciseOfReview(r) === exercise);
    const recent = mine.filter((r) => r.at >= since);
    const ms = median(recent.map((r) => r.responseMs));
    if (ms === null) return [];
    const regions = regionsOf(zones)
      .flatMap((zone) => {
        const value = median(recent.filter((r) => itemCountry(world, r.entityId)?.continent === zone.id).map((r) => r.responseMs));
        return value === null ? [] : [{ zone, ms: value }];
      })
      .sort((a, b) => a.ms - b.ms);
    return [{ exercise, ms, previousMs: median(mine.filter((r) => r.at < since).map((r) => r.responseMs)), regions }];
  });
}
