// Légende de la carte des populations : une bande de couleurs, avec le début de chaque tranche.
import { POPULATION_BANDS } from './population-map.ts';
import './population.css';

export function PopulationLegend() {
  return (
    <figure class="pop-legend" aria-label="Légende : du plus clair, moins de 1 million d’habitants, au plus foncé, plus de 200 millions">
      <figcaption>Millions d’habitants</figcaption>
      <div class="pop-legend__bands" aria-hidden="true">
        {POPULATION_BANDS.map((band) => (
          <span key={band.from} class="pop-legend__band">
            <i style={{ background: band.color }} />
            <b>{band.from}</b>
          </span>
        ))}
      </div>
    </figure>
  );
}
