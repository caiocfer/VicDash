import type {
  HaEntity,
  HaServerConfig,
  HaArea,
  HaDevice,
  HaRegistryEntity,
  HaRooms,
} from '../types/homeAssistant';

/**
 * Runtime configuration for the Home Assistant client, read from Vite env vars
 * (prefixed with `VITE_` so they are safely bundled into the client):
 *
 *   VITE_HA_URL         - upstream Home Assistant base URL. In dev the Vite
 *                         dev server proxies `/vicdash-ha` to this URL
 *                         (see vite.config.ts).
 *   VITE_HA_TOKEN       - long-lived access token. Create one in Home
 *                         Assistant: Profile > Security > Long-lived access
 *                         tokens. Read-only: this dashboard never calls
 *                         services, so a token without write rights is fine.
 *   VITE_HA_PROXY_BASE  - base path the client calls. Defaults to the
 *                         same-origin `/vicdash-ha` (works with the dev
 *                         proxy). Set to an absolute URL only if your
 *                         production web server already proxies the API.
 */
export interface HaClientConfig {
  baseUrl: string;
  token: string;
}

export function loadHaConfig(): HaClientConfig {
  const baseUrl = (import.meta.env.VITE_HA_PROXY_BASE ?? '/vicdash-ha').replace(/\/$/, '');
  const token = import.meta.env.VITE_HA_TOKEN ?? '';
  return { baseUrl, token };
}

/**
 * Client for the Home Assistant REST API.
 * Read-only everywhere except the dashboard controls: `callService` is the
 * only mutating method and is used solely for `light.*`, `climate.*` and
 * `switch.*` (AC panel) services.
 */
export class HaClient {
  private readonly options: HaClientConfig;

  constructor(config: HaClientConfig = loadHaConfig()) {
    this.options = config;
  }

  /** All entity states: `GET /api/states`. */
  async states(): Promise<HaEntity[]> {
    const res = await fetch(`${this.options.baseUrl}/api/states`, {
      method: 'GET',
      headers: this.authHeaders(),
    });
    if (!res.ok) {
      throw new HaApiError(res.status, `Home Assistant states failed (${res.status})`);
    }
    return (await res.json()) as HaEntity[];
  }

  /** Server info: `GET /api/config`. */
  async config(): Promise<HaServerConfig> {
    const res = await fetch(`${this.options.baseUrl}/api/config`, {
      method: 'GET',
      headers: this.authHeaders(),
    });
    if (!res.ok) {
      throw new HaApiError(res.status, `Home Assistant config failed (${res.status})`);
    }
    return (await res.json()) as HaServerConfig;
  }

  /**
   * Call a Home Assistant service — used ONLY for the dashboard controls:
   * lights (`light.turn_on` / `light.turn_off`, brightness via
   * `brightness_pct`) and the air-conditioner panel (`climate.set_*`,
   * `switch.turn_on` / `switch.turn_off`). Everything else stays read-only.
   *
   * The allowed domains are enforced here (not just in the UI) so a stray
   * caller can never mutate other entity kinds in HA.
   */
  private static readonly WRITABLE_DOMAINS = new Set(['light', 'climate', 'switch']);

