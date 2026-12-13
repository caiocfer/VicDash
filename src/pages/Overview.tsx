import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { keyframes } from '@emotion/react';
import { useQuery } from '@tanstack/react-query';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import CardHeader from '@mui/material/CardHeader';
import Divider from '@mui/material/Divider';
import Typography from '@mui/material/Typography';
import LinearProgress from '@mui/material/LinearProgress';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import {
  Activity,
  Box as BoxIcon,
  Gauge,
  Home,
  Lightbulb,
  Power,
  RefreshCw,
  Thermometer,
  Tv,
  Wind,
} from 'lucide-react';

import { grafanaClient } from '../services/grafanaClient';
import { haClient } from '../services/haClient';
import {
  ACTIVE_STATES,
  UNAVAILABLE_STATES,
  friendlyName,
  groupByRoom,
  isShownOnHaTab,
  stateText,
} from '../services/haHelpers';
import { loadPreferences } from '../services/haPreferences';
import ConnectionBadge from '../components/ConnectionBadge';
import type {
  GrafanaDataFrames,
  GrafanaQueryModel,
  GrafanaTimeRange,
} from '../types/grafana';
import type { HaEntity } from '../types/homeAssistant';

const DAY = 86_400;
const HOUR = 3_600;
const MINUTE = 60;
const BYTES_PER_GB = 1024 ** 3;
const REFRESH_INTERVAL_MS = 60_000;

const spin = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
`;

/** Extracted series data from a single Grafana data frame. */
interface ExtractedSeries {
  /** Label set attached to the value field (Prometheus labels). */
  labels: Record<string, string>;
  /** Most recent value, or null when the frame has no numeric value column. */
  lastValue: number | null;
  /** All values in the column (chronological). */
  values: number[];
}

/**
 * Pull the value column + labels out of a Grafana frame.
 *
 * Grafana returns frames as columnar arrays where the first column is `Time`
 * and the last numeric column holds the series values. Labels live on the value
 * field's schema (they are NOT part of the row values), so label-only metrics
 * such as `node_uname_info` carry their data entirely in `labels` with a value
 * of 1. We rely on the value column length, not `schema.length` (which the
 * backend reports as 0 for constant/label series).
 */
function extractSeries(frame: GrafanaDataFrames | undefined): ExtractedSeries {
  if (!frame?.schema?.fields?.length) {
    return { labels: {}, lastValue: null, values: [] };
  }
  const fields = frame.schema.fields;
  const valueIdx = fields.findIndex(
    (f) => f.type === 'number' || f.type === 'double',
  );
  if (valueIdx === -1) return { labels: {}, lastValue: null, values: [] };

  const valueField = fields[valueIdx];
  const values = (frame.data.values[valueIdx] as number[]) ?? [];
  return {
    labels: valueField.labels ?? {},
    lastValue: values.length ? values[values.length - 1] : null,
    values,
  };
}

/** Format a duration in seconds as "Xd Yh Zm". */
function formatUptime(totalSeconds: number): string {
  const secs = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(secs / DAY);
  const hours = Math.floor((secs % DAY) / HOUR);
  const minutes = Math.floor((secs % HOUR) / MINUTE);
  const parts: string[] = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}m`);
  return parts.join(' ') || '< 1m';
}

/** Format a byte count as GB (2 decimals). */
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return '—';
  return (bytes / BYTES_PER_GB).toFixed(2);
}

/** A simple labeled "key → value" row used across the summary cards. */
function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <Box
      sx={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 2,
        py: 0.75,
      }}
    >
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography
        variant="body1"
        color="text.primary"
        sx={{ textAlign: 'right', fontWeight: 600, wordBreak: 'break-word' }}
      >
        {value}
      </Typography>
    </Box>
  );
}

/** Line icon element for an entity's domain (used by the Quick Status tiles). */
function domainIcon(domain: string): ReactNode {
  const Element =
    domain === 'switch'
      ? Power
      : domain === 'climate'
        ? Thermometer
        : domain === 'binary_sensor'
          ? Activity
          : domain === 'sensor'
            ? Gauge
            : domain === 'media_player'
              ? Tv
              : domain === 'fan'
                ? Wind
                : BoxIcon;
  return <Element size={16} />;
}

