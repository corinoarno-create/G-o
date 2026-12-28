import { describe, expect, it } from 'vitest';
import { newerRecord } from '../storage/merge.ts';
import { bestRuns, isTimedExercise, mergeRuns, parseRunTimesKey, rankOf, recentRuns, runSize, runTimesKey, type RunTime } from './run-times.ts';

const run = (at: number, ms: number): RunTime => ({ at, ms, correct: 9, total: 10, device: 'desktop' });

describe('runSize', () => {
  it('range la manche par nombre de questions, ou « tout »', () => {
    expect(runSize(10, 54)).toBe(10);
    expect(runSize(54, 54)).toBe('all');
    expect(runSize(10, 10)).toBe('all');
    expect(runSize(13, 54)).toBeNull();
    expect(runSize(0, 0)).toBeNull();
  });
});

describe('isTimedExercise', () => {
  it('ne concerne que le mode Initié', () => {
    expect(isTimedExercise('flag-to-country')).toBe(true);
    expect(isTimedExercise('locate-capital')).toBe(false);
    expect(isTimedExercise('name-city')).toBe(false);
  });
});

describe('parseRunTimesKey', () => {
  it('relit une clé, et ignore les autres réglages', () => {
    expect(parseRunTimesKey(runTimesKey('name-capital', 'africa', 20))).toEqual({ exercise: 'name-capital', zoneId: 'africa', size: 20 });
    expect(parseRunTimesKey(runTimesKey('flag-to-country', 'world', 'all'))?.size).toBe('all');
    expect(parseRunTimesKey('zoneChoices')).toBeNull();
  });
});

describe('historique', () => {
  it('garde les 5 meilleurs temps, même anciens, et les 10 derniers', () => {
    let runs: RunTime[] = [];
    // Les 5 premiers sont les plus rapides, puis 20 manches plus lentes.
    for (let i = 1; i <= 25; i += 1) runs = mergeRuns(runs, [run(i, i <= 5 ? 1000 + i : 5000 + i)]);
    expect(runs).toHaveLength(15);
    expect(bestRuns(runs).map((r) => r.at)).toEqual([1, 2, 3, 4, 5]);
    expect(recentRuns(runs)[0]!.at).toBe(25);
  });

  it('donne la place d’un temps ; à égalité, le plus ancien reste devant', () => {
    const runs = [run(1, 3000), run(2, 2000), run(3, 3000)];
    expect(rankOf(runs, 2)).toBe(1);
    expect(rankOf(runs, 3)).toBe(3);
  });
});

describe('fusion entre appareils', () => {
  const key = runTimesKey('flag-to-country', 'africa', 10);
  const pc = { key, value: [run(1, 3000), run(3, 2500)], updatedAt: 3 };
  const phone = { key, value: [run(2, 2000)], updatedAt: 2 };

  it('réunit les deux historiques, dans n’importe quel ordre', () => {
    const merged = newerRecord(pc, phone);
    expect(merged.value.map((r) => r.at)).toEqual([1, 2, 3]);
    expect(newerRecord(phone, pc)).toEqual(merged);
  });

  it('ne réécrit rien si tout est déjà connu', () => {
    const merged = newerRecord(pc, phone);
    expect(newerRecord(merged, phone)).toBe(merged);
  });
});