  async callService(
    domain: string,
    service: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    if (!HaClient.WRITABLE_DOMAINS.has(domain)) {
      throw new HaApiError(
        403,
        `Refusing to call service for domain "${domain}" — only light, climate and switch are writable.`,
      );
    }
    const res = await fetch(`${this.options.baseUrl}/api/services/${domain}/${service}`, {
      method: 'POST',
      headers: this.authHeaders('application/json'),
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new HaApiError(
        res.status,
        `Home Assistant service call failed (${res.status})${detail ? `: ${detail}` : ''}`,
      );
    }
  }

  private authHeaders(contentType?: string): Record<string, string> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.options.token) {
      headers.Authorization = `Bearer ${this.options.token}`;
    }
    if (contentType) {
      headers['Content-Type'] = contentType;
    }
    return headers;
  }

  /** Registry lists fetched over the WebSocket API (see `rooms()`). */
  private static readonly REGISTRY_COMMANDS = [
    'config/area_registry/list',
    'config/device_registry/list',
    'config/entity_registry/list',
  ] as const;

  /**
   * Resolve the room (area) each entity belongs to.
   *
   * Modern HA (2026.x) only exposes the area/device/entity registries through
   * the WebSocket API registry commands (they are NOT available via REST
   * anymore - those endpoints return 404). We open one short-lived
   * authenticated socket, fetch the three lists, and close it. Registries
   * change rarely, so callers should cache this with `staleTime: Infinity`.
   */
  async rooms(): Promise<HaRooms> {
    const wsUrl = `${this.options.baseUrl.replace(/^http/, 'ws')}/api/websocket`;
    const { areas, devices, entities } = await this.fetchRegistries(wsUrl);

    const areaNameById: Record<string, string> = {};
    for (const a of areas) areaNameById[a.area_id] = a.name;

    const deviceToArea: Record<string, string> = {};
    for (const d of devices) {
      if (typeof d.area_id === 'string' && d.area_id) deviceToArea[d.id] = d.area_id;
    }

    const entityArea: Record<string, string> = {};
    for (const e of entities) {
      const areaId =
        typeof e.device_id === 'string' && e.device_id
          ? deviceToArea[e.device_id]
          : undefined;
      const name = areaId ? areaNameById[areaId] : undefined;
      if (name) entityArea[e.entity_id] = name;
    }

    return { areaNameById, entityArea };
  }

  /**
   * Authenticate over the HA WebSocket API and fetch the three registry JSON
   * lists. Resolves once every requested command has answered (or rejects on
   * auth failure, network error, or a 15s timeout).
   */
  private fetchRegistries(
    wsUrl: string,
  ): Promise<{ areas: HaArea[]; devices: HaDevice[]; entities: HaRegistryEntity[] }> {
    return new Promise((resolve, reject) => {
      let socket: WebSocket | undefined;
      const timeout = window.setTimeout(() => {
        socket?.close();
        reject(new HaApiError(0, 'Home Assistant registry lookup timed out.'));
      }, 15_000);

      let settled = false;
      const settle = (fire: () => void) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        socket?.close();
        fire();
      };
      const fail = (message: string) =>
        settle(() => reject(new HaApiError(0, message)));

      const pending = new Map<number, (typeof HaClient.REGISTRY_COMMANDS)[number]>();
      const results = new Map<string, unknown>();

      try {
        socket = new WebSocket(wsUrl);
      } catch (e) {
        fail(`Unable to open the Home Assistant WebSocket: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }

      socket.onopen = () => {
        socket?.send(JSON.stringify({ type: 'auth', access_token: this.options.token }));
      };

      socket.onerror = () =>
        fail('Home Assistant WebSocket error while reading registries.');

      socket.onclose = () => {
        if (!settled) fail('Home Assistant WebSocket closed while reading registries.');
      };

      socket.onmessage = (event) => {
        let msg: {
          type?: unknown;
          id?: unknown;
          success?: unknown;
          result?: unknown;
        };
        try {
          msg = JSON.parse(String(event.data)) as typeof msg;
        } catch {
          return;
        }

        if (msg.type === 'auth_invalid') {
          fail('Home Assistant rejected the token while reading registries.');
          return;
        }
        if (msg.type === 'auth_ok') {
          let commandId = 1;
          for (const cmdType of HaClient.REGISTRY_COMMANDS) {
            pending.set(commandId, cmdType);
            socket?.send(JSON.stringify({ id: commandId, type: cmdType }));
            commandId += 1;
          }
          return;
        }
        if (msg.type === 'result' && typeof msg.id === 'number') {
          const cmdType = pending.get(msg.id);
          if (!cmdType) return;
          pending.delete(msg.id);
          if (msg.success !== true) {
            fail(`Home Assistant registry command \`${cmdType}\` failed.`);
            return;
          }
          results.set(cmdType, msg.result);
          if (pending.size === 0) {
            const toArray = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
            settle(() =>
              resolve({
                areas: toArray<HaArea>(results.get('config/area_registry/list')),
                devices: toArray<HaDevice>(results.get('config/device_registry/list')),
                entities: toArray<HaRegistryEntity>(results.get('config/entity_registry/list')),
              }),
            );
          }
        }
      };
    });
  }
}

/** Error thrown for non-2xx Home Assistant responses. */
export class HaApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'HaApiError';
    this.status = status;
  }
}

/** Shared singleton backed by the Vite-provided environment configuration. */
export const haClient = new HaClient();