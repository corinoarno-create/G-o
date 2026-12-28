import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildWorldData, countries } from '../data/world.ts';
import type { CardRecord } from '../storage/schema.ts';
import { makeCard } from '../storage/fixtures.test-utils.ts';
import { itemIds } from './items.ts';
import { dueQuestions } from './plans.ts';
import { formatPopulation, gapText, judgePopulation, parsePopulation, populationHint, populationRange, roundPopulation, similarCountry } from './population.ts';
import { evaluateAnswer } from './session.ts';

const topology = JSON.parse(readFileSync(join(import.meta.dirname, '../../data/world/world.topo.json'), 'utf8'));
const world = buildWorldData(topology, countries);
const entity = (id: string) => world.byId.get(id)!;
const M = 1_000_000;
/** Les espaces du français (insécables) deviennent des espaces simples. */
const plain = (text: string) => text.replace(/\s/g, ' ');

describe('chiffres arrondis', () => {
  it('arrondit et écrit simplement', () => {
    expect(formatPopulation(roundPopulation(34_576_665))).toBe('35 millions');
    expect(formatPopulation(roundPopulation(5_572_300))).toBe('5,6 millions');
    expect(formatPopulation(roundPopulation(1_463_865_000))).toBe('1,46 milliard');
    expect(formatPopulation(roundPopulation(528_681))).toBe('0,5 million');
  });

  it('lit une réponse en millions, ou en milliards si c’est écrit', () => {
    expect(parsePopulation('34')).toBe(34 * M);
    expect(parsePopulation(' 5,6 ')).toBeCloseTo(5.6 * M);
    expect(parsePopulation('5.6')).toBeCloseTo(5.6 * M);
    expect(parsePopulation('1 400')).toBe(1400 * M);
    expect(parsePopulation('1,4 milliard')).toBeCloseTo(1400 * M);
    for (const text of ['', 'beaucoup', '0', '-3', '3,4,5']) expect(parsePopulation(text)).toBeNull();
  });
});

describe('judgePopulation', () => {
  it('accepte 10 % d’écart, pas plus', () => {
    expect(judgePopulation(90 * M, 100 * M)).toMatchObject({ correct: true, bullseye: false });
    expect(judgePopulation(110 * M, 100 * M).correct).toBe(true);
    expect(judgePopulation(98 * M, 100 * M).bullseye).toBe(true);
    expect(judgePopulation(88 * M, 100 * M)).toMatchObject({ correct: false, near: true });
    expect(judgePopulation(60 * M, 100 * M)).toMatchObject({ correct: false, near: false });
    // L'exemple d'Arno : 75 millions d'écart sur les États-Unis, c'est faux.
    expect(judgePopulation(265 * M, entity('us').population!).correct).toBe(false);
  });

  it('annonce l’écart avec le chiffre affiché', () => {
    expect(plain(gapText(judgePopulation(32 * M, 34_576_665)))).toBe('Tu as dit 32 millions : écart de 3 millions (9 %).');
    expect(gapText(judgePopulation(35 * M, 34_576_665))).toBe('Exactement le bon chiffre !');
  });
});

describe('questions de population', () => {
  it('demande les pays d’au moins un million d’habitants', () => {
    const all = itemIds(world, 'population', world.countries.map((c) => c.id));
    expect(all).toHaveLength(162);
    expect(all).not.toContain('va');
  });

  it('demande les régions entières de la zone', () => {
    const africa = world.countries.filter((c) => c.continent === 'africa');
    expect(itemIds(world, 'region-population', africa.map((c) => c.id)).sort()).toEqual(
      ['r-africa', 'r-eastern-africa', 'r-middle-africa', 'r-northern-africa', 'r-southern-africa', 'r-western-africa'].sort(),
    );
    const everything = itemIds(world, 'region-population', world.countries.map((c) => c.id));
    expect(everything).toContain('r-world');
    expect(everything).toContain('r-oceania');
    expect(world.regionById.get('r-world')!.entity.population).toBeGreaterThan(8000 * M);
  });

  it('dit s’il faut viser plus haut ou plus bas, sans donner le chiffre', () => {
    const wrong = evaluateAnswer('population', entity('pe'), { kind: 'type', text: '50' }, world);
    expect(wrong.correct).toBe(false);
    expect(wrong.message).toBe('C’est moins.');
    expect(evaluateAnswer('population', entity('pe'), { kind: 'type', text: '29' }, world).message).toBe('Presque ! C’est un peu plus.');
    const right = evaluateAnswer('population', entity('pe'), { kind: 'type', text: '33' }, world);
    expect(right).toMatchObject({ correct: true, expected: '35 millions', mode: 'number' });
    expect(right.population).toBeDefined();
  });

  it('donne des indices et un repère', () => {
    expect(populationRange(34_576_665)).toEqual([20 * M, 50 * M]);
    expect(populationHint(world, entity('pe'), 1)).toMatch(/^Pour comparer : /);
    expect(populationHint(world, world.regionById.get('r-western-africa')!.entity, 1)).toMatch(/^Pour comparer : Afrique, 1,5\d milliard/);
    expect(populationHint(world, entity('pe'), 2)).toBe('Entre 20 millions et 50 millions.');
    const similar = similarCountry(world, entity('fr'))!;
    expect(Math.abs(similar.population! / entity('fr').population! - 1)).toBeLessThan(0.08);
    expect(similarCountry(world, entity('us'))).toBeNull();
  });

  it('n’entre jamais dans les révisions', async () => {
    const long = new Date('2026-01-01T00:00:00Z');
    const cards = new Map<string, CardRecord>();
    for (const card of [await makeCard('fr', 'population', long), await makeCard('fr', 'locate-capital', long)]) cards.set(card.key, card);
    expect(dueQuestions(world, cards, new Date('2026-12-28T00:00:00Z'), () => 0, 'expert')).toEqual([{ entityId: 'fr', exercise: 'locate-capital' }]);
  });
});
