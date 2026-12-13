/**
 * Runtime configuration injected by the container entrypoint as
 * `window.__VICDASH_ENV__` (see `docker/config.js.template`). Development uses
 * the empty object from `public/config.js` and falls back to the Vite env vars.
 *
 * The Grafana token is intentionally absent: the container's nginx proxy adds
 * it server-side so it never reaches the browser bundle.
 */
export interface VicdashRuntimeEnv {
  HA_TOKEN?: string;
  GRAFANA_TOKEN?: string;
  GRAFANA_PROXY_BASE?: string;
  HA_PROXY_BASE?: string;
}

declare global {
  interface Window {
    __VICDASH_ENV__?: VicdashRuntimeEnv;
  }
}

export function runtimeEnv(): VicdashRuntimeEnv {
  return window.__VICDASH_ENV__ ?? {};
}
