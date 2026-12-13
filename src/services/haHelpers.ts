import type { HaEntity, HaRooms } from '../types/homeAssistant';
import {
  isDomainVisible,
  isEntityVisible,
  type HaPreferences,
} from './haPreferences';

/**
 * Bucket name for entities whose device has no area assigned in the HA area
 * registry. Always sorted last when grouping by room.
 */
export const UNASSIGNED_ROOM = 'Unassigned';

/**
 * Resolve the room (area name) an entity belongs to, or null when its device
 * has no area in the HA registries.
 */
export function roomNameFor(
  entity: { entity_id: string } | string,
  rooms?: HaRooms,
): string | null {
  const entityId = typeof entity === 'string' ? entity : entity.entity_id;
  return rooms?.entityArea[entityId] ?? null;
}

/**
 * Group entities by room (HA areas). Entities without an assigned area fall
 * into a final `UNASSIGNED_ROOM` bucket. Named rooms sort alphabetically;
 * the unassigned bucket always comes last.
 */
export function groupByRoom<T extends { entity_id: string }>(
  entities: T[],
  rooms?: HaRooms,
): Array<{ room: string; entities: T[] }> {
  const byRoom = new Map<string, T[]>();
  for (const e of entities) {
    const room = roomNameFor(e, rooms) ?? UNASSIGNED_ROOM;
    const arr = byRoom.get(room);
    if (arr) arr.push(e);
    else byRoom.set(room, [e]);
  }
  return [...byRoom.entries()]
    .sort(([a], [b]) => {
      const aUnassigned = a === UNASSIGNED_ROOM ? 1 : 0;
      const bUnassigned = b === UNASSIGNED_ROOM ? 1 : 0;
      if (aUnassigned !== bUnassigned) return aUnassigned - bUnassigned;
      return a.localeCompare(b);
    })
    .map(([room, groupEntities]) => ({ room, entities: groupEntities }));
}

/**
 * Domains allowed through to the dashboard besides lights, sensors and binary
 * sensors. Everything not listed here is hidden (no "Other" bucket).
 */
export const DOMAIN_ORDER = [
  'light',
  'switch',
  'fan',
  'climate',
  'media_player',
  'cover',
  'lock',
  'script',
  'input_boolean',
  'number',
  'select',
  'button',
  'vacuum',
  'humidifier',
  'water_heater',
] as const;

/** Domains intentionally hidden from the dashboard (never rendered). */
export const HIDDEN_DOMAINS = new Set([
  'person',
  'device_tracker',
  'notify',
  'todo',
  'automation',
  'scene',
  'update',
]);

/**
 * True when an entity is actually rendered somewhere on the Home Assistant
 * page (area cards honoring the settings toggles, or the AC / Pi-hole panels).
 * The Overview quick status uses this so it only reports what the HA tab shows.
 */
export function isShownOnHaTab(e: HaEntity, prefs: HaPreferences): boolean {
  const domain = e.entity_id.split('.')[0] ?? '';
  if (isNextcloud(e) || HIDDEN_DOMAINS.has(domain)) return false;
  // AC and Pi-hole entities get their own panels regardless of their domain.
  if (isAirConditioner(e) || isPihole(e)) return true;
  if (domain === 'light' || domain === 'binary_sensor') {
    // Whole-section and per-entity toggles from the settings page.
    return isDomainVisible(prefs, domain) && isEntityVisible(prefs, e.entity_id);
  }
  if (domain === 'sensor') return isEntityVisible(prefs, e.entity_id);
  return (DOMAIN_ORDER as readonly string[]).includes(domain);
}

/** States counted as "active" for the quick status / summary views. */
export const ACTIVE_STATES = new Set([
  'on',
  'open',
  'playing',
  'home',
  'unlocked',
  'heating',
  'cooling',
  'heat',
  'cool',
  'auto',
  'cleaning',
  'streaming',
  'charging',
]);

export const UNAVAILABLE_STATES = new Set(['unavailable', 'unknown']);

/** Friendly display name, falling back to the raw entity_id. */
export const friendlyName = (e: HaEntity): string =>
  typeof e.attributes.friendly_name === 'string' && e.attributes.friendly_name
    ? e.attributes.friendly_name
    : e.entity_id;

/**
 * Matches air-conditioner entities by name: "ar-condicionado" / "ar
 * condicionado" / "air condition(er)" / the AC acronym. Checks both the
 * friendly name and the entity_id (e.g. `ar_condicionado_power`).
 */
export const isAirConditioner = (e: HaEntity): boolean =>
  /ar[\s-]?condicionado|air[\s-]?condition|a\.c\.|(^|[\s_-])ac([\s_-]|$)/i.test(
    `${e.entity_id} ${friendlyName(e)}`,
  );

/**
 * Matches Pi-hole entities by name: "pi-hole" / "pi_hole" / "pihole"
 * in either the entity_id or the friendly name.
 */
export const isPihole = (e: HaEntity): boolean =>
  /pi[\s_-]?hole|pihole/i.test(`${e.entity_id} ${friendlyName(e)}`);

/**
 * Matches Nextcloud entities (dropped from the dashboard for now).
 * Everything from the discovery is named `nextcloud_*`.
 */
export const isNextcloud = (e: HaEntity): boolean =>
  /nextcloud/i.test(`${e.entity_id} ${friendlyName(e)}`);

/** Rich state text with units / brightness / temperature where available. */
export function stateText(e: HaEntity): string {
  const domain = e.entity_id.split('.')[0];
  if (domain === 'sensor' && typeof e.attributes.unit_of_measurement === 'string') {
    const unit = e.attributes.unit_of_measurement;
    // Wh reads poorly at thousands — scale to kWh.
    if (/^wh$/i.test(unit.trim()) && e.state !== 'unavailable' && Number.isFinite(Number(e.state))) {
      const kwh = Number(e.state) / 1000;
      const rounded = Math.round(kwh * 100) / 100;
      return `${rounded} kWh`;
    }
    return `${e.state} ${unit}`;
  }
  if (domain === 'climate' && e.attributes.current_temperature != null) {
    const cur = Number(e.attributes.current_temperature);
    const tgt = e.attributes.temperature != null ? Number(e.attributes.temperature) : null;
    return tgt !== null && Number.isFinite(tgt)
      ? `${e.state} · ${cur.toFixed(1)}°C → ${tgt.toFixed(1)}°C`
      : `${e.state} · ${cur.toFixed(1)}°C`;
  }
  if (domain === 'light' && e.attributes.brightness != null) {
    const pct = Math.round((Number(e.attributes.brightness) / 255) * 100);
    return `${e.state} · ${pct}%`;
  }
  if (
    domain === 'media_player' &&
    typeof e.attributes.media_title === 'string' &&
    e.attributes.media_title
  ) {
    return `${e.state} · ${e.attributes.media_title}`;
  }
  return e.state;
}