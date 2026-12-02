export const MIN_HOLES: 4;
export const MAX_HOLES: 8;
export const DEFAULT_HOLES: 6;
export function validHoleCount(count: unknown): count is number;
export function randomHoles(count: number): { id: number; x: number; y: number }[];
