export type ThemeTier = 'lightweight' | 'animated';

export type ThemeId =
  | 'dark'
  | 'light'
  | 'dark-v2'
  | 'light-v2'
  | 'matrix'
  | 'startrek'
  | 'stark'
  | 'terran'
  | 'zerg'
  | 'protoss';

export interface ThemeOption {
  id: ThemeId;
  label: string;
  tier: ThemeTier;
  description: string;
  isDark: boolean;
}

export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: 'dark',
    label: 'Dark',
    tier: 'lightweight',
    description: 'Clean deep slate console with zero ambient animation overhead.',
    isDark: true,
  },
  {
    id: 'light',
    label: 'Light',
    tier: 'lightweight',
    description: 'Crisp high-contrast daylight surfaces with zero ambient overhead.',
    isDark: false,
  },
  {
    id: 'dark-v2',
    label: 'Dark v2',
    tier: 'animated',
    description: 'Drifting telemetry constellation mesh and dual-halo acoustic core.',
    isDark: true,
  },
  {
    id: 'light-v2',
    label: 'Light v2',
    tier: 'animated',
    description: 'Luminous daylight studio with soft atmospheric drift and orbital core.',
    isDark: false,
  },
  {
    id: 'matrix',
    label: 'Matrix Mode',
    tier: 'animated',
    description: 'Flowing phosphor code rain, CRT glaze, and digital oscilloscope.',
    isDark: true,
  },
  {
    id: 'startrek',
    label: 'Star Trek LCARS',
    tier: 'animated',
    description: 'Authentic LCARS swept elbows, colored telemetry blocks, and waveform core.',
    isDark: true,
  },
  {
    id: 'stark',
    label: 'Stark HUD',
    tier: 'animated',
    description: 'Layered holographic command panels, live system telemetry, and an Arc Reactor acoustic core.',
    isDark: true,
  },
  {
    id: 'terran',
    label: 'StarCraft Terran',
    tier: 'animated',
    description: 'Armored Dominion command deck with tactical telemetry, hazard-marked readouts, and a mechanical radar core.',
    isDark: true,
  },
  {
    id: 'zerg',
    label: 'StarCraft Zerg',
    tier: 'animated',
    description: 'Living Swarm command chamber with organic telemetry membranes, bioluminescent synapses, and a neural hive core.',
    isDark: true,
  },
  {
    id: 'protoss',
    label: 'StarCraft Protoss',
    tier: 'animated',
    description: 'Khalai psionic command sanctum with crystalline telemetry, golden geometry, and a resonant warp core.',
    isDark: true,
  },
];

export const LIGHTWEIGHT_THEMES = THEME_OPTIONS.filter((t) => t.tier === 'lightweight');
export const ANIMATED_THEMES = THEME_OPTIONS.filter((t) => t.tier === 'animated');

export const DEFAULT_THEME_ID: ThemeId = 'dark';

export function getThemeOption(id: string | null | undefined): ThemeOption {
  return THEME_OPTIONS.find((t) => t.id === id) || THEME_OPTIONS[0];
}

export function isAnimatedTheme(id: ThemeId): boolean {
  return getThemeOption(id).tier === 'animated';
}

export function isDarkTheme(id: ThemeId): boolean {
  return getThemeOption(id).isDark;
}
