import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Divider from '@mui/material/Divider';
import LinearProgress from '@mui/material/LinearProgress';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemText from '@mui/material/ListItemText';
import Switch from '@mui/material/Switch';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import IconButton from '@mui/material/IconButton';
import { Activity, ArrowLeft, Gauge, Lightbulb } from 'lucide-react';
import { Link } from 'react-router-dom';

import { haClient } from '../services/haClient';
import {
  friendlyName,
  isAirConditioner,
  isNextcloud,
  isPihole,
} from '../services/haHelpers';
import {
  isDomainVisible,
  isEntityVisible,
  loadPreferences,
  savePreferences,
  type HaPreferences,
} from '../services/haPreferences';
import type { HaEntity } from '../types/homeAssistant';

const REFRESH_INTERVAL_MS = 60_000;

interface SectionDef {
  domain: string;
  label: string;
  icon: ReactNode;
  entities: HaEntity[];
}

/**
 * Toggle list for one entity kind: section subtitle (visibility counts) plus a
 * switch per entity.
 */
function EntityListCard({
  domain,
  title,
  entities,
  prefs,
  onToggle,
}: {
  domain: string;
  title: string;
  entities: HaEntity[];
  prefs: HaPreferences;
  onToggle: (entityId: string) => void;
}) {
  if (entities.length === 0) return null;
  const enabled = isDomainVisible(prefs, domain);
  const visible = entities.filter((e) => isEntityVisible(prefs, e.entity_id)).length;
  const subtitle = enabled
    ? `${entities.length} ${entities.length === 1 ? 'entity' : 'entities'} · ${visible} visible`
    : 'This section is disabled';
  return (
    <Card sx={{ mb: 3 }}>
      <Box sx={{ px: 2, pt: 1.5 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
          {title}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {subtitle}
        </Typography>
      </Box>
      <Divider sx={{ mt: 1.5 }} />
      <CardContent sx={{ px: 0, py: 0 }}>
        <List dense disablePadding>
          {entities.map((s) => (
            <ListItem
              key={s.entity_id}
              secondaryAction={
                <Switch
                  edge="end"
                  checked={isEntityVisible(prefs, s.entity_id)}
                  onChange={() => onToggle(s.entity_id)}
                  size="small"
                />
              }
              divider
              sx={{ px: 2 }}
            >
              <ListItemText
                primary={friendlyName(s)}
                secondary={s.entity_id}
                primaryTypographyProps={{ fontWeight: 600 }}
                secondaryTypographyProps={{ variant: 'caption' }}
              />
            </ListItem>
          ))}
        </List>
      </CardContent>
    </Card>
  );
}

/**
 * Settings page for the Home Assistant dashboard: toggles which sections
 * (lights / sensors / binary sensors) appear on the main page, plus
 * per-entity visibility for each kind. Preferences are persisted in
 * localStorage.
 */
export default function HomeAssistantSettings() {
  const statesQuery = useQuery({
    queryKey: ['ha', 'states'],
    queryFn: () => haClient.states(),
    refetchInterval: REFRESH_INTERVAL_MS,
  });
  const [prefs, setPrefs] = useState<HaPreferences>(() => loadPreferences());

  const states = statesQuery.data;

  const lights = useMemo(
    () =>
      (states ?? [])
        .filter((e) => e.entity_id.startsWith('light.'))
        .sort((a, b) => friendlyName(a).localeCompare(friendlyName(b))),
    [states],
  );

  const binarySensors = useMemo(
    () =>
      (states ?? [])
        .filter(
          (e) =>
            e.entity_id.startsWith('binary_sensor.') &&
            !isPihole(e) &&
            !isNextcloud(e),
        )
        .sort((a, b) => friendlyName(a).localeCompare(friendlyName(b))),
    [states],
  );

  const sensors = useMemo(
    () =>
      (states ?? [])
        .filter(
          (e: HaEntity) =>
            e.entity_id.startsWith('sensor.') &&
            !isPihole(e) &&
            !isNextcloud(e) &&
            !isAirConditioner(e),
        )
        .sort((a, b) => friendlyName(a).localeCompare(friendlyName(b))),
    [states],
  );

  const sections: SectionDef[] = [
    {
      domain: 'light',
      label: 'Lights',
      icon: <Lightbulb size={18} />,
      entities: lights,
    },
    {
      domain: 'binary_sensor',
      label: 'Binary Sensors',
      icon: <Activity size={18} />,
      entities: binarySensors,
    },
    {
      domain: 'sensor',
      label: 'Sensors',
      icon: <Gauge size={18} />,
      entities: sensors,
    },
  ];

  const toggleEntity = (entityId: string) => {
    const next = { ...prefs, [entityId]: !isEntityVisible(prefs, entityId) };
    setPrefs(next);
    savePreferences(next);
  };

  const toggleDomain = (domain: string) => {
    const next = {
      ...prefs,
      [`group.${domain}`]: !isDomainVisible(prefs, domain),
    };
    setPrefs(next);
    savePreferences(next);
  };

  return (
    <Box sx={{ p: { xs: 2, md: 4 } }}>
      <Toolbar disableGutters sx={{ mb: 1 }}>
        <IconButton
          aria-label="Back to Home Assistant"
          component={Link}
          to="/home-assistant"
          sx={{ mr: 1.5, color: 'text.secondary' }}
        >
          <ArrowLeft size={20} />
        </IconButton>
        <Box>
          <Typography variant="h4" color="text.primary">
            Settings
          </Typography>
          <Typography variant="body1" color="text.secondary">
            Home Assistant — choose which sections and entities appear on the
            dashboard
          </Typography>
        </Box>
      </Toolbar>

      {statesQuery.isLoading && <LinearProgress />}

      {/* Section master toggles: Lights / Sensors / Binary Sensors */}
      {sections.length > 0 && (
        <Card sx={{ mb: 3 }}>
          <CardContent sx={{ px: 0, py: 0 }}>
            <List dense disablePadding>
              {sections.map((s) => {
                const on = isDomainVisible(prefs, s.domain);
                return (
                  <ListItem
                    key={s.domain}
                    secondaryAction={
                      <Switch
                        edge="end"
                        checked={on}
                        onChange={() => toggleDomain(s.domain)}
                        size="small"
                      />
                    }
                    divider
                    sx={{ px: 2 }}
                  >
                    <Box
                      sx={{
                        mr: 1.5,
                        width: 34,
                        height: 34,
                        borderRadius: '50%',
                        flex: 'none',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        bgcolor: on ? 'primary.main' : 'surface.variant',
                        color: on ? 'primary.contrastText' : 'text.secondary',
                      }}
                    >
                      {s.icon}
                    </Box>
                    <ListItemText
                      primary={s.label}
                      secondary={`${s.entities.length} ${
                        s.entities.length === 1 ? 'entity' : 'entities'
                      }`}
                      primaryTypographyProps={{ fontWeight: 600 }}
                      secondaryTypographyProps={{ variant: 'caption' }}
                    />
                  </ListItem>
                );
              })}
            </List>
          </CardContent>
        </Card>
      )}

      {/* Per-entity toggles, divided by section */}
      <EntityListCard
        domain="light"
        title="Lights"
        entities={lights}
        prefs={prefs}
        onToggle={toggleEntity}
      />
      <EntityListCard
        domain="binary_sensor"
        title="Binary Sensors"
        entities={binarySensors}
        prefs={prefs}
        onToggle={toggleEntity}
      />
      <EntityListCard
        domain="sensor"
        title="Sensors"
        entities={sensors}
        prefs={prefs}
        onToggle={toggleEntity}
      />

      {!statesQuery.isLoading &&
        lights.length === 0 &&
        binarySensors.length === 0 &&
        sensors.length === 0 && (
          <Typography variant="body1" color="text.secondary">
            No entities found.
          </Typography>
        )}
    </Box>
  );
}