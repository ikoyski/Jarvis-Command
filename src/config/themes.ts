export type ThemeId = 'dark' | 'light' | 'matrix' | 'startrek' | 'stark';

export interface ThemeOption {
  id: ThemeId;
  label: string;
  description: string;
  isDark: boolean;
}

export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: 'dark',
    label: 'Dark Slate',
    description: 'Deep slate command console with crisp sky telemetry.',
    isDark: true,
  },
  {
    id: 'light',
    label: 'Light Mode',
    description: 'Clean high-contrast daylight studio surfaces.',
    isDark: false,
  },
  {
    id: 'matrix',
    label: 'Matrix Mode',
    description: 'Phosphor emerald terminal grid on obsidian glass.',
    isDark: true,
  },
  {
    id: 'startrek',
    label: 'Star Trek LCARS',
    description: 'Starfleet command amber gold & periwinkle instrumentation.',
    isDark: true,
  },
  {
    id: 'stark',
    label: 'Stark HUD',
    description: 'Mark-series crimson obsidian with warm arc-gold highlights.',
    isDark: true,
  },
];

export const DEFAULT_THEME_ID: ThemeId = 'dark';
