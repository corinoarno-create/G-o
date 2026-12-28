// Page « Ma progression » : de quoi me challenger (refonte du 28/12/2026). Quatre blocs qui mènent chacun à une
// action (mes 7 derniers jours, à relancer, mes records, à renforcer), puis des chiffres précis à déplier.
// Tout est calculé sur l'appareil, à partir de mes données locales.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { categoriesOf, COUNTS } from '../builder/options.ts';
import type { WorldData } from '../data/world.ts';
import { SKILL_LABELS } from '../engine/srs.ts';
import { EXERCISES } from '../game/exercises.ts';
import { answerLabel } from '../game/items.ts';
import type { GameRequest } from '../game/plans.ts';
import { getSrs, loadCards } from '../game/start.ts';
import { formatDuration } from '../lib/duration.ts';
import type { Zone } from '../map/zones.ts';
import { getAllReviews } from '../storage/db.ts';
import { progressDb } from '../storage/progress-db.ts';
import { loadRecords, type RunRecord } from '../times/store.ts';
import { ArrowIcon, BookIcon } from '../ui/icons.tsx';
import { ResetProgress } from './ResetProgress.tsx';
import {
  capitalPrecision,
  comparePeriods,
  isExpert,
  neglected,
  responseTimes,
  weakItems,
  type CapitalPrecision,
  type NeglectedItem,
  type PeriodStats,
  type ResponseTime,
  type WeakItem,
} from './stats.ts';
import './progress.css';

interface Props {
  world: WorldData;
  zones: Zone[];
  onPlay: (request: GameRequest) => void;
  onHome: () => void;
}

interface Stats {
  now: Date;
  periods: { current: PeriodStats; previous: PeriodStats };
  neglected: NeglectedItem[];
  records: RunRecord[];
  weak: WeakItem[];
  precision: CapitalPrecision[];
  times: ResponseTime[];
}

/** Records affichés par catégorie avant « Voir les autres ». */
const RECORDS_SHOWN = 4;
/** Capitales à retravailler d'un coup. */
const WORST_CAPITALS = 10;

