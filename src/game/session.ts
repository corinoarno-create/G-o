// Logique d'une manche, sans affichage : propositions de drapeaux,
// évaluation des réponses (avec des messages positifs) et bilan de fin de manche.
import type { CityEntity, CountryEntity } from '../data/types.ts';
import type { WorldData } from '../data/world.ts';
import { judgeAreaPin, judgePointPin, type PinCloseness } from '../engine/geo.ts';
import type { AnswerMode } from '../engine/grading.ts';
import type { MasteryLevel } from '../engine/srs.ts';
import { matchAnswer, normalize } from '../engine/text-match.ts';
import { capitalAnswers, countryAnswers, rivalAnswers, type ExerciseId } from './exercises.ts';
import { cityAnswers, cityRivals } from './items.ts';
import { formatPopulation, isPopulationExercise, judgePopulation, parsePopulation, roundPopulation, type PopulationJudgement } from './population.ts';
import type { QuestionRef } from './questions.ts';
import { shuffle, type Rng } from './selection.ts';

/**
 * Quatre drapeaux à proposer : le bon et trois autres, de préférence de la même sous-région
 * (les drapeaux voisins se ressemblent souvent), sinon du même continent.
 */
export function buildFlagChoices(entity: CountryEntity, pool: CountryEntity[], rng: Rng = Math.random, count = 4): string[] {
  const others = shuffle(
    pool.filter((other) => other.id !== entity.id),
    rng,
  );
  const ranked = [
    ...others.filter((o) => o.subregion === entity.subregion),
    ...others.filter((o) => o.subregion !== entity.subregion && o.continent === entity.continent),
    ...others.filter((o) => o.continent !== entity.continent),
  ];
  return shuffle([entity.id, ...ranked.slice(0, count - 1).map((o) => o.id)], rng);
}

export type AnswerInput =
  | { kind: 'pin'; entityId: string | null; lonLat: [number, number] | null }
  | { kind: 'type'; text: string }
  | { kind: 'choice'; entityId: string };

export interface Evaluation {
  correct: boolean;
  /** Façon dont on a répondu (pour les temps de référence). */
  mode: AnswerMode;
  /** Bonne réponse, telle qu'on l'affiche. */
  expected: string;
  /** Bonne réponse avec son contexte (« Lima (Pérou) »), affichée sous le message après une erreur. */
  answerLabel: string;
  /**
   * Message affiché, toujours bienveillant. Les noms de pays sont cités sans article (« Tu as touché :
   * Venezuela »), car les données ne disent pas s'il faut « le », « la », « les » ou « l' ».
   */
  message: string;
  closeness?: PinCloseness;
  distanceKm?: number;
  /** Entité cliquée ou choisie, quand ce n'est pas la bonne. */
  chosenEntityId?: string | null;
  typed?: string;
  /** Longueur du nom attendu (pour corriger le temps de saisie). */
  answerLength?: number;
  /** Population : réponse comparée au vrai chiffre (absent sans réponse). */
  population?: PopulationJudgement;
}

const PRAISES = ['Bravo !', 'Exact !', 'Parfait !', 'Bien vu !', 'Excellent !'];

const formatKm = (km: number) => `${Math.round(km).toLocaleString('fr-FR')} km`;

/** Ce qu'on attend en saisie : le nom, les réponses acceptées, les confusions possibles. */
function typedTarget(exercise: ExerciseId, entity: CountryEntity, world: WorldData, city?: CityEntity) {
  if (exercise === 'name-city' && city) {
    return { expected: city.name, accepted: cityAnswers(city), rivals: cityRivals(world, city), label: `${city.name} (${entity.name})`, other: 'une autre ville' };
  }
  if (exercise === 'name-capital') {
    const expected = entity.capital!.name;
    return { expected, accepted: capitalAnswers(entity), rivals: rivalAnswers(world, 'capitals', entity.id), label: `${expected} (${entity.name})`, other: 'une autre capitale' };
  }
  return { expected: entity.name, accepted: countryAnswers(entity), rivals: rivalAnswers(world, 'countries', entity.id), label: entity.name, other: 'un autre pays' };
}

