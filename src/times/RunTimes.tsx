// Mes temps pour une manche : top 5, et les derniers temps à déplier.
import { formatDuration } from '../lib/duration.ts';
import { bestRuns, recentRuns, type RunTime } from './run-times.ts';
import './times.css';

interface Props {
  runs: RunTime[];
  /** Temps à mettre en valeur (celui de la manche qui vient de finir). */
  currentAt?: number;
}

const formatDate = (at: number) => new Date(at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

export function RunTimes({ runs, currentAt }: Props) {
  const row = (run: RunTime) => (
    <li key={run.at} class={run.at === currentAt ? 'is-current' : ''}>
      <strong>{formatDuration(run.ms)}</strong>
      <span title="Réponses justes du premier coup">
        {run.correct} / {run.total}
      </span>
      <span class="times__date">
        {formatDate(run.at)} · {run.device === 'mobile' ? 'téléphone' : 'PC'}
      </span>
    </li>
  );
  return (
    <div class="times">
      <ol class="times__list">{bestRuns(runs).map(row)}</ol>
      {runs.length > 1 && (
        <details class="times__history">
          <summary>Mes derniers temps</summary>
          <ul class="times__list times__list--recent">{recentRuns(runs).map(row)}</ul>
        </details>
      )}
    </div>
  );
}