const DAY_MS = 24 * 60 * 60 * 1000;
const seconds = (ms: number) => `${(ms / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
const km = (value: number) => `${Math.round(value).toLocaleString('fr-FR')} km`;
const plural = (count: number, word: string) => `${count.toLocaleString('fr-FR')} ${word}${count > 1 ? 's' : ''}`;

/** Pourquoi cette manche est proposée. */
function neglectedReason({ lastAt, recent }: NeglectedItem, now: Date): string {
  if (!lastAt) return 'Jamais joué';
  if (recent > 0) return `${plural(recent, 'question')} en 30 jours`;
  return `Pas joué depuis ${Math.round((now.getTime() - lastAt.getTime()) / DAY_MS)} jours`;
}

export function ProgressScreen({ world, zones, onPlay, onHome }: Props) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [version, setVersion] = useState(0);
  /** Nombre de questions des manches « À relancer ». */
  const [count, setCount] = useState<number | 'all'>(10);

  useEffect(() => {
    void (async () => {
      const db = await progressDb();
      const [cards, reviews, records, srs] = await Promise.all([loadCards(), getAllReviews(db), loadRecords(), getSrs()]);
      const now = new Date();
      setStats({
        now,
        periods: comparePeriods(reviews, srs, now),
        neglected: neglected(world, zones, reviews, now),
        records: records.filter((record) => zones.some((zone) => zone.id === record.zoneId)),
        weak: weakItems(world, cards, now),
        precision: capitalPrecision(world, zones, reviews),
        times: responseTimes(world, zones, reviews, now),
      });
    })();
  }, [world, version]);

  const playWeak = () => {
    if (!stats?.weak.length) return;
    onPlay({
      kind: 'questions',
      title: 'Mes points faibles',
      zone: zones[0]!,
      questions: stats.weak.map(({ entityId, exercise }) => ({ entityId, exercise })),
    });
  };
  const playRecord = ({ exercise, zoneId, size }: RunRecord) =>
    onPlay({ kind: 'builder', exercise, zone: zones.find((zone) => zone.id === zoneId)!, count: size, content: 'mix' });
  const playWorstCapitals = ({ zone, capitals }: CapitalPrecision) =>
    onPlay({
      kind: 'questions',
      title: `Capitales à mieux placer · ${zone.label}`,
      zone,
      questions: capitals.slice(-WORST_CAPITALS).map(({ entityId }) => ({ entityId, exercise: 'locate-capital' as const })),
    });

  return (
    <div class="progress">
      <header class="progress__bar">
        <button type="button" class="btn home__pill" onClick={onHome}>
          <BookIcon size={18} /> Carnet
        </button>
        <h1>Ma progression</h1>
      </header>

      {!stats ? (
        <p class="progress__loading hand">On feuillette le carnet…</p>
      ) : (
        <main class="progress__main">
          <Week {...stats.periods} />

          <section class="paper-card progress__card">
            <h2>À relancer</h2>
            <p class="progress__help">Ce que tu joues le moins : c’est là que tu as le plus à gagner.</p>
            <div class="progress__counts" role="radiogroup" aria-label="Nombre de questions">
              <span>Questions :</span>
              {COUNTS.map((option) => (
                <button
                  type="button"
                  key={String(option)}
                  role="radio"
                  aria-checked={count === option}
                  class={`reset__tab ${count === option ? 'is-active' : ''}`}
                  onClick={() => setCount(option)}
                >
                  {option === 'all' ? 'Tout' : option}
                </button>
              ))}
            </div>
            <ul class="progress__rows">
              {stats.neglected.map((item) => (
                <Row
                  key={`${item.exercise}|${item.zone.id}`}
                  title={`${EXERCISES[item.exercise].label} · ${item.zone.label}`}
                  detail={neglectedReason(item, stats.now)}
                  action="Jouer"
                  // En Expert, seulement des éléments déjà vus (« points faibles » : les plus fragiles d'abord).
                  onAction={() =>
                    onPlay({ kind: 'builder', exercise: item.exercise, zone: item.zone, count, content: isExpert(item.exercise) ? 'weak' : 'mix' })
                  }
                />
              ))}
            </ul>
          </section>

          <section class="paper-card progress__card">
            <h2>À renforcer</h2>
            <p class="progress__help">Tes 10 éléments les plus fragiles : souvent oubliés, ou pas revus depuis longtemps.</p>
            {stats.weak.length === 0 ? (
              <Empty text="Pas encore de points faibles : joue quelques manches." />
            ) : (
              <>
                <ol class="progress__weak">
                  {stats.weak.map((item) => (
                    <li key={`${item.entityId}:${item.skill}`}>
                      <span class="progress__weak-name">{answerLabel(world, item.exercise, item.entityId)}</span>
                      <span class="progress__weak-skill">{SKILL_LABELS[item.skill]}</span>
                    </li>
                  ))}
                </ol>
                <button type="button" class="btn btn--terracotta" onClick={playWeak}>
                  {stats.weak.length > 1 ? `Travailler ces ${stats.weak.length} éléments` : 'Travailler cet élément'} <ArrowIcon />
                </button>
              </>
            )}
          </section>

          <section class="paper-card progress__card progress__card--wide">
            <h2>Mes records</h2>
            <p class="progress__help">Ton meilleur temps pour chaque manche. À toi de le battre !</p>
            {stats.records.length === 0 ? (
              <Empty text="Termine une manche en mode Initié pour poser ton premier record." />
            ) : (
              <div class="progress__columns">
                {categoriesOf('initie').map((category) => (
                  <Records
                    key={category.id}
                    label={category.label}
                    records={stats.records.filter((record) => category.modes.some((mode) => mode.exercise === record.exercise))}
                    zones={zones}
                    onPlay={playRecord}
                  />
                ))}
              </div>
            )}
          </section>

          <Fold title="Précision de mes capitales">
            <p class="progress__help">
              Écart entre ton clic et la capitale, en moyenne sur tes 3 derniers placements. De la mieux à la moins bien placée.
            </p>
            {stats.precision.length === 0 ? (
              <Empty text="Joue « Placer les capitales » (mode Expert) pour mesurer ta précision." />
            ) : (
              stats.precision.map((region) => (
                <details key={region.zone.id} class="progress__region">
                  <summary>
                    <strong>{region.zone.label}</strong>
                    <span class="progress__value">{km(region.averageKm)} en moyenne</span>
                    <span class="progress__soft">
                      {region.capitals.length} / {region.total} placées
                    </span>
                  </summary>
                  <ol class="progress__capitals">
                    {region.capitals.map(({ entityId, km: distance }) => (
                      <li key={entityId}>
                        <span>{answerLabel(world, 'locate-capital', entityId)}</span>
                        <span class="progress__value">{km(distance)}</span>
                      </li>
                    ))}
                  </ol>
                  <button type="button" class="btn btn--terracotta" onClick={() => playWorstCapitals(region)}>
                    {region.capitals.length > WORST_CAPITALS ? `Retravailler les ${WORST_CAPITALS} moins bien placées` : 'Retravailler ces capitales'}{' '}
                    <ArrowIcon />
                  </button>
                </details>
              ))
            )}
          </Fold>

          <Fold title="Mes temps de réponse">
            <p class="progress__help">
              Ton temps habituel (médiane) pour une bonne réponse du premier coup, sur 30 jours. Déplie un exercice pour voir tes régions.
            </p>
            {stats.times.length === 0 ? (
              <Empty text="Joue quelques manches pour mesurer tes temps." />
            ) : (
              stats.times.map((time) => (
                <details key={time.exercise} class="progress__region">
                  <summary>
                    <strong>{EXERCISES[time.exercise].label}</strong>
                    <span class="progress__value">{seconds(time.ms)}</span>
                    {time.previousMs !== null && (
                      <span class={time.ms < time.previousMs ? 'progress__better' : 'progress__soft'}>
                        {time.ms < time.previousMs ? `${seconds(time.previousMs - time.ms)} de mieux` : `${seconds(time.previousMs)} avant`}
                      </span>
                    )}
                  </summary>
                  <ol class="progress__capitals">
                    {time.regions.map(({ zone, ms }) => (
                      <li key={zone.id}>
                        <span>{zone.label}</span>
                        <span class="progress__value">{seconds(ms)}</span>
                      </li>
                    ))}
                  </ol>
                </details>
              ))
            )}
          </Fold>

          <Fold title="Gérer mes données">
            <h3>Repartir de zéro</h3>
            <ResetProgress world={world} zones={zones} onReset={() => setVersion((v) => v + 1)} />
          </Fold>
        </main>
      )}
    </div>
  );
}

/** Mes 7 derniers jours, comparés aux 7 d'avant : on fête les progrès, sans jamais souligner une baisse. */
function Week({ current, previous }: { current: PeriodStats; previous: PeriodStats }) {
  const points =
    current.accuracy !== null && previous.accuracy !== null ? Math.round(current.accuracy * 100) - Math.round(previous.accuracy * 100) : 0;
  const more = (value: number, before: number) => (before > 0 && value > before ? `+${value - before} par rapport aux 7 jours d’avant` : null);
  return (
    <section class="progress__week" aria-label="Mes 7 derniers jours">
      <h2>Mes 7 derniers jours</h2>
      <div class="progress__figures">
        <Figure
          value={current.accuracy === null ? '—' : `${Math.round(current.accuracy * 100)} %`}
          label={current.questions > 0 ? `du premier coup, sur ${plural(current.questions, 'question')}` : 'du premier coup'}
          better={points > 0 ? `+${points} point${points > 1 ? 's' : ''} par rapport aux 7 jours d’avant` : null}
        />
        <Figure
          value={current.daysPlayed}
          label={current.daysPlayed > 1 ? 'jours joués' : 'jour joué'}
          better={more(current.daysPlayed, previous.daysPlayed)}
        />
        <Figure
          value={current.acquired}
          label={current.acquired > 1 ? 'nouveaux acquis' : 'nouvel acquis'}
          better={more(current.acquired, previous.acquired)}
        />
      </div>
    </section>
  );
}

function Figure({ value, label, better }: { value: number | string; label: string; better: string | null }) {
  return (
    <div class="progress__figure">
      <strong class="hand">{value}</strong>
      <span>{label}</span>
      {better && <span class="progress__better">{better}</span>}
    </div>
  );
}

/** Une ligne avec son bouton. */
function Row({ title, detail, value, action, onAction }: { title: string; detail: string; value?: string; action: string; onAction: () => void }) {
  return (
    <li class="progress__row">
      <span class="progress__row-text">
        <strong>{title}</strong>
        <span class="progress__soft">
          {value && <span class="progress__time">{value}</span>} {detail}
        </span>
      </span>
      <button type="button" class="btn btn--teal" onClick={onAction} aria-label={`${action} : ${title}`}>
        {action}
      </button>
    </li>
  );
}

function Records({ label, records, zones, onPlay }: { label: string; records: RunRecord[]; zones: Zone[]; onPlay: (record: RunRecord) => void }) {
  const row = (record: RunRecord) => {
    const zone = zones.find((z) => z.id === record.zoneId)!;
    const size = record.size === 'all' ? `tout (${record.best.total})` : `${record.size} questions`;
    return (
      <Row
        key={`${record.exercise}|${record.zoneId}|${record.size}`}
        title={`${EXERCISES[record.exercise].label} · ${zone.label}`}
        value={formatDuration(record.best.ms)}
        detail={`${size} · ${Math.round((record.best.correct / record.best.total) * 100)} % du premier coup`}
        action="Battre"
        onAction={() => onPlay(record)}
      />
    );
  };
  return (
    <div>
      <h3>{label}</h3>
      {records.length === 0 && <p class="progress__help">Pas encore de record.</p>}
      <ul class="progress__rows">{records.slice(0, RECORDS_SHOWN).map(row)}</ul>
      {records.length > RECORDS_SHOWN && (
        <details class="progress__more">
          <summary>Voir les autres ({records.length - RECORDS_SHOWN})</summary>
          <ul class="progress__rows">{records.slice(RECORDS_SHOWN).map(row)}</ul>
        </details>
      )}
    </div>
  );
}

/** Bloc secondaire, replié par défaut. */
function Fold({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <details class="paper-card progress__card progress__card--wide progress__fold">
      <summary>
        <h2>{title}</h2>
      </summary>
      {children}
    </details>
  );
}

function Empty({ text }: { text: string }) {
  return <p class="progress__empty hand">{text}</p>;
}
