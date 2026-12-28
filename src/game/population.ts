// Population (mode Expert, 28/12/2026) : on estime en millions, avec une marge en pourcentage.
// Il ne s'agit pas d'apprendre des chiffres par cœur : ces exercices ne sont jamais programmés en révision.
// On compare toujours au chiffre arrondi, celui qui est affiché, pour que l'écart annoncé tombe juste.
import type { CountryEntity } from '../data/types.ts';
import type { WorldData } from '../data/world.ts';
import { distanceKm } from '../engine/geo.ts';
import type { ExerciseId } from './exercises.ts';

export const POPULATION_SETTINGS = {
  /** Pays demandés : à partir d'un million d'habitants. */
  minPopulation: 1_000_000,
  /** Jusqu'à cet écart : « En plein dans le mille ». */
  bullseye: 0.03,
  /** Jusqu'à cet écart : juste. */
  tolerance: 0.1,
  /** Jusqu'à cet écart : « presque ». */
  near: 0.25,
  /** Pays comparable : population à moins de cet écart. */
  similar: 0.08,
};

const MILLION = 1_000_000;

export const isPopulationExercise = (exercise: ExerciseId) => exercise === 'population' || exercise === 'region-population';

/** Arrondi facile à retenir : 5,6 millions ; 35 millions ; 1,46 milliard. */
export function roundPopulation(value: number): number {
  const step = value >= 1000 * MILLION ? 10 * MILLION : value >= 10 * MILLION ? MILLION : 100_000;
  return Math.max(step, Math.round(value / step) * step);
}

const number = (value: number, digits: number) => value.toLocaleString('fr-FR', { maximumFractionDigits: digits });

/** « 35 millions », « 1,46 milliard », « 0,5 million ». */
export function formatPopulation(value: number): string {
  if (value >= 1000 * MILLION) {
    const billions = value / (1000 * MILLION);
    return `${number(billions, 2)} milliard${billions >= 2 ? 's' : ''}`;
  }
  const millions = value / MILLION;
  return `${number(millions, millions >= 10 ? 1 : 2)} million${millions >= 2 ? 's' : ''}`;
}

/** Lit une réponse en millions (« 34 », « 5,6 », « 1 400 »), ou en milliards si on l'écrit (« 1,4 milliard »). Null si illisible. */
export function parsePopulation(text: string): number | null {
  const match = /^([\d\s]+(?:[.,]\d+)?)\s*(millions?|m|milliards?|md)?$/i.exec(text.trim());
  if (!match) return null;
  const value = Number(match[1]!.replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(value) || value <= 0) return null;
  return value * (/^(milliard|md)/i.test(match[2] ?? '') ? 1000 * MILLION : MILLION);
}

export interface PopulationJudgement {
  correct: boolean;
  bullseye: boolean;
  near: boolean;
  /** Vrai chiffre, arrondi. */
  actual: number;
  guess: number;
  /** Écart avec le vrai chiffre arrondi. */
  gap: number;
  /** Écart en part du vrai chiffre (0,08 = 8 %). */
  share: number;
}

export function judgePopulation(guess: number, population: number): PopulationJudgement {
  const actual = roundPopulation(population);
  const gap = Math.abs(guess - actual);
  const share = gap / actual;
  // Petite marge de calcul : « 10 % pile » compte.
  const within = (limit: number) => share <= limit + 1e-9;
  const { bullseye, tolerance, near } = POPULATION_SETTINGS;
  return { correct: within(tolerance), bullseye: within(bullseye), near: within(near), actual, guess, gap, share };
}

/** « Ton écart : 3 millions (9 %) » */
export function gapText({ gap, share, guess }: PopulationJudgement): string {
  if (gap < 1) return 'Exactement le bon chiffre !';
  const percent = share < 0.01 ? 'moins de 1 %' : `${number(share * 100, 0)} %`;
  return `Tu as dit ${formatPopulation(guess)} : écart de ${formatPopulation(gap)} (${percent}).`;
}

const asked = (entity: CountryEntity) => (entity.population ?? 0) >= POPULATION_SETTINGS.minPopulation;

/** Pays de population voisine, comme repère : du même continent si possible. */
export function similarCountry(world: WorldData, entity: CountryEntity): CountryEntity | null {
  const population = entity.population ?? 0;
  const ratio = (other: CountryEntity) => Math.abs(other.population! - population) / population;
  const close = world.countries
    .filter((other) => other.id !== entity.id && asked(other) && other.status === 'un-member' && ratio(other) <= POPULATION_SETTINGS.similar)
    .sort((a, b) => Number(b.continent === entity.continent) - Number(a.continent === entity.continent) || ratio(a) - ratio(b));
  return close[0] ?? null;
}

const STEPS = [0, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000].map((millions) => millions * MILLION);

/** Fourchette large qui contient la population (« entre 20 et 50 millions »). */
export function populationRange(population: number): [number, number] {
  const actual = roundPopulation(population);
  const index = Math.max(1, STEPS.findIndex((step) => step > actual));
  return [STEPS[index - 1]!, STEPS[index]!];
}

/** Indices : 1. la population d'un voisin (ou d'une région proche) ; 2. une fourchette. */
export function populationHint(world: WorldData | undefined, entity: CountryEntity, level: 1 | 2): string {
  const reference = level === 1 && world ? comparison(world, entity) : null;
  if (reference) return `Pour comparer : ${reference.name}, ${formatPopulation(roundPopulation(reference.population!))}.`;
  const [low, high] = populationRange(entity.population ?? 0);
  return low === 0 ? `Moins de ${formatPopulation(high)}.` : `Entre ${formatPopulation(low)} et ${formatPopulation(high)}.`;
}

function comparison(world: WorldData, entity: CountryEntity): CountryEntity | null {
  const region = world.regionById.get(entity.id);
  if (region) return world.regionById.get(region.parent ?? 'r-asia')?.entity ?? null;
  return (
    world.countries
      .filter((other) => other.id !== entity.id && asked(other))
      .sort((a, b) => distanceKm(entity.anchor, a.anchor) - distanceKm(entity.anchor, b.anchor))[0] ?? null
  );
}