/**
 * Évalue une réponse. `entity` est le pays de la question ; pour une ville (mode Expert), `city` est la ville
 * demandée et `entity` son pays.
 */
export function evaluateAnswer(
  exercise: ExerciseId,
  entity: CountryEntity,
  input: AnswerInput,
  world: WorldData,
  rng: Rng = Math.random,
  city?: CityEntity,
): Evaluation {
  const praise = PRAISES[Math.floor(rng() * PRAISES.length)]!;
  const nameOf = (id: string | null | undefined) => (id ? (world.byId.get(id)?.name ?? null) : null);

  // Réponse par clic sur un pays (Placer les pays, ou Drapeau → pays par la carte).
  if (input.kind === 'pin' && exercise !== 'locate-capital' && exercise !== 'locate-city') {
    const result = judgeAreaPin(input.entityId, entity.id, input.lonLat, world.shapes.get(entity.id));
    const clicked = nameOf(input.entityId);
    let message = praise;
    if (!result.correct) {
      if (clicked && result.closeness === 'near') message = `Presque ! Tu as touché : ${clicked} (juste à côté).`;
      else if (clicked) message = `Tu as touché : ${clicked}.`;
      else message = 'Voici la bonne réponse.';
    }
    return {
      correct: result.correct,
      mode: 'pin',
      expected: entity.name,
      answerLabel: exercise === 'capital-to-country' && entity.capital ? `${entity.name} (capitale : ${entity.capital.name})` : entity.name,
      message,
      closeness: result.closeness,
      distanceKm: result.distanceKm,
      chosenEntityId: input.entityId,
    };
  }

  // Placer une capitale ou une ville : distance au point exact (tolérance selon la taille du pays).
  if (input.kind === 'pin') {
    const target = exercise === 'locate-city' && city ? city : entity.capital!;
    const answerLabel = `${target.name} (${entity.name})`;
    if (!input.lonLat) {
      return { correct: false, mode: 'pin', expected: target.name, answerLabel, message: 'Voici la bonne réponse.' };
    }
    const result = judgePointPin(input.lonLat, [target.lon, target.lat], entity.areaKm2);
    const distance = formatKm(result.distanceKm);
    const message = result.correct
      ? result.distanceKm < 1
        ? `${praise} En plein dessus !`
        : `${praise} À ${distance} près.`
      : result.closeness === 'near'
        ? `Presque ! À ${distance}.`
        : `Raté de ${distance}.`;
    return {
      correct: result.correct,
      mode: 'pin',
      expected: target.name,
      answerLabel,
      message,
      closeness: result.closeness,
      distanceKm: result.distanceKm,
    };
  }

  // Choix d'un drapeau.
  if (input.kind === 'choice') {
    const correct = input.entityId === entity.id;
    return {
      correct,
      mode: 'choice',
      expected: entity.name,
      answerLabel: entity.name,
      message: correct
        ? praise
        : input.entityId
          ? `Ce drapeau-là : ${nameOf(input.entityId) ?? '?'}.`
          : 'Voici le bon drapeau.',
      chosenEntityId: input.entityId,
    };
  }

  // Population : une estimation, jugée en pourcentage. Le message dit dans quel sens chercher.
  if (isPopulationExercise(exercise)) {
    const guess = parsePopulation(input.text);
    const judgement = guess === null ? undefined : judgePopulation(guess, entity.population ?? 0);
    const expected = formatPopulation(roundPopulation(entity.population ?? 0));
    let message = 'Voici la bonne réponse.';
    if (judgement?.bullseye) message = 'En plein dans le mille !';
    else if (judgement?.correct) message = 'Bien estimé !';
    else if (judgement) {
      const direction = judgement.guess > judgement.actual ? 'moins' : 'plus';
      message = judgement.near ? `Presque ! C’est un peu ${direction}.` : `C’est ${direction}.`;
    }
    return {
      correct: judgement?.correct ?? false,
      mode: 'number',
      expected,
      answerLabel: expected,
      message,
      typed: input.text,
      ...(judgement && { population: judgement }),
    };
  }

  // Saisie : nom du pays, de la capitale ou de la ville.
  const { expected, accepted, rivals, label, other } = typedTarget(exercise, entity, world, city);
  const match = matchAnswer(input.text, accepted, rivals);
  const answerLength = normalize(expected).replace(/ /g, '').length;
  let message: string;
  if (match.status === 'exact') message = praise;
  else if (match.status === 'close') message = `${praise} On écrit « ${match.matched} ».`;
  else if (match.confusedWith) {
    message = `« ${match.confusedWith} » : c'est ${other}.`;
  } else message = input.text.trim() ? 'Pas tout à fait.' : 'Voici la bonne réponse.';
  return {
    correct: match.status !== 'wrong',
    mode: 'type',
    expected,
    answerLabel: label,
    message,
    typed: input.text,
    answerLength,
  };
}