/** Shared tonal background for the compact Quick Status tiles. */
const QUICK_TILE_BG = {
  display: 'flex' as const,
  alignItems: 'center',
  gap: 1.25,
  bgcolor: 'surface.variant',
  borderRadius: 2,
  px: 1.5,
  py: 1,
  minWidth: 0,
};

/**
 * Compact room tile: house icon (glowing while any light in the room is on),
 * room name + status line, and a bulb that lights up while the room is lit.
 */
function RoomTile({
  room,
  subtitle,
  lit,
}: {
  room: string;
  subtitle: string;
  lit: boolean;
}) {
  return (
    <Box sx={QUICK_TILE_BG}>
      <Box
        sx={{
          width: 30,
          height: 30,
          borderRadius: '50%',
          flex: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          bgcolor: lit ? 'primary.main' : 'surface.default',
          color: lit ? 'primary.contrastText' : 'text.secondary',
          boxShadow: lit ? '0 0 14px -6px #cba6f7' : 'none',
          transition:
            'background-color 200ms ease, color 200ms ease, box-shadow 200ms ease',
        }}
      >
        <Home size={16} />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" noWrap sx={{ fontWeight: 700 }}>
          {room}
        </Typography>
        <Typography variant="caption" color="text.secondary" noWrap>
          {subtitle}
        </Typography>
      </Box>
      <Box
        sx={{
          width: 24,
          height: 24,
          borderRadius: '50%',
          flex: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: lit ? 'primary.main' : 'text.disabled',
          bgcolor: lit ? 'rgba(203, 166, 247, 0.14)' : 'transparent',
        }}
      >
        <Lightbulb size={15} />
      </Box>
    </Box>
  );
}

/** Compact tile for a single active device: icon + name + state text. */
function ActiveTile({ entity }: { entity: HaEntity }) {
  const domain = entity.entity_id.split('.')[0];
  return (
    <Box sx={QUICK_TILE_BG}>
      <Box
        sx={{
          width: 30,
          height: 30,
          borderRadius: '50%',
          flex: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          bgcolor: 'primary.main',
          color: 'primary.contrastText',
          boxShadow: '0 0 14px -6px #cba6f7',
        }}
      >
        {domainIcon(domain)}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" noWrap sx={{ fontWeight: 700 }}>
          {friendlyName(entity)}
        </Typography>
        <Typography variant="caption" color="text.secondary" noWrap>
          {stateText(entity)}
        </Typography>
      </Box>
    </Box>
  );
}

