// Écran de jeu : une question à la fois, réponse par clic, saisie ou choix.
//
// Déroulé d'une question :
// - bonne réponse → validée tout de suite (en saisie, dès que le nom est juste) et on enchaîne ; en Expert, on
//   garde la réponse à l'écran (carte libre, écart affiché) jusqu'à ce que je passe à la suite (Entrée ou bouton) ;
// - erreur → on réessaie avec un indice qui se précise (zoom sur la région puis les voisins, lettres, drapeau retiré) ;
// - après le dernier essai, ou sur « Je ne sais pas » → la réponse s'affiche en vert, on clique « Continuer ».
// Une question ratée au premier essai revient plus tard dans la manche (boucle de consolidation),
// et seule la toute première réponse à un élément met à jour la mémoire (FSRS).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { flagUrl } from '../data/flags.ts';
import type { WorldData } from '../data/world.ts';
import { createConsolidation, currentItem, isFinished, progress, submitAnswer, type ConsolidationState } from '../engine/consolidation.ts';
import type { AnswerMode } from '../engine/grading.ts';
import { cardKey, masteryOf, trackOf, type MasteryLevel } from '../engine/srs.ts';
import { suggest } from '../engine/text-match.ts';
import { detectDevice } from '../lib/device.ts';
import type { HighlightKind, MapInsets, MapLabel, MapLine, MapPick, MapPin, WorldMap } from '../map/world-map.ts';
import { WorldMapView } from '../map/WorldMapView.tsx';
import { getSetting, putSetting } from '../storage/db.ts';
import { progressDb } from '../storage/progress-db.ts';
import { capitalAnchors, cityAnchors, pendingCapitalEntities } from './anchors.ts';
import { entityNoun, EXERCISES, hasOwnFlag, hintFor, MAX_TRIES, showFrame, type Hint, type HintLevel } from './exercises.ts';
import { formatPopulation, gapText, isPopulationExercise, parsePopulation, roundPopulation, similarCountry } from './population.ts';
import { parseQuestionKey, questionKey } from './questions.ts';
import { seededRng } from './selection.ts';
import {
  buildFlagChoices,
  evaluateAnswer,
  isExactTypedAnswer,
  summarize,
  type AnswerInput,
  type Evaluation,
  type SessionLogEntry,
  type SessionSummary,
} from './session.ts';
import type { PreparedGame } from './start.ts';
import { BulbIcon, CloseIcon, CompassRose, PlaneIcon, PushPin } from '../ui/icons.tsx';
import './game.css';

/** Durée d'affichage du « ✓ » et du vert sur la carte après une bonne réponse (ms). */
const SUCCESS_FLASH_MS = 1200;

/** Exercices où l'élément demandé est montré sur la carte (on peut donc zoomer dessus sans rien dévoiler). */
const SHOWS_TARGET = new Set(['name-country', 'name-capital', 'country-to-flag', 'population']);

/** Après une réponse, délai avant qu'Entrée passe à la suite : un Entrée de trop en validant ne saute pas la réponse. */
const CONTINUE_GUARD_MS = 400;

/** Expert, après une réponse juste : étendue de la vue autour de la capitale ou de la ville (km). */
const ANSWER_FRAME = {
  minKm: 500,
  /** La vue fait au moins ce multiple de l'écart entre mon clic et la vraie position. */
  gapRatio: 3,
  /** Ville nommée (pas de clic) : assez large pour la situer. */
  namedKm: 800,
};

/** Exercices jugés à la distance d'un point (capitale ou ville) : on clique n'importe où, même dans la mer. */
const POINT_EXERCISES = new Set(['locate-capital', 'locate-city']);

/** Exercices de villes : la carte se cadre sur le pays de la ville (on sait dans quel pays chercher). */
const CITY_FRAME_KM = 600;

/** Exercices sur les capitales : la bonne capitale est pointée sur la carte une fois la réponse donnée. */
const CAPITAL_EXERCISES = new Set(['locate-capital', 'capital-to-country', 'name-capital', 'locate-city', 'name-city']);

/**
 * Exercices de placement au plus près (jugés à la distance) : la carte montre des capitales voisines pour s'y
 * retrouver, de moins en moins à mesure que l'élément est retenu. Pas de fleuves ni de limites intérieures :
 * essayés le 22/11/2026, ils brouillaient la carte et ralentissaient le zoom (décision d'Arno).
 */
const PLACEMENT_EXERCISES = new Set(['locate-capital', 'locate-city']);

const formatKm = (km: number) => `${Math.round(km).toLocaleString('fr-FR')} km`;

