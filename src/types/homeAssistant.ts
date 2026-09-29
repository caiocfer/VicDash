/** One entity's state from `GET /api/states`. */
export interface HaEntity {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
  last_changed: string;
  last_updated: string;
}

/** Server info from `GET /api/config`. */
export interface HaServerConfig {
  location_name?: string;
  version?: string;
  [key: string]: unknown;
}

/** Area registry entry from `config/area_registry/list` (WebSocket). */
export interface HaArea {
  area_id: string;
  name: string;
  [key: string]: unknown;
}

/** Device registry entry — only the fields the dashboard reads. */
export interface HaDevice {
  id: string;
  area_id?: string | null;
  name?: string | null;
  [key: string]: unknown;
}

/** Entity registry entry — only the fields the dashboard reads. */
export interface HaRegistryEntity {
  entity_id: string;
  device_id?: string | null;
  [key: string]: unknown;
}

/**
 * Resolved room mapping derived from the HA registries (entity → area name).
 * Built once via WebSocket (see `HaClient.rooms()`) — registries change
 * rarely, so callers cache this with `staleTime: Infinity`.
 */
export interface HaRooms {
  /** area_id → area name. */
  areaNameById: Readonly<Record<string, string>>;
  /** entity_id → area name, only for entities that resolve to a named area. */
  entityArea: Readonly<Record<string, string>>;
}