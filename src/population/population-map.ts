// Carte des populations (idée d'Arno, 28/12/2026) : chaque pays est coloré du plus clair au plus foncé
// selon sa population. Les tranches sont les mêmes partout (Monde, continents, sous-régions) :
// une couleur veut toujours dire la même chose. Sert à « Explorer la carte » et à « Découvrir ».
import type { WorldData } from '../data/world.ts';
import { formatPopulation, roundPopulation } from '../game/population.ts';
import type { MapFill, MapValue } from '../map/world-map.ts';

const MILLION = 1_000_000;

export interface PopulationBand {
  /** Début de la tranche, en millions d'habitants. */
  from: number;
  color: string;
  /** Couleur foncée : le chiffre s'écrit en blanc. */
  dark: boolean;
}

/** Des tranches, et non un dégradé continu : sinon l'Inde et la Chine rendraient tout le reste pâle. */
export const POPULATION_BANDS: PopulationBand[] = [
  { from: 0, color: '#fff6df', dark: false },
  { from: 1, color: '#fbe3b4', dark: false },
  { from: 2, color: '#f6cb8a', dark: false },
  { from: 5, color: '#eeac66', dark: false },
  { from: 10, color: '#e08a4b', dark: false },
  { from: 20, color: '#c8663a', dark: true },
  { from: 50, color: '#a5452d', dark: true },
  { from: 100, color: '#7a2c22', dark: true },
  { from: 200, color: '#4d1a18', dark: true },
];

/** Sans chiffre connu (quelques îles inhabitées) : papier neutre. */
const UNKNOWN_COLOR = '#ddd3bf';

/** En dessous, un nombre de millions ne dit plus rien. */
const SMALL = 100_000;

export function bandOf(population: number): PopulationBand {
  return POPULATION_BANDS.findLast((band) => population >= band.from * MILLION) ?? POPULATION_BANDS[0]!;
}

/** Chiffre écrit sur la carte, en millions : « 69 », « 5,6 », « 1 460 », « < 0,1 ». */
export function mapNumber(population: number): string {
  if (population < SMALL) return '< 0,1';
  return (roundPopulation(population) / MILLION).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
}

/** « 9,1 millions d'habitants », « 34 000 habitants » */
export function populationText(population: number): string {
  if (population >= SMALL) return `${formatPopulation(roundPopulation(population))} d’habitants`;
  const rounded = population >= 1000 ? Math.round(population / 1000) * 1000 : population;
  return `${rounded.toLocaleString('fr-FR')} habitant${rounded >= 2 ? 's' : ''}`;
}

/** Couleur de chaque pays de la zone. */
export function populationFills(world: WorldData, ids: string[]): Map<string, MapFill> {
  return new Map(
    ids.map((id) => {
      const population = world.byId.get(id)?.population ?? null;
      return [id, { color: population === null ? UNKNOWN_COLOR : bandOf(population).color, opacity: 1 }];
    }),
  );
}

/** Chiffres à écrire sur la carte. `current` : pays touché en dernier, prioritaire ; `always` : même les petits pays. */
export function populationValues(world: WorldData, ids: string[], current: string | null, always = false): MapValue[] {
  return ids.flatMap((id) => {
    const population = world.byId.get(id)?.population ?? null;
    if (population === null) return [];
    return [{ entityId: id, text: mapNumber(population), light: bandOf(population).dark, show: id === current ? 'first' : always ? 'always' : 'fit' }];
  });
}