/** Une ligne du journal de la manche (en mémoire, pour le bilan). */
export interface SessionLogEntry {
  exercise: ExerciseId;
  entityId: string;
  correct: boolean;
  firstAttempt: boolean;
  responseMs: number;
  distanceKm?: number;
  masteryBefore?: MasteryLevel;
  masteryAfter?: MasteryLevel;
  /** Façon de répondre et indice, à la première réponse (pour le score des défis). */
  mode?: AnswerMode;
  usedHint?: boolean;
}

export interface SessionSummary {
  total: number;
  /** Éléments réussis du premier coup. */
  firstTryCorrect: number;
  /** Part des éléments réussis du premier coup (0 à 1). */
  accuracy: number;
  durationMs: number;
  /** Distance moyenne au but (km) pour les capitales placées, sinon null. */
  averageDistanceKm: number | null;
  /** Questions ratées au premier essai, à revoir. */
  missed: QuestionRef[];
  /** Éléments passés à « acquis » ou « maîtrisé » pendant la manche. */
  promoted: Array<QuestionRef & { level: MasteryLevel }>;
  /** Première réponse à chaque question, dans l'ordre (pour le score des défis). */
  firstAnswers: SessionLogEntry[];
}

const MASTERY_RANK: Record<MasteryLevel, number> = { new: 0, learning: 1, acquired: 2, mastered: 3 };

export function summarize(log: SessionLogEntry[], durationMs: number): SessionSummary {
  const first = log.filter((entry) => entry.firstAttempt);
  const firstTryCorrect = first.filter((entry) => entry.correct).length;
  const distances = first
    .filter((entry) => entry.exercise === 'locate-capital' || entry.exercise === 'locate-city')
    .map((entry) => entry.distanceKm)
    .filter((d): d is number => d !== undefined && Number.isFinite(d));
  const promoted = first.flatMap((entry) => {
    if (isPopulationExercise(entry.exercise)) return []; // une estimation n'est pas un acquis
    const { masteryBefore: before, masteryAfter: after } = entry;
    if (!before || !after || MASTERY_RANK[after] <= MASTERY_RANK[before] || MASTERY_RANK[after] < 2) return [];
    return [{ exercise: entry.exercise, entityId: entry.entityId, level: after }];
  });
  return {
    total: first.length,
    firstTryCorrect,
    accuracy: first.length ? firstTryCorrect / first.length : 0,
    durationMs,
    averageDistanceKm: distances.length ? distances.reduce((sum, d) => sum + d, 0) / distances.length : null,
    missed: first.filter((entry) => !entry.correct).map(({ exercise, entityId }) => ({ exercise, entityId })),
    promoted,
    firstAnswers: first,
  };
}

/**
 * La saisie correspond-elle exactement (aux accents et à la casse près) à une réponse acceptée ?
 * Sert à valider dès que le nom est juste, sans attendre Entrée. Une saisie approchée (petite faute)
 * n'est pas validée en cours de frappe : on attend Entrée, pour ne pas couper la fin du mot.
 */
export function isExactTypedAnswer(exercise: ExerciseId, entity: CountryEntity, text: string, world: WorldData, city?: CityEntity): boolean {
  const { accepted, rivals } = typedTarget(exercise, entity, world, city);
  return matchAnswer(text, accepted, rivals).status === 'exact';
}
