import { describe, expect, it } from 'vitest';
import { bandOf, mapNumber, POPULATION_BANDS, populationText } from './population-map.ts';

const plain = (text: string) => text.replace(/\s/g, ' ');

describe('carte des populations', () => {
  it('range chaque population dans sa tranche', () => {
    expect(bandOf(0).from).toBe(0);
    expect(bandOf(999_999).from).toBe(0);
    expect(bandOf(1_000_000).from).toBe(1);
    expect(bandOf(68_700_000).from).toBe(50);
    expect(bandOf(1_463_900_000).from).toBe(200);
  });

  it('va du plus clair au plus foncé', () => {
    const light = POPULATION_BANDS.map(({ color }) => [1, 3, 5].reduce((sum, i) => sum + parseInt(color.slice(i, i + 2), 16), 0));
    expect(light).toEqual([...light].sort((a, b) => b - a));
  });

  it('écrit des chiffres arrondis', () => {
    expect(mapNumber(68_720_000)).toBe('69');
    expect(mapNumber(5_610_000)).toBe('5,6');
    expect(plain(mapNumber(1_463_900_000))).toBe('1 460');
    expect(mapNumber(34_000)).toBe('< 0,1');
    expect(plain(populationText(9_090_000))).toBe('9,1 millions d’habitants');
    expect(plain(populationText(33_977))).toBe('34 000 habitants');
    expect(plain(populationText(501))).toBe('501 habitants');
  });
});
