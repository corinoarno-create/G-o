import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { State } from 'ts-fsrs';
import { describe, expect, it } from 'vitest';
import { buildWorldData, countries } from '../data/world.ts';
import type { Skill } from '../engine/srs.ts';
import { buildZones } from '../map/zones.ts';
import { makeReview, testSrs } from '../storage/fixtures.test-utils.ts';
import type { CardRecord, ReviewRecord } from '../storage/schema.ts';
import { capitalPrecision, comparePeriods, neglected, regionsOf, responseTimes, weakItems } from './stats.ts';

const topology = JSON.parse(readFileSync(join(import.meta.dirname, '../../data/world/world.topo.json'), 'utf8'));
const world = buildWorldData(topology, countries);
const zones = buildZones(world);
const now = new Date(2026, 10, 19, 15, 0); // jeudi 19 novembre 2026, 15 h (heure locale)
/** Il y a n jours, à midi. */
const ago = (n: number) => new Date(2026, 10, 19 - n, 12);

const review = (key: string, at: Date, correct = true, patch: Partial<ReviewRecord> = {}): ReviewRecord => ({
  ...makeReview(key, at, correct),
  ...patch,
});

describe('comparePeriods', () => {
  it('compare les 7 derniers jours aux 7 d’avant, en pourcentage du premier coup', async () => {
    const reviews = [
      review('fr:flag', ago(0)),
      review('de:flag', ago(0), false),
      review('de:flag', ago(0), true, { firstAttempt: false, grade: null }), // nouvel essai : ne compte pas
      review('it:flag', ago(6)),
      review('es:flag', ago(7), false),
      review('pt:flag', ago(20)), // hors période
    ];
    const { current, previous } = comparePeriods(reviews, await testSrs(), now);
    expect(current).toMatchObject({ daysPlayed: 2, questions: 3 });
    expect(current.accuracy).toBeCloseTo(2 / 3);
    expect(previous).toMatchObject({ daysPlayed: 1, questions: 1, accuracy: 0 });
  });

  it('compte un élément comme acquis dans la période où il l’est devenu', async () => {
    const srs = await testSrs();
    const fresh = comparePeriods([review('fr:flag', ago(3), true, { grade: 'again' }), review('fr:flag', ago(1), false)], srs, now);
    expect(fresh.current.acquired).toBe(0);
    const became = comparePeriods([review('fr:flag', ago(5), true, { grade: 'easy' }), review('fr:flag', ago(1), true, { grade: 'easy' })], srs, now);
    expect(became.current.acquired).toBe(1);
    const earlier = comparePeriods([review('fr:flag', ago(12), true, { grade: 'easy' }), review('fr:flag', ago(8), true, { grade: 'easy' })], srs, now);
    expect(earlier.current.acquired).toBe(0);
    expect(earlier.previous.acquired).toBe(1);
  });

  it('laisse le pourcentage vide sans question', async () => {
    expect(comparePeriods([], await testSrs(), now).current).toEqual({ daysPlayed: 0, questions: 0, accuracy: null, acquired: 0 });
  });
});

describe('neglected', () => {
  /** Tous les exercices du carnet joués dans toutes les régions il y a n jours, sauf ceux qu'on écarte. */
  const playedAll = (days: number, skip: (skill: Skill, zoneId: string) => boolean = () => false) =>
    regionsOf(zones).flatMap((zone) =>
      (['locate-country', 'name-country', 'capital-country', 'name-capital', 'flag'] as Skill[])
        .filter((skill) => !skip(skill, zone.id))
        .flatMap((skill) => {
          const id = zone.entityIds.find((e) => world.byId.get(e)?.capital)!;
          return skill === 'flag'
            ? [review(`${id}:flag`, ago(days)), review(`${id}:flag`, ago(days), true, { mode: 'choice' })]
            : [review(`${id}:${skill}`, ago(days))];
        }),
    );

  it('propose d’abord ce que je n’ai jamais joué', () => {
    const [first] = neglected(world, zones, playedAll(40, (skill, zone) => skill === 'name-capital' && zone === 'africa'), now);
    expect(first).toMatchObject({ exercise: 'name-capital', lastAt: null, recent: 0 });
    expect(first!.zone.id).toBe('africa');
  });

  it('puis ce que j’ai joué il y a le plus longtemps', () => {
    const old = review('jp:name-country', ago(90));
    const reviews = [...playedAll(40, (skill, zone) => skill === 'name-country' && zone === 'asia'), old];
    expect(neglected(world, zones, reviews, now)[0]).toMatchObject({ exercise: 'name-country', lastAt: old.at });
  });

  it('varie les exercices et les régions, sans Expert si je n’y ai jamais joué', () => {
    const items = neglected(world, zones, [], now);
    expect(items).toHaveLength(5);
    expect(new Set(items.map((i) => i.exercise)).size).toBe(5);
    expect(new Set(items.map((i) => i.zone.id)).size).toBe(5);
    const all = neglected(world, zones, [], now, 100).map((i) => i.exercise);
    expect(all).toHaveLength(6 * 5); // 6 exercices Initié × 5 régions
    expect(all).not.toContain('locate-capital');
    expect(all).not.toContain('locate-city');
  });

  it('ne propose en Expert que les exercices et régions déjà travaillés', () => {
    const frenchCities = world.citiesByCountry.get('fr')!.slice(0, 10);
    const expert = (reviews: ReviewRecord[]) =>
      neglected(world, zones, reviews, now, 100)
        .filter((i) => i.exercise === 'locate-city' || i.exercise === 'name-city' || i.exercise === 'locate-capital')
        .map((i) => [i.exercise, i.zone.id, i.total]);
    const played = frenchCities.map((city) => review(`${city.id}:locate-city`, ago(20)));
    expect(played).toHaveLength(10);
    // Ni les autres régions, ni « Nommer les villes », ni les capitales ; et seulement les 10 villes déjà vues.
    expect(expert(played)).toEqual([['locate-city', 'europe', 10]]);
    // Trop peu d'éléments vus pour une manche de 10.
    expect(expert(played.slice(0, 4))).toEqual([]);
  });
});

