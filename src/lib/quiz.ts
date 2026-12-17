import type { Category, GameMode } from '@/lib/definitions';

export const CATEGORIES: readonly Category[] = [
  'Mix',
  'CulturaGeneral',
  'CienciaTech',
  'Musica',
  'CineTV',
  'Adivinanzas',
  'Terror',
  'Cocina',
];

export type PlayMode = Exclude<GameMode, 'pvp'>;

export const PLAY_MODES: readonly PlayMode[] = ['fixed', 'survival'];

/** Fisher–Yates shuffle (unbiased) returning a new array. */
export function shuffleArray<T>(array: readonly T[]): T[] {
  const result = [...array];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function parseCategory(value: string | null | undefined): Category {
  return CATEGORIES.includes(value as Category) ? (value as Category) : 'Mix';
}

export function parsePlayMode(value: string | null | undefined): PlayMode {
  return PLAY_MODES.includes(value as PlayMode) ? (value as PlayMode) : 'fixed';
}

export function getHighScoreKey(category: Category, mode: GameMode): string {
  return `highScore_${category}_${mode}`;
}

export function normalizeRoomCode(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}