export default function Overview() {
  const unameQueries = useMemo<GrafanaQueryModel[]>(
    () => [{ refId: 'A', query: 'node_uname_info' }],
    [],
  );
  const cpuQueries = useMemo<GrafanaQueryModel[]>(
    () => [{ refId: 'B', query: 'count(count(node_cpu_seconds_total) by (cpu))' }],
    [],
  );
  const gpuQueries = useMemo<GrafanaQueryModel[]>(
    () => [{ refId: 'C', query: 'gpu_memory_total_bytes' }],
    [],
  );
  const uptimeQueries = useMemo<GrafanaQueryModel[]>(
    () => [{ refId: 'D', query: 'node_boot_time_seconds' }],
    [],
  );

  // GPU snapshot live values use a short window so their last sample is current
  // (long windows step-lag by ~40 min, see docs/GPU-dashboard-triage.md).
  const gpuLiveRange = (): GrafanaTimeRange => {
    const to = Date.now();
    return { from: to - MINUTE * 15 * 1000, to };
  };

  const gpuMemoryQueries = useMemo<GrafanaQueryModel[]>(
    () => [{ refId: 'E', query: 'gpu_memory_usage_bytes' }],
    [],
  );
  const gpuTempQueries = useMemo<GrafanaQueryModel[]>(
    () => [{ refId: 'F', query: 'gpu_temperature_celsius' }],
    [],
  );

  // Sliding window: regenerated on every fetch (auto or manual), so each
  // refresh queries up to "now" again instead of the mount-time end point.
  const getCurrentRange = (): GrafanaTimeRange => {
    const to = Date.now();
    return { from: to - DAY * 2 * 1000, to };
  };

  const unameQuery = useQuery({
    queryKey: ['overview', 'uname'],
    queryFn: () => grafanaClient.query(unameQueries, getCurrentRange()),
    refetchInterval: REFRESH_INTERVAL_MS,
  });

  const cpuQuery = useQuery({
    queryKey: ['overview', 'cpu'],
    queryFn: () => grafanaClient.query(cpuQueries, getCurrentRange()),
    refetchInterval: REFRESH_INTERVAL_MS,
  });

  const gpuQuery = useQuery({
    queryKey: ['overview', 'gpu'],
    queryFn: () => grafanaClient.query(gpuQueries, getCurrentRange()),
    refetchInterval: REFRESH_INTERVAL_MS,
  });

  const uptimeQuery = useQuery({
    queryKey: ['overview', 'uptime'],
    queryFn: () => grafanaClient.query(uptimeQueries, getCurrentRange()),
    refetchInterval: REFRESH_INTERVAL_MS,
  });

  const gpuMemoryQuery = useQuery({
    queryKey: ['overview', 'gpuMemory'],
    queryFn: () => grafanaClient.query(gpuMemoryQueries, gpuLiveRange()),
    refetchInterval: REFRESH_INTERVAL_MS,
  });

  const gpuTempQuery = useQuery({
    queryKey: ['overview', 'gpuTemp'],
    queryFn: () => grafanaClient.query(gpuTempQueries, gpuLiveRange()),
    refetchInterval: REFRESH_INTERVAL_MS,
  });

  // Home Assistant: entities that are currently "on" (including binary
  // sensors) for the Quick Status card — limited to what the HA tab itself
  // displays (hidden domains / Nextcloud / hidden sensors excluded).
  const haStatesQuery = useQuery({
    queryKey: ['overview', 'ha', 'states'],
    queryFn: () => haClient.states(),
    refetchInterval: REFRESH_INTERVAL_MS,
  });

  // Room (area) mapping used to summarize lights per room in Quick Status.
  // Shared cache with the HA tab (same query key); registries change rarely.
  const registriesQuery = useQuery({
    queryKey: ['ha', 'rooms'],
    queryFn: () => haClient.rooms(),
    staleTime: Infinity,
  });

  const [haPrefs, setHaPrefs] = useState(() => loadPreferences());

  const activeHaEntities = useMemo(
    () =>
      (haStatesQuery.data ?? [])
        .filter(
          (e) =>
            !UNAVAILABLE_STATES.has(e.state) &&
            ACTIVE_STATES.has(e.state) &&
            isShownOnHaTab(e, haPrefs),
        )
        .sort((a, b) => friendlyName(a).localeCompare(friendlyName(b))),
    [haStatesQuery.data, haPrefs],
  );

  // Lights summarized per room (HA areas) in Quick Status. Only rooms with at
  // least one light currently on are listed; the bulb glows exactly then.
  // Honoring the settings toggles: the section can be switched off entirely.
  const roomTiles = useMemo(() => {
    const allLights = (haStatesQuery.data ?? []).filter(
      (e) => e.entity_id.startsWith('light.') && isShownOnHaTab(e, haPrefs),
    );
    return groupByRoom(allLights, registriesQuery.data)
      .map(({ room, entities }) => ({
        room,
        onCount: entities.filter(
          (e) => ACTIVE_STATES.has(e.state) && !UNAVAILABLE_STATES.has(e.state),
        ).length,
      }))
      .filter((r) => r.onCount > 0);
  }, [haStatesQuery.data, registriesQuery.data, haPrefs]);

  /** Room temperature, e.g. "24°", when a temperature sensor lives in the area. */
  const roomTemperature = (room: string): string | undefined => {
    const rooms = registriesQuery.data;
    for (const e of haStatesQuery.data ?? []) {
      if (rooms?.entityArea[e.entity_id] !== room) continue;
      const unit =
        typeof e.attributes.unit_of_measurement === 'string'
          ? e.attributes.unit_of_measurement.trim()
          : '';
      if (
        /(°|º)?\s*[cCfF]$/.test(unit) &&
        !UNAVAILABLE_STATES.has(e.state) &&
        Number.isFinite(Number(e.state))
      ) {
        return `${Number(e.state).toFixed(0)}°`;
      }
    }
    return undefined;
  };

  // Keep preferences in sync if they change while this page is mounted.
  useEffect(() => {
    const onStorage = () => setHaPrefs(loadPreferences());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Extract structured values from the first returned frame.
  const unameInfo = (() => {
    const s = extractSeries(unameQuery.data?.results?.A?.frames?.[0]);
    return {
      hostname: s.labels.nodename ?? '—',
      os: s.labels.sysname ?? '—',
      kernel: s.labels.release ?? '—',
      arch: s.labels.machine ?? '—',
    };
  })();

  const cpuCores = extractSeries(cpuQuery.data?.results?.B?.frames?.[0]).lastValue;

  const gpuInfo = (() => {
    const s = extractSeries(gpuQuery.data?.results?.C?.frames?.[0]);
    return {
      name: s.labels.gpu_name ?? 'Unknown GPU',
      vramGb: s.lastValue !== null ? formatBytes(s.lastValue) : null,
    };
  })();

  // Boot epoch is a constant series, so its last value is always correct even
// when the query step lags the present (2-day ranges sample every ~40 min).
// Uptime = now - boot, which therefore tracks reality on every refresh.
  const bootSeconds = extractSeries(uptimeQuery.data?.results?.D?.frames?.[0]).lastValue;
  const uptimeSeconds = bootSeconds !== null ? Date.now() / 1000 - bootSeconds : null;

  const gpuMemoryGb = (() => {
    const v = extractSeries(gpuMemoryQuery.data?.results?.E?.frames?.[0]).lastValue;
    return v !== null ? formatBytes(v) : null;
  })();
  const gpuTemp = extractSeries(gpuTempQuery.data?.results?.F?.frames?.[0]).lastValue;

  const loading =
    unameQuery.isLoading ||
    cpuQuery.isLoading ||
    gpuQuery.isLoading ||
    uptimeQuery.isLoading ||
    gpuMemoryQuery.isLoading ||
    gpuTempQuery.isLoading ||
    haStatesQuery.isLoading;
  const refreshing =
    (unameQuery.isFetching ||
      cpuQuery.isFetching ||
      gpuQuery.isFetching ||
      uptimeQuery.isFetching ||
      gpuMemoryQuery.isFetching ||
      gpuTempQuery.isFetching ||
      haStatesQuery.isFetching) &&
    !loading;
  const error =
    unameQuery.error ??
    cpuQuery.error ??
    gpuQuery.error ??
    uptimeQuery.error ??
    gpuMemoryQuery.error ??
    gpuTempQuery.error ??
    haStatesQuery.error;

  const lastUpdated = Math.max(
    unameQuery.dataUpdatedAt,
    cpuQuery.dataUpdatedAt,
    gpuQuery.dataUpdatedAt,
    uptimeQuery.dataUpdatedAt,
    gpuMemoryQuery.dataUpdatedAt,
    gpuTempQuery.dataUpdatedAt,
    haStatesQuery.dataUpdatedAt,
  );

  const handleRefresh = () => {
    void unameQuery.refetch();
    void cpuQuery.refetch();
    void gpuQuery.refetch();
    void uptimeQuery.refetch();
    void gpuMemoryQuery.refetch();
    void gpuTempQuery.refetch();
    void haStatesQuery.refetch();
    void registriesQuery.refetch();
  };

  return (
    <Box sx={{ p: { xs: 2, md: 4 } }}>
      <Box
        sx={{
          mb: 3,
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 2,
          flexWrap: 'wrap',
        }}
      >
        <Box>
          <Typography variant="h4" color="text.primary" gutterBottom>
            Overview
          </Typography>
          <Typography variant="body1" color="text.secondary">
            Host, GPU &amp; Home Assistant status at a glance.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 0.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <ConnectionBadge status={unameQuery.status} refreshing={refreshing} />
            <Tooltip title="Refresh data">
              <IconButton
                aria-label="Refresh data"
                onClick={handleRefresh}
                sx={{ color: 'text.secondary' }}
              >
                <Box
                  sx={{
                    display: 'flex',
                    animation: refreshing
                      ? `${spin} 0.9s linear infinite`
                      : undefined,
                  }}
                >
                  <RefreshCw size={20} />
                </Box>
              </IconButton>
            </Tooltip>
          </Box>
          <Typography variant="caption" color="text.secondary" sx={{ mr: 0.5 }}>
            Updated {lastUpdated ? new Date(lastUpdated).toLocaleTimeString() : '—'}
          </Typography>
        </Box>
      </Box>

      {loading && <LinearProgress />}
      {error && (
        <Card sx={{ mb: 3 }}>
          <CardContent>
            <Typography variant="body1" color="error.main">
              Unable to fetch metrics.
            </Typography>
            {error instanceof Error && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {error.message}
              </Typography>
            )}
          </CardContent>
        </Card>
      )}

      <Box
        sx={{
          display: 'grid',
          gap: 3,
          gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
        }}
      >
        {/* System Summary Card */}
        <Card>
          <CardHeader
            title="System Summary"
            titleTypographyProps={{ variant: 'h6' }}
            sx={{ pb: 0 }}
          />
          <Divider />
          <CardContent>
            <InfoRow label="Hostname" value={unameInfo.hostname} />
            <InfoRow label="Operating System" value={unameInfo.os} />
            <InfoRow label="Kernel" value={unameInfo.kernel} />
            <InfoRow label="Architecture" value={unameInfo.arch} />
            <InfoRow
              label="CPU Threads"
              value={cpuCores !== null ? `${cpuCores} threads` : '—'}
            />
            <InfoRow
              label="Uptime"
              value={uptimeSeconds !== null ? formatUptime(uptimeSeconds) : '—'}
            />
          </CardContent>
        </Card>

        {/* GPU Snapshot Card */}
        <Card>
          <CardHeader
            title="GPU Snapshot"
            titleTypographyProps={{ variant: 'h6' }}
            sx={{ pb: 0 }}
          />
          <Divider />
          <CardContent>
            <InfoRow label="Model" value={gpuInfo.name} />
            <InfoRow
              label="Total VRAM"
              value={gpuInfo.vramGb !== null ? `${gpuInfo.vramGb} GB` : '—'}
            />
            <InfoRow
              label="GPU Memory Usage"
              value={gpuMemoryGb !== null ? `${gpuMemoryGb} GB` : '—'}
            />
            <InfoRow
              label="GPU Temperature"
              value={gpuTemp !== null ? `${gpuTemp.toFixed(0)}°C` : '—'}
            />
          </CardContent>
        </Card>

        {/* Home Assistant Quick Status — devices currently on (incl. binary sensors) */}
        <Card sx={{ gridColumn: { xs: 'span 1', sm: 'span 2' } }}>
          <CardHeader
            title="Home Assistant Quick Status"
            titleTypographyProps={{ variant: 'h6' }}
            subheader={
              haStatesQuery.isLoading
                ? undefined
                : `${activeHaEntities.length} ${
                    activeHaEntities.length === 1 ? 'device' : 'devices'
                  } on`
            }
            sx={{ pb: 0 }}
          />
          <Divider />
          <CardContent>
            {haStatesQuery.isLoading ? (
              <LinearProgress />
            ) : activeHaEntities.length === 0 ? (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, py: 1 }}>
                <Home size={20} color="#fab387" />
                <Typography variant="body1" color="text.secondary">
                  Nothing is on right now.
                </Typography>
              </Box>
            ) : (
              <Box
                sx={{
                  display: 'grid',
                  gap: 1,
                  gridTemplateColumns: {
                    xs: '1fr',
                    sm: 'repeat(auto-fill, minmax(190px, 1fr))',
                  },
                }}
              >
                {roomTiles.map((t) => (
                  <RoomTile
                    key={t.room}
                    room={t.room}
                    lit
                    subtitle={
                      [
                        roomTemperature(t.room),
                        `${t.onCount} ${t.onCount === 1 ? 'light' : 'lights'} on`,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'on'
                    }
                  />
                ))}
                {activeHaEntities
                  .filter((e) => !e.entity_id.startsWith('light.'))
                  .map((e) => (
                    <ActiveTile key={e.entity_id} entity={e} />
                  ))}
              </Box>
            )}
          </CardContent>
        </Card>
      </Box>
    </Box>
  );
}
