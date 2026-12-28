"use client";
/**
 * The whole island, north up: where you pick your landing before the drop, and the map you open
 * during the match (you, the safe circle, the next one, the cars). The picture is baked ahead
 * (island-raster.ts); everything on it is placed in % of its square. The minimap uses the same
 * pieces in a moving window.
 */
import { royale } from "@lofi/game-core";
import { useMemo, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import { cx } from "../../ui/cx";
import { ArrowGlyph } from "./glyphs";
import { ISLAND_MAP_SIZES, ISLAND_MAP_SRC, ISLAND_MAP_SRCSET, ISLAND_OPEN_SEA } from "./island-raster";
import { KEY_STEP, MAP_SIZE, landingPoints, nearestLanding, placeLanding, pointerDegrees, stepLanding, worldToMap, type LandingPoint, type MapCar } from "./map-model";
import styles from "./royale-hud.module.css";

/** Every map picks the same side of the picture, so it's fetched and decoded once. */
export function IslandPicture() {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={ISLAND_MAP_SRC} srcSet={ISLAND_MAP_SRCSET} sizes={ISLAND_MAP_SIZES} alt="" decoding="async" draggable={false} className={styles.mapImage} />;
}

/** The sea round the island (and under the picture while it loads). */
export const MAP_SEA = { "--map-sea": ISLAND_OPEN_SEA } as CSSProperties;

/** Metres. */
export interface MapCircle {
  x: number;
  z: number;
  radius: number;
}

const pct = (share: number) => `${(share * 100).toFixed(3)}%`;

/** A circle's box in % of the island's square. */
export function circleStyle(circle: MapCircle): CSSProperties {
  const at = worldToMap(circle.x - circle.radius, circle.z - circle.radius);
  const side = pct((circle.radius * 2) / MAP_SIZE);
  return { left: pct(at.u), top: pct(at.v), width: side, height: side };
}

function pointStyle(x: number, z: number): CSSProperties {
  const at = worldToMap(x, z);
  return { left: pct(at.u), top: pct(at.v) };
}

/** A car from above, nose up, turned by the caller. */
export function MapCarGlyph() {
  return (
    <svg viewBox="0 0 14 20" aria-hidden="true" focusable="false">
      <rect x="1.5" y="1.5" width="11" height="17" rx="3.5" fill="currentColor" stroke="var(--color-ink)" strokeWidth="2" />
      <path d="M4 6.5h6" stroke="var(--color-ink)" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

export interface IslandMapProps {
  /** Names the map for screen readers. */
  label: string;
  describedBy?: string;
  className?: string;
  /** Before the drop: where you land (null: with everyone else), and picking it. */
  landing?: LandingPoint | null;
  onPick?(point: LandingPoint): void;
  /** During the match. `you.yaw` is a world facing yaw. */
  safe?: MapCircle | null;
  next?: MapCircle | null;
  you?: { x: number; z: number; yaw: number } | null;
  cars?: readonly MapCar[];
}

export function IslandMap({ label, describedBy, className, landing = null, onPick, safe = null, next = null, you = null, cars = [] }: IslandMapProps) {
  const world = royale.world();
  const points = useMemo(() => landingPoints(world), [world]);

  // On click, not press: a finger that starts a scroll over the map doesn't pick.
  const pickAt = (event: MouseEvent<HTMLDivElement>) => {
    if (!onPick || event.button !== 0) return;
    const placeId = (event.target as Element).closest<HTMLElement>("[data-place]")?.dataset.place;
    const place = placeId ? world.places.find((p) => p.id === placeId) : undefined;
    if (place) {
      onPick(placeLanding(points, place));
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    onPick(nearestLanding(points, ((event.clientX - rect.left) / rect.width - 0.5) * MAP_SIZE, ((event.clientY - rect.top) / rect.height - 0.5) * MAP_SIZE));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!onPick) return;
    const step = event.shiftKey ? KEY_STEP * 3 : KEY_STEP;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    onPick(stepLanding(points, landing ?? placeLanding(points, world.places[0]!), move[0], move[1]));
  };

  return (
    <div
      role={onPick ? "application" : "img"}
      aria-roledescription="map"
      aria-label={label}
      aria-describedby={describedBy}
      tabIndex={onPick ? 0 : undefined}
      onClick={pickAt}
      onKeyDown={onKeyDown}
      style={MAP_SEA}
      className={cx(styles.map, onPick && styles.picking, className)}
    >
      <div aria-hidden="true" className={cx(styles.mapLayer, "size-full")}>
        <IslandPicture />
        {safe && safe.radius > 0 ? <span className={styles.mapSafe} style={circleStyle(safe)} /> : null}
        {next && next.radius > 0 ? <span className={styles.mapNext} style={circleStyle(next)} /> : null}
        {cars.map((car) => (
          <span key={car.id} className={styles.mapCar} data-wrecked={car.wrecked || undefined} style={{ ...pointStyle(car.x, car.z), rotate: `${car.degrees}deg` }}>
            <MapCarGlyph />
          </span>
        ))}
        {world.places.map((place) => (
          <span key={place.id} data-place={place.id} className={styles.place} style={pointStyle(place.centre.x / 1000, place.centre.z / 1000)}>
            {place.name}
          </span>
        ))}
        {landing ? (
          // Keyed by where it is, so it drops in again at each pick.
          <svg key={landing.index} viewBox="0 0 24 32" focusable="false" className={styles.pin} style={pointStyle(landing.x, landing.z)}>
            <path d="M12 30c-1-3.4-9.5-11-9.5-17.5a9.5 9.5 0 0 1 19 0C21.5 19 13 26.6 12 30Z" fill="currentColor" stroke="var(--color-ink)" strokeWidth="2.5" strokeLinejoin="round" />
            <circle cx="12" cy="12.5" r="3.4" fill="var(--color-ink)" />
          </svg>
        ) : null}
        {you ? (
          <span className={styles.mapYou} style={{ ...pointStyle(you.x, you.z), rotate: `${pointerDegrees(you.yaw)}deg` }}>
            <ArrowGlyph className="size-full" />
          </span>
        ) : null}
      </div>
    </div>
  );
}