interface Props {
  world: WorldData;
  game: PreparedGame;
  onFinish: (summary: SessionSummary) => void;
  onQuit: () => void;
}

/**
 * Réponse affichée en attente de « Continuer » : après le dernier essai ou « Je ne sais pas », et en Expert après
 * chaque réponse, même juste.
 */
interface Reveal {
  correct: boolean;
  evaluation: Evaluation;
  retryIn: number | null;
  click: [number, number] | null;
}

/**
 * Cadrage de la carte demandé pendant une question (indice, réponse dévoilée). Il est lié à l'état de la
 * manche où il a été demandé : à la question suivante, il ne vaut plus.
 */
interface Frame {
  state: ConsolidationState;
  ids: string[];
  points: [number, number][];
  /** Étendue minimale du cadrage (km). */
  minKm: number;
}

/** Ce que la première réponse à la question a enregistré (pour le bilan). */
interface FirstTry {
  responseMs: number;
  mode: AnswerMode;
  usedHint: boolean;
  distanceKm?: number;
  masteryBefore?: MasteryLevel;
  masteryAfter?: MasteryLevel;
}

export function GameScreen({ world, game, onFinish, onQuit }: Props) {
  const zone = game.zone;
  const device = useMemo(() => detectDevice(), []);
  const [consolidation, setConsolidation] = useState<ConsolidationState>(() => createConsolidation(game.questions.map(questionKey)));
  // État de la question en cours.
  const [tries, setTries] = useState(0);
  const [hintLevel, setHintLevel] = useState<0 | HintLevel>(0);
  const [hint, setHint] = useState<Hint | null>(null);
  const [eliminated, setEliminated] = useState<string[]>([]);
  const [usedHint, setUsedHint] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [wrongMark, setWrongMark] = useState<{ entityId: string | null; lonLat: [number, number] | null } | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [pending, setPending] = useState<MapPick | null>(null);
  const [typed, setTyped] = useState('');
  // Retour d'une bonne réponse, affiché pendant que la question suivante commence.
  const [success, setSuccess] = useState<{
    key: number;
    text: string;
    entityId: string;
    pin: [number, number] | null;
    /** Placer une capitale : pointillé de mon clic jusqu'à la capitale. */
    line: MapLine | null;
  } | null>(null);
  const [autocomplete, setAutocomplete] = useState(game.autocomplete);
  // Points d'ancrage (capitales voisines) : réglage mémorisé, affichés par défaut.
  const [landmarksOn, setLandmarksOn] = useState(true);
  useEffect(() => {
    void progressDb()
      .then((db) => getSetting(db, 'landmarks', true))
      .then(setLandmarksOn);
  }, []);

  const log = useRef<SessionLogEntry[]>([]);
  const startedAt = useRef(performance.now());
  const questionShownAt = useRef(performance.now());
  const firstTry = useRef<FirstTry | null>(null);
  const pendingState = useRef<ConsolidationState | null>(null);
  const mapRef = useRef<WorldMap | null>(null);
  const flew = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const continueRef = useRef<HTMLButtonElement>(null);
  const mapAreaRef = useRef<HTMLElement>(null);
  const promptRef = useRef<HTMLElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const [insets, setInsets] = useState<MapInsets | undefined>(undefined);
  const [frame, setFrame] = useState<Frame | null>(null);

  // Place prise par la question et le panneau de réponse, mesurée au début et quand l'écran change de taille.
  useLayoutEffect(() => {
    const area = mapAreaRef.current;
    if (!area) return undefined;
    const measure = () => {
      const prompt = promptRef.current;
      const panel = panelRef.current;
      if (!prompt || !panel) return;
      setInsets({ top: prompt.offsetTop + prompt.offsetHeight + 8, bottom: area.clientHeight - panel.offsetTop + 8 });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, []);

  // Question en cours : un élément et un exercice (une manche peut mélanger les exercices).
  const itemKey = currentItem(consolidation);
  const question = itemKey ? parseQuestionKey(itemKey) : null;
  const exercise = EXERCISES[question?.exercise ?? 'locate-country'];
  // Ville (mode Expert) : la question porte sur la ville, `entity` est son pays.
  const city = question ? world.cityById.get(question.entityId) : undefined;
  // Région du monde (population) : elle est présentée comme un pays.
  const region = question ? world.regionById.get(question.entityId) : undefined;
  const entity = region?.entity ?? (question ? world.byId.get(city ? city.country : question.entityId) : undefined);
  const expert = trackOf(exercise.skill) === 'expert';
  const population = isPopulationExercise(exercise.id);
  /** Point à trouver : la ville, ou la capitale du pays. */
  const targetPoint: [number, number] | null = city ? [city.lon, city.lat] : entity?.capital ? [entity.capital.lon, entity.capital.lat] : null;
  const maxTries = MAX_TRIES[exercise.answerMode];
  // Manche qui enchaîne plusieurs exercices (révisions du jour) : on affiche l'exercice en cours.
  const mixed = useMemo(() => new Set(game.questions.map((q) => q.exercise)).size > 1, [game]);
  const placement = PLACEMENT_EXERCISES.has(exercise.id);
  const showLandmarks = placement && landmarksOn;

  // Points d'ancrage : quelques capitales voisines, d'autant moins que la capitale demandée est retenue
  // (fixés au début de la question). Pas dans un défi : tous les joueurs doivent avoir la même carte.
  const anchors = useMemo(() => {
    if (!showLandmarks || !entity || game.challenge) return [];
    const levelOf = (id: string, skill: typeof exercise.skill) => {
      const record = game.recorder.cards.get(cardKey(id, skill));
      return record ? masteryOf(record.card) : 'new';
    };
    const pending = pendingCapitalEntities(consolidation.queue);
    if (city) {
      // Villes que je sais déjà placer : elles servent de repères pour les autres villes du pays.
      const known = new Set(
        (world.citiesByCountry.get(city.country) ?? [])
          .filter((other) => ['acquired', 'mastered'].includes(levelOf(other.id, 'locate-city')))
          .map((other) => other.id),
      );
      return cityAnchors(world, city, levelOf(city.id, exercise.skill), known, pending);
    }
    return capitalAnchors(world, entity, levelOf(entity.id, exercise.skill), pending);
  }, [consolidation, showLandmarks, entity, city, exercise.skill]);
  const anchorLabels = useMemo<MapLabel[]>(() => anchors.map((a) => ({ lonLat: a.lonLat, text: a.name, kind: 'anchor' })), [anchors]);

  // Propositions de drapeaux : fixées par question, pour qu'un nouvel essai montre les mêmes.
  const flagPool = useMemo(() => world.countries.filter(hasOwnFlag), [world]);
  const choicesCache = useRef(new Map<string, string[]>());
  const choices = useMemo(() => {
    if (exercise.id !== 'country-to-flag' || !entity || !itemKey) return [];
    let cached = choicesCache.current.get(itemKey);
    if (!cached) {
      // Dans un défi, les propositions sont les mêmes pour tous les joueurs.
      cached = buildFlagChoices(entity, flagPool, game.challenge ? seededRng(`${game.challenge.id}|${itemKey}`) : Math.random);
      choicesCache.current.set(itemKey, cached);
    }
    return cached;
  }, [exercise.id, entity, itemKey, flagPool]);

  // Nouvelle question : on remet tout à zéro, puis on cadre la carte.
  useEffect(() => {
    if (!itemKey || !entity) return;
    questionShownAt.current = performance.now();
    firstTry.current = null;
    setTries(0);
    setHintLevel(0);
    setHint(null);
    setEliminated([]);
    setUsedHint(false);
    setNotice(null);
    setWrongMark(null);
    setPending(null);
    setTyped('');
    inputRef.current?.focus();
  }, [consolidation]);

  // Cadrage de la carte : celui demandé pendant la question (indice, réponse dévoilée), sinon celui de la
  // question (l'élément montré, ou la zone entière). Il est réappliqué quand la place des panneaux change :
  // la carte se recadre alors sur la zone, ce qui effacerait le zoom (ex. la ligne d'indice agrandit la question).
  // On laisse d'abord passer les autres effets : Preact exécute celui-ci avant celui de la carte.
  const activeFrame = frame && frame.state === consolidation ? frame : null;
  useEffect(() => {
    if (!entity || !insets) return undefined;
    const timer = setTimeout(() => {
      if (activeFrame) {
        mapRef.current?.flyTo(activeFrame.ids, 600, activeFrame.points, activeFrame.minKm);
        flew.current = true;
      } else if (region && region.parent) {
        // Région du monde : on la montre en entier (le Monde garde la vue d'ensemble).
        mapRef.current?.flyTo(region.countryIds, 600);
        flew.current = true;
      } else if (SHOWS_TARGET.has(exercise.id)) {
        // L'élément est montré : on zoome dessus, avec un peu de voisinage (les petites îles deviennent visibles).
        const shown = showFrame(world, entity);
        mapRef.current?.flyTo(shown.ids, 600, shown.points, shown.minKm);
        flew.current = true;
      } else if (city) {
        // Ville : on sait dans quel pays elle est, la carte s'y cadre (la ville nommée est montrée en plus).
        mapRef.current?.flyTo([entity.id], 600, exercise.id === 'name-city' ? [[city.lon, city.lat]] : [], CITY_FRAME_KM);
        flew.current = true;
      } else if (flew.current) {
        mapRef.current?.resetView(500);
        flew.current = false;
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [consolidation, activeFrame, insets?.top, insets?.bottom]);

  // Fin de la manche.
  useEffect(() => {
    if (!isFinished(consolidation) || game.questions.length === 0) return;
    void game.recorder.flush().then(() => onFinish(summarize(log.current, performance.now() - startedAt.current)));
  }, [consolidation]);

  // Le « ✓ » et le vert sur la carte s'effacent tout seuls.
  useEffect(() => {
    if (!success) return undefined;
    const timer = setTimeout(() => setSuccess(null), SUCCESS_FLASH_MS);
    return () => clearTimeout(timer);
  }, [success]);

  // Réponse dévoilée : le bouton « Continuer » prend le focus (Entrée suffit pour passer).
  useEffect(() => {
    if (!reveal) return undefined;
    continueRef.current?.focus();
    // Entrée passe à la suite même après avoir touché la carte (le bouton n'a alors plus le focus).
    const shownAt = performance.now();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter') return;
      const other = (event.target as HTMLElement | null)?.closest?.('button, a');
      if (other && other !== continueRef.current) return;
      event.preventDefault();
      if (!event.repeat && performance.now() - shownAt >= CONTINUE_GUARD_MS) goNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [reveal]);

  /** Termine la question : bilan et boucle de consolidation. Renvoie l'état suivant. */
  const resolve = (solvedFirstTime: boolean) => {
    const next = submitAnswer(consolidation, solvedFirstTime);
    const info = firstTry.current;
    log.current.push({
      exercise: exercise.id,
      entityId: question!.entityId,
      correct: solvedFirstTime,
      firstAttempt: next.outcome.firstAttempt,
      responseMs: info?.responseMs ?? 0,
      distanceKm: info?.distanceKm,
      mode: info?.mode,
      usedHint: info?.usedHint,
      masteryBefore: info?.masteryBefore,
      masteryAfter: info?.masteryAfter,
    });
    return next;
  };

  /** Monte l'indice au niveau donné (il ne redescend jamais). */
  const raiseHint = (level: HintLevel) => {
    if (!entity || hintLevel >= level) return;
    const next = hintFor(exercise.id, entity, level, { world, choices, eliminated, city });
    setHintLevel(level);
    setHint(next);
    if (next.eliminate?.length) setEliminated((list) => [...list, ...next.eliminate!]);
    // L'indice de lieu sert aussi à rendre les petites îles cliquables : la carte zoome sur la région.
    if (next.focus?.length || next.points?.length) {
      setFrame({ state: consolidation, ids: next.focus ?? [], points: next.points ?? [], minKm: next.focusKm ?? 800 });
    }
  };

  const answer = (input: AnswerInput, giveUp = false) => {
    if (!entity || !itemKey || reveal) return;
    const evaluation = evaluateAnswer(exercise.id, entity, input, world, Math.random, city);
    const correct = evaluation.correct && !giveUp;
    const isFirstTry = (consolidation.attempts[itemKey] ?? 0) === 0 && tries === 0;
    const responseMs = performance.now() - questionShownAt.current;
    const recorded = game.recorder.record({
      entityId: question!.entityId,
      skill: exercise.skill,
      mode: evaluation.mode,
      correct,
      responseMs,
      usedHint: usedHint || hintLevel > 0,
      firstAttempt: isFirstTry,
      answerLength: evaluation.answerLength,
      distanceKm: evaluation.distanceKm,
      typed: evaluation.typed,
    });
    if (tries === 0) {
      firstTry.current = {
        responseMs,
        mode: evaluation.mode,
        usedHint: usedHint || hintLevel > 0,
        distanceKm: evaluation.distanceKm,
        ...(isFirstTry ? { masteryBefore: recorded.masteryBefore, masteryAfter: recorded.masteryAfter } : {}),
      };
    }
    setPending(null);
    const click = input.kind === 'pin' ? input.lonLat : null;

    if (correct) {
      // Validation instantanée : on enchaîne tout de suite, le « ✓ » s'affiche par-dessus.
      const next = resolve(tries === 0);
      if (expert) {
        // Expert : la réponse et l'écart restent affichés, le temps d'explorer la carte.
        pendingState.current = next.state;
        setNotice(null);
        setWrongMark(null);
        setReveal({ correct: true, evaluation, retryIn: next.outcome.retryIn, click });
        if (targetPoint && !population) {
          // On se rapproche de mon clic et de la vraie position : l'écart se voit, et le panneau ne les cache pas.
          const minKm = click ? Math.max(ANSWER_FRAME.minKm, ANSWER_FRAME.gapRatio * (evaluation.distanceKm ?? 0)) : ANSWER_FRAME.namedKm;
          setFrame({ state: consolidation, ids: [], points: [targetPoint, ...(click ? [click] : [])], minKm });
        }
        return;
      }
      const capitalPin = CAPITAL_EXERCISES.has(exercise.id) ? targetPoint : null;
      const line =
        POINT_EXERCISES.has(exercise.id) && click && capitalPin && evaluation.distanceKm !== undefined
          ? { from: click, to: capitalPin, label: formatKm(evaluation.distanceKm) }
          : null;
      setSuccess({ key: Date.now(), text: evaluation.message, entityId: entity.id, pin: capitalPin, line });
      setConsolidation(next.state);
      return;
    }

    const wrongTries = tries + 1;
    if (giveUp || wrongTries >= maxTries) {
      // Plus d'essai : la réponse s'affiche en vert, on la regarde, puis « Continuer ».
      const next = resolve(false);
      pendingState.current = next.state;
      setReveal({ correct: false, evaluation, retryIn: next.outcome.retryIn, click });
      setWrongMark(null);
      const ids = [entity.id, ...(evaluation.chosenEntityId ? [evaluation.chosenEntityId] : [])];
      const points =
        POINT_EXERCISES.has(exercise.id) && targetPoint ? [targetPoint, ...(click ? [click] : [])] : [];
      if (exercise.answerMode === 'pin' || exercise.id === 'flag-to-country') setFrame({ state: consolidation, ids, points, minKm: 1000 });
      return;
    }

    // Encore un essai : on dit ce qui a été touché, et l'indice se précise.
    setTries(wrongTries);
    setNotice(`${evaluation.message} Essaie encore !`);
    setWrongMark({ entityId: evaluation.chosenEntityId ?? null, lonLat: click });
    if (exercise.answerMode === 'choice' && evaluation.chosenEntityId) {
      setEliminated((list) => [...list, evaluation.chosenEntityId!]);
    }
    raiseHint(Math.min(wrongTries, 2) as HintLevel);
    setTyped('');
    inputRef.current?.focus();
  };

  const goNext = () => {
    if (!pendingState.current) return;
    const nextState = pendingState.current;
    pendingState.current = null;
    setReveal(null);
    setConsolidation(nextState);
  };

  // Clic sur la carte : réponse directe à la souris, à confirmer au doigt (toucher puis valider).
  const onPick = (pick: MapPick) => {
    if (reveal || !entity) return;
    const pinExercise = exercise.answerMode === 'pin' || exercise.id === 'flag-to-country';
    if (!pinExercise) return;
    if (!POINT_EXERCISES.has(exercise.id) && !pick.entityId) return; // clic dans la mer : on ignore
    if (device === 'mobile') setPending(pick);
    else answer({ kind: 'pin', entityId: pick.entityId, lonLat: pick.lonLat });
  };

  const giveUp = () => {
    if (exercise.answerMode === 'type' || exercise.answerMode === 'number') answer({ kind: 'type', text: '' }, true);
    else if (exercise.answerMode === 'choice') answer({ kind: 'choice', entityId: '' }, true);
    else answer({ kind: 'pin', entityId: null, lonLat: null }, true);
  };

  const askHint = () => {
    setUsedHint(true);
    raiseHint(hintLevel === 0 ? 1 : 2);
  };

  const onType = (value: string) => {
    setTyped(value);
    // Validation instantanée : dès que le nom est exactement juste, c'est validé.
    if (entity && exercise.answerMode === 'type' && isExactTypedAnswer(exercise.id, entity, value, world, city)) answer({ kind: 'type', text: value });
  };

  const submitTyped = () => {
    if (!typed.trim()) return;
    if (population && parsePopulation(typed) === null) {
      // Illisible : on le dit, sans compter d'essai.
      setNotice('Écris un nombre de millions, par exemple 5,6 ou 120.');
      return;
    }
    answer({ kind: 'type', text: typed });
  };

  const toggleLandmarks = () => {
    const value = !landmarksOn;
    setLandmarksOn(value);
    void progressDb().then((db) => putSetting(db, 'landmarks', value));
  };

  const toggleAutocomplete = () => {
    const value = !autocomplete;
    setAutocomplete(value);
    void progressDb().then((db) => putSetting(db, 'autocomplete', value));
  };

  // Couleurs sur la carte : doré = élément demandé, bleu = sélection, rouge = erreur, vert = bonne réponse.
  const highlights = useMemo(() => {
    const map = new Map<string, HighlightKind>();
    if (success && !success.pin) map.set(success.entityId, 'correct');
    // Ville : on ne colore pas son pays (c'est le point qui compte).
    if (!entity || city) return map;
    if (region) {
      if (region.parent) for (const id of region.countryIds) map.set(id, reveal ? 'correct' : 'target');
      return map;
    }
    // Capitale placée : pas de pays en vert, le point vert de la bonne position s'y perdrait.
    if (reveal && POINT_EXERCISES.has(exercise.id)) return map;
    if (reveal) {
      const chosen = reveal.evaluation.chosenEntityId;
      if (chosen && chosen !== entity.id && exercise.id !== 'country-to-flag') map.set(chosen, 'wrong');
      map.set(entity.id, 'correct');
      return map;
    }
    if (SHOWS_TARGET.has(exercise.id)) map.set(entity.id, 'target');
    // 2e indice d'une capitale à placer : son pays est montré.
    if (hint?.outline) map.set(hint.outline, 'target');
    if (wrongMark?.entityId && wrongMark.entityId !== entity.id && exercise.id !== 'country-to-flag') {
      map.set(wrongMark.entityId, 'wrong');
    }
    if (pending?.entityId && !POINT_EXERCISES.has(exercise.id)) map.set(pending.entityId, 'selected');
    return map;
  }, [entity, city, exercise.id, reveal, pending, wrongMark, success, hint]);

  const pins = useMemo<MapPin[]>(() => {
    const list: MapPin[] = anchors.map((a) => ({ lonLat: a.lonLat, kind: 'anchor' }));
    if (success?.pin) list.push({ lonLat: success.pin, kind: 'correct' });
    const capital = targetPoint;
    if (reveal) {
      if (POINT_EXERCISES.has(exercise.id) && reveal.click) list.push({ lonLat: reveal.click, kind: reveal.correct ? 'selected' : 'wrong' });
      if (capital && CAPITAL_EXERCISES.has(exercise.id)) list.push({ lonLat: capital, kind: 'correct' });
      return list;
    }
    // Nommer une ville : elle est pointée sur la carte.
    if (exercise.id === 'name-city' && capital) list.push({ lonLat: capital, kind: 'target' });
    if (POINT_EXERCISES.has(exercise.id)) {
      if (wrongMark?.lonLat) list.push({ lonLat: wrongMark.lonLat, kind: 'wrong' });
      if (pending?.lonLat) list.push({ lonLat: pending.lonLat, kind: 'selected' });
    }
    return list;
  }, [entity, exercise.id, reveal, pending, wrongMark, success, anchors, targetPoint?.[0], targetPoint?.[1]]);

  // Placer une capitale : un pointillé se dessine de mon clic jusqu'à la vraie position (jamais avant la fin
  // de la question, sinon il donnerait la réponse).
  const lines = useMemo<MapLine[]>(() => {
    if (success?.line) return [success.line];
    if (reveal && POINT_EXERCISES.has(exercise.id) && reveal.click && targetPoint) {
      const distance = reveal.evaluation.distanceKm;
      return [{ from: reveal.click, to: targetPoint, label: distance !== undefined ? formatKm(distance) : undefined }];
    }
    return [];
  }, [success, reveal, entity, exercise.id, targetPoint?.[0], targetPoint?.[1]]);

  const suggestions = useMemo(() => {
    if (!autocomplete || exercise.answerMode !== 'type' || reveal) return [];
    const names =
      exercise.id === 'name-city'
        ? (world.citiesByCountry.get(entity?.id ?? '') ?? []).map((c) => c.name)
        : exercise.id === 'name-capital'
          ? world.countries.flatMap((c) => (c.capital ? [c.capital.name] : []))
          : world.countries.map((c) => c.name);
    return suggest(typed, names);
  }, [autocomplete, exercise, reveal, typed, world, entity]);

  const { solved, total } = progress(consolidation);
  const flag = entity ? flagUrl(entity.flag) : null;

  if (!entity) {
    return (
      <div class="game game--empty">
        <p>{game.questions.length === 0 ? 'Rien à demander pour l’instant.' : 'Manche terminée !'}</p>
        <button type="button" class="btn btn--teal" onClick={onQuit}>
          Retour
        </button>
      </div>
    );
  }

  const retryText = reveal && reveal.retryIn !== null
    ? reveal.retryIn === 0
      ? 'On le revoit tout de suite.'
      : `On le revoit dans ${reveal.retryIn} question${reveal.retryIn === 1 ? '' : 's'}.`
    : '';
  const similar = reveal && population && !region ? similarCountry(world, entity) : null;

  return (
    <div class="game">
      <header class="game__bar">
        <button type="button" class="game__quit" onClick={onQuit} aria-label="Quitter la manche" title="Quitter">
          <CloseIcon />
        </button>
        <Route solved={solved} total={total} />
        <span class="game__count">
          {solved} / {total}
        </span>
      </header>

      <main class="game__map" ref={mapAreaRef}>
        <WorldMapView
          world={world}
          zone={zone}
          highlights={highlights}
          pins={pins}
          lines={lines}
          magnify
          markerIds={city || region ? [] : SHOWS_TARGET.has(exercise.id) && entity ? [entity.id] : null}
          insets={insets}
          labels={anchorLabels}
          onPick={onPick}
          onReady={(map) => (mapRef.current = map)}
        />

        <CompassRose />

        <section class="game__prompt" aria-live="polite" ref={promptRef}>
          <PushPin />
          {mixed && (
            <p class="game__step" key={exercise.id}>
              {exercise.label}
            </p>
          )}
          <Prompt
            exerciseId={exercise.id}
            entityName={entity.name}
            capitalName={entity.capital?.name ?? ''}
            cityName={city?.name ?? ''}
            flag={flag}
            noun={entityNoun(entity)}
          />
          {hint && !reveal && (
            <p class="game__hint">
              <BulbIcon size={20} /> {hint.text}
            </p>
          )}
        </section>

        {success && (
          <div class="game__stamp" key={success.key} role="status">
            <span class="game__stamp-mark">Validé !</span>
            <span class="game__stamp-text">{success.text}</span>
          </div>
        )}

        <section class="game__panel" ref={panelRef}>
          {reveal ? (
            <div class="game__feedback" role="status">
              {exercise.id === 'country-to-flag' && flag && <img class="game__answer-flag" src={flag} alt={`Drapeau de ${entity.name}`} />}
              {reveal.correct && <p class="game__praise">{reveal.evaluation.message}</p>}
              <p class="game__answer">
                {population ? 'Population :' : 'Réponse :'} <strong>{reveal.evaluation.answerLabel}</strong>
              </p>
              {reveal.evaluation.population && <p class="game__gap">{gapText(reveal.evaluation.population)}</p>}
              {similar && (
                <p class="game__retry">
                  Un repère : {similar.name}, {formatPopulation(roundPopulation(similar.population!))}.
                </p>
              )}
              {retryText && <p class="game__retry">{retryText}</p>}
              <button type="button" class="btn btn--terracotta" ref={continueRef} onClick={goNext}>
                Continuer {device === 'desktop' && <span class="game__key">Entrée</span>}
              </button>
            </div>
          ) : (
            <>
              {notice && (
                <p class="game__notice" role="status">
                  {notice}
                </p>
              )}

              {(exercise.answerMode === 'type' || population) && (
                <form
                  class="game__form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    submitTyped();
                  }}
                >
                  <input
                    ref={inputRef}
                    class="game__input"
                    value={typed}
                    onInput={(event) => onType(event.currentTarget.value)}
                    inputMode={population ? 'decimal' : 'text'}
                    placeholder={population ? 'Ton estimation…' : exercise.id === 'name-capital' ? 'Capitale…' : exercise.id === 'name-city' ? 'Nom de la ville…' : 'Nom du pays…'}
                    autocomplete="off"
                    autocapitalize="sentences"
                    spellcheck={false}
                    enterKeyHint="done"
                    aria-label={population ? 'Ta réponse, en millions d’habitants' : 'Ta réponse'}
                  />
                  {population && <span class="game__unit">millions</span>}
                  <button type="submit" class="btn btn--teal" disabled={!typed.trim()}>
                    Valider
                  </button>
                  {suggestions.length > 0 && (
                    <ul class="game__suggestions">
                      {suggestions.map((name) => (
                        <li key={name}>
                          <button type="button" onClick={() => answer({ kind: 'type', text: name })}>
                            {name}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </form>
              )}

              {exercise.answerMode === 'choice' && (
                <div class="game__choices">
                  {choices.map((id) => {
                    const url = flagUrl(world.byId.get(id)?.flag ?? null);
                    return (
                      <button
                        type="button"
                        key={id}
                        class="game__choice"
                        disabled={eliminated.includes(id)}
                        onClick={() => answer({ kind: 'choice', entityId: id })}
                        aria-label="Choisir ce drapeau"
                      >
                        {url && <img src={url} alt="" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {pending && (
                <div class="game__confirm">
                  {/* Surtout pas le nom du pays touché : il donnerait la réponse. */}
                  <span>{POINT_EXERCISES.has(exercise.id) ? 'Ce point ?' : `Ce ${entityNoun(entity)} ?`}</span>
                  <button
                    type="button"
                    class="btn btn--teal"
                    onClick={() => answer({ kind: 'pin', entityId: pending.entityId, lonLat: pending.lonLat })}
                  >
                    Valider
                  </button>
                </div>
              )}

              <div class="game__tools">
                <button type="button" class="btn btn--gold" onClick={askHint} disabled={hintLevel >= 2}>
                  <BulbIcon /> {hintLevel === 0 ? 'Indice' : 'Encore un indice'}
                </button>
                <button type="button" class="btn-ghost" onClick={giveUp}>
                  Je ne sais pas
                </button>
                {tries > 0 && (
                  <span class="game__tries">
                    essai {tries + 1} sur {maxTries}
                  </span>
                )}
                {placement && (
                  <label class="game__toggle" title="Capitales voisines, pour se repérer">
                    <input type="checkbox" checked={landmarksOn} onChange={toggleLandmarks} /> Repères
                  </label>
                )}
                {exercise.answerMode === 'type' && (
                  <label class="game__toggle">
                    <input type="checkbox" checked={autocomplete} onChange={toggleAutocomplete} /> Suggestions
                  </label>
                )}
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}

/** Itinéraire de la manche : une escale par élément (une barre au-delà de 20). */
function Route({ solved, total }: { solved: number; total: number }) {
  const label = `${solved} réussis sur ${total}`;
  if (total > 20) {
    const percent = total ? (solved / total) * 100 : 0;
    return (
      <div class="game__route game__route--bar" role="img" aria-label={label}>
        <div class="game__track">
          <div class="game__track-fill" style={{ width: `${percent}%` }} />
          <span class="game__plane" style={{ left: `${percent}%` }}>
            <PlaneIcon />
          </span>
        </div>
      </div>
    );
  }
  return (
    <div class="game__route" role="img" aria-label={label}>
      {Array.from({ length: total }, (_, index) => (
        <span key={index} class={`game__stop ${index < solved ? 'is-done' : index === solved ? 'is-current' : ''}`}>
          {index === solved && <PlaneIcon />}
        </span>
      ))}
    </div>
  );
}

function Prompt(props: { exerciseId: string; entityName: string; capitalName: string; cityName: string; flag: string | null; noun: string }) {
  switch (props.exerciseId) {
    case 'population':
    case 'region-population':
      return (
        <>
          <p class="game__ask">Combien d’habitants…</p>
          <h2 class="game__subject">{props.entityName}</h2>
        </>
      );
    case 'locate-city':
      return (
        <>
          <p class="game__ask">Où est…</p>
          <h2 class="game__subject">{props.cityName}</h2>
          <p class="game__context">{props.entityName}</p>
        </>
      );
    case 'name-city':
      return (
        <>
          <p class="game__ask">Quelle est cette ville ?</p>
          <h2 class="game__subject game__subject--small">{props.entityName}</h2>
        </>
      );
    case 'locate-country':
      return (
        <>
          <p class="game__ask">Où est…</p>
          <h2 class="game__subject">{props.entityName}</h2>
        </>
      );
    case 'locate-capital':
      return (
        <>
          <p class="game__ask">Où est la capitale…</p>
          <h2 class="game__subject">{props.capitalName}</h2>
        </>
      );
    case 'capital-to-country':
      return (
        <>
          <p class="game__ask">Dans quel pays est…</p>
          <h2 class="game__subject">{props.capitalName}</h2>
        </>
      );
    case 'name-country':
      return <h2 class="game__subject game__subject--small">Quel est ce {props.noun} ?</h2>;
    case 'name-capital':
      return (
        <>
          <p class="game__ask">Capitale de…</p>
          <h2 class="game__subject">{props.entityName}</h2>
        </>
      );
    case 'flag-to-country':
      return (
        <>
          {props.flag && <img class="game__flag" src={props.flag} alt="Drapeau à reconnaître" />}
          <p class="game__ask">Quel {props.noun} ? Tape son nom ou clique sur la carte.</p>
        </>
      );
    default:
      return (
        <>
          <p class="game__ask">Drapeau de…</p>
          <h2 class="game__subject">{props.entityName}</h2>
        </>
      );
  }
}
