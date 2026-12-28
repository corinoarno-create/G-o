// Régions du monde comme éléments à part entière, pour la population par région (mode Expert) :
// le Monde, les 5 continents et leurs sous-régions, avec la population totale de leurs pays.
import { CONTINENT_LABELS, SUBREGION_LABELS } from './labels.ts';
import type { ContinentId, CountryEntity, SubregionId } from './types.ts';

export interface RegionEntity {
  /** « r-world », « r-africa », « r-western-africa ». */
  id: string;
  /** Région qui la contient (null pour le Monde). */
  parent: string | null;
  countryIds: string[];
  /** La région présentée comme un pays, pour l'écran de jeu (nom, population). */
  entity: CountryEntity;
}

const CONTINENTS: ContinentId[] = ['europe', 'americas', 'africa', 'asia', 'oceania'];

export function buildRegions(countries: CountryEntity[]): RegionEntity[] {
  const region = (id: string, name: string, parent: string | null, members: CountryEntity[], continent: ContinentId, subregion: SubregionId): RegionEntity => ({
    id,
    parent,
    countryIds: members.map((c) => c.id),
    entity: {
      id,
      iso3: null,
      name,
      aliases: [],
      capital: null,
      otherCapitals: [],
      continent,
      subregion,
      status: 'other',
      sovereign: null,
      population: members.reduce((sum, c) => sum + (c.population ?? 0), 0),
      populationYear: null,
      populationSource: null,
      areaKm2: members.reduce((sum, c) => sum + c.areaKm2, 0),
      anchor: members[0]!.anchor,
      flag: null,
      flagSameAs: null,
    },
  });
  return [
    // Le Monde n'est d'aucun continent : on le range avec l'Antarctique, qu'on ne joue pas.
    region('r-world', 'Monde', null, countries, 'antarctica', 'antarctica'),
    ...CONTINENTS.flatMap((continent) => {
      const members = countries.filter((c) => c.continent === continent);
      if (members.length === 0) return [];
      const subregions = [...new Set(members.map((c) => c.subregion))];
      return [
        region(`r-${continent}`, CONTINENT_LABELS[continent], 'r-world', members, continent, members[0]!.subregion),
        ...subregions.map((id) =>
          region(`r-${id}`, SUBREGION_LABELS[id], `r-${continent}`, members.filter((c) => c.subregion === id), continent, id),
        ),
      ];
    }),
  ];
}