describe('weakItems', () => {
  const card = (entityId: string, skill: Skill, stability: number, lapses: number): [string, CardRecord] => {
    const key = `${entityId}:${skill}`;
    const memory = { state: State.Review, reps: 2, lapses, difficulty: 5, stability, dueAt: new Date(2026, 11, 1), lastReviewAt: new Date(2026, 10, 1) };
    return [key, { key, entityId, skill, card: memory as CardRecord['card'] }];
  };

  it('liste les plus fragiles d’abord, sans les éléments maîtrisés', () => {
    const weak = weakItems(world, new Map([card('fr', 'flag', 2, 3), card('de', 'name-capital', 5, 1), card('it', 'flag', 60, 4)]), now);
    expect(weak.map((entry) => entry.entityId)).toEqual(['fr', 'de']);
    expect(weak[0]).toMatchObject({ skill: 'flag', exercise: 'flag-to-country', lapses: 3 });
  });
});

describe('capitalPrecision', () => {
  it('classe les capitales de la mieux à la moins bien placée, avec la moyenne par région', () => {
    const at = (key: string, days: number, distanceKm: number) => review(key, ago(days), true, { distanceKm });
    const result = capitalPrecision(world, zones, [
      at('pe:locate-capital', 9, 900), // ancien : seuls les 3 derniers comptent
      at('pe:locate-capital', 3, 30),
      at('pe:locate-capital', 2, 40),
      at('pe:locate-capital', 1, 50),
      at('cl:locate-capital', 1, 10),
      at('fr:locate-capital', 1, 100),
      review('de:locate-capital', ago(1), false), // « Je ne sais pas » : pas de distance
    ]);
    expect(result.map((r) => r.zone.id).sort()).toEqual(['americas', 'europe', 'world']);
    expect(result[0]!.zone.id).toBe('world');
    expect(result[0]!.averageKm).toBe(50);
    const americas = result.find((r) => r.zone.id === 'americas')!;
    expect(americas.capitals).toEqual([
      { entityId: 'cl', km: 10 },
      { entityId: 'pe', km: 40 },
    ]);
    expect(americas.averageKm).toBe(25);
  });
});

describe('responseTimes', () => {
  it('donne le temps par exercice et par région, comparé aux 30 jours d’avant', () => {
    const timed = (key: string, days: number, responseMs: number, patch: Partial<ReviewRecord> = {}) =>
      review(key, ago(days), true, { responseMs, ...patch });
    const times = responseTimes(
      world,
      zones,
      [
        timed('fr:flag', 1, 2000, { mode: 'choice' }),
        timed('jp:flag', 1, 4000, { mode: 'choice' }),
        timed('fr:flag', 1, 9000, { mode: 'choice', usedHint: true }), // avec indice : ignoré
        timed('fr:flag', 40, 5000, { mode: 'choice' }),
        timed('fr:flag', 1, 6000), // l'autre sens, à part
      ],
      now,
    );
    expect(times.map((t) => t.exercise).sort()).toEqual(['country-to-flag', 'flag-to-country']);
    const choice = times.find((t) => t.exercise === 'country-to-flag')!;
    expect(choice).toMatchObject({ ms: 3000, previousMs: 5000 });
    expect(choice.regions.map((r) => [r.zone.id, r.ms])).toEqual([
      ['europe', 2000],
      ['asia', 4000],
    ]);
  });
});
