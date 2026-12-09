export interface Palette {
  bgPrimary: string;
  bgCard: string;
  bgSurface: string;
  bgInput: string;
  border: string;
  borderStrong: string;
  borderPink: string;
  borderCyan: string;
  pink: string;
  pinkDark: string;
  cyan: string;
  accentSoft: string;
  accentSecondarySoft: string;
  overlayDark: string;
  onAccent: string;
  green: string;
  greenSoft: string;
  greenBorder: string;
  amber: string;
  red: string;
  redSoft: string;
  redBorder: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  white: string;
}

/** Sakura Dark — default theme. */
export const darkColors: Palette = {
  bgPrimary: '#0F0A15',
  bgCard: '#1A1424',
  bgSurface: '#241B31',
  bgInput: 'rgba(255, 255, 255, 0.05)',
  border: 'rgba(255, 255, 255, 0.08)',
  borderStrong: 'rgba(255, 255, 255, 0.14)',
  borderPink: 'rgba(255, 126, 179, 0.35)',
  borderCyan: 'rgba(183, 148, 246, 0.28)',
  pink: '#FF7EB3',
  pinkDark: '#FF5C9E',
  cyan: '#B794F6',
  accentSoft: 'rgba(255, 126, 179, 0.14)',
  accentSecondarySoft: 'rgba(183, 148, 246, 0.12)',
  overlayDark: 'rgba(10, 6, 15, 0.82)',
  onAccent: '#1A0A12',
  green: '#4ADE80',
  greenSoft: 'rgba(74, 222, 128, 0.12)',
  greenBorder: 'rgba(74, 222, 128, 0.32)',
  amber: '#FBBF24',
  red: '#FF6B81',
  redSoft: 'rgba(255, 107, 129, 0.12)',
  redBorder: 'rgba(255, 107, 129, 0.34)',
  textPrimary: '#F5F0FA',
  textSecondary: 'rgba(245, 240, 250, 0.64)',
  textMuted: 'rgba(245, 240, 250, 0.40)',
  white: '#FFFFFF'
};

/** Sakura Light — accents darkened so text stays readable on white. */
export const lightColors: Palette = {
  bgPrimary: '#F7F3FA',
  bgCard: '#FFFFFF',
  bgSurface: '#EEE7F3',
  bgInput: 'rgba(26, 10, 18, 0.04)',
  border: 'rgba(26, 10, 18, 0.09)',
  borderStrong: 'rgba(26, 10, 18, 0.16)',
  borderPink: 'rgba(214, 61, 132, 0.35)',
  borderCyan: 'rgba(124, 77, 214, 0.30)',
  pink: '#D63D84',
  pinkDark: '#B82E6D',
  cyan: '#7C4DD6',
  accentSoft: 'rgba(214, 61, 132, 0.10)',
  accentSecondarySoft: 'rgba(124, 77, 214, 0.09)',
  overlayDark: 'rgba(20, 10, 28, 0.45)',
  onAccent: '#FFFFFF',
  green: '#15803D',
  greenSoft: 'rgba(21, 128, 61, 0.10)',
  greenBorder: 'rgba(21, 128, 61, 0.30)',
  amber: '#B45309',
  red: '#DC2647',
  redSoft: 'rgba(220, 38, 71, 0.08)',
  redBorder: 'rgba(220, 38, 71, 0.32)',
  textPrimary: '#1A0A12',
  textSecondary: 'rgba(26, 10, 18, 0.64)',
  textMuted: 'rgba(26, 10, 18, 0.42)',
  white: '#FFFFFF'
};
