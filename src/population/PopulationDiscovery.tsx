// Découvrir les populations : la carte colorée, sans les chiffres. On devine, on touche un pays, et le sien
// apparaît ; les chiffres ouverts restent affichés pour comparer. Rien n'est noté ni chronométré.
import { useMemo, useState } from 'preact/hooks';
import type { WorldData } from '../data/world.ts';
import { flagUrl } from '../data/flags.ts';
import { similarCountry } from '../game/population.ts';
import type { HighlightKind, MapPick } from '../map/world-map.ts';
import { WorldMapView } from '../map/WorldMapView.tsx';
import type { Zone } from '../map/zones.ts';
import { ArrowIcon } from '../ui/icons.tsx';
import { mapNumber, populationFills, populationText, populationValues } from './population-map.ts';
import { PopulationLegend } from './PopulationLegend.tsx';
import '../sandbox/sandbox.css';
import './population.css';

const INSETS = { top: 64, bottom: 130 };

interface Props {
  world: WorldData;
  zone: Zone;
  onPlay: () => void;
  onQuit: () => void;
}

export function PopulationDiscovery({ world, zone, onPlay, onQuit }: Props) {
  const [opened, setOpened] = useState<string[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const ids = useMemo(() => zone.entityIds.filter((id) => (world.byId.get(id)?.population ?? null) !== null), [world, zone]);
  const known = useMemo(() => new Set(ids), [ids]);
  const fills = useMemo(() => populationFills(world, zone.entityIds), [world, zone]);
  const values = useMemo(() => populationValues(world, opened, current, true), [world, opened, current]);
  const highlights = useMemo(() => new Map<string, HighlightKind>(current ? [[current, 'picked']] : []), [current]);

  const onPick = ({ entityId }: MapPick) => {
    if (!entityId || !known.has(entityId)) return;
    setCurrent(entityId);
    setOpened((list) => (list.includes(entityId) ? list : [...list, entityId]));
  };
  const entity = current ? world.byId.get(current) : undefined;
  const flag = flagUrl(entity?.flag ?? null);
  const similar = entity ? similarCountry(world, entity) : null;

  return (
    <div class="sandbox">
      <header class="sandbox__bar">
        <button type="button" class="sandbox__home" onClick={onQuit} aria-label="Retour au carnet" title="Retour au carnet">
          ←
        </button>
        <h1 class="pop-title hand">Populations · {zone.label}</h1>
        <button type="button" class="btn btn--terracotta sandbox__play" onClick={onPlay}>
          Jouer <ArrowIcon size={16} />
        </button>
      </header>
      <main class="sandbox__map">
        <WorldMapView world={world} zone={zone} fills={fills} values={values} highlights={highlights} insets={INSETS} onPick={onPick} magnify />
        <PopulationLegend />
      </main>
      <aside class="sandbox__card paper-card pop-card">
        <div aria-live="polite">
          {entity ? (
            <div class="sandbox__head">
              {flag && <img class="sandbox__flag" src={flag} alt="" width={52} height={39} />}
              <div>
                <h2 class="pop-card__name hand">{entity.name}</h2>
                <p class="pop-card__number">{populationText(entity.population!)}</p>
                {similar && (
                  <p class="sandbox__meta">
                    À peu près comme : {similar.name} ({mapNumber(similar.population!)})
                  </p>
                )}
              </div>
            </div>
          ) : (
            <p class="sandbox__hint hand">Devine, puis touche un pays pour voir son chiffre.</p>
          )}
        </div>
        <div class="pop-card__foot">
          <span>
            {opened.length} pays ouvert{opened.length > 1 ? 's' : ''} sur {ids.length}
          </span>
          {opened.length > 0 && (
            <button
              type="button"
              class="btn-ghost"
              onClick={() => {
                setOpened([]);
                setCurrent(null);
              }}
            >
              Tout recacher
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}
