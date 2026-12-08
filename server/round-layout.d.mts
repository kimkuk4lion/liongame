export const MIN_HOLES: 4;
export const MAX_HOLES: 8;
export const DEFAULT_HOLES: 6;
export const MAX_ARENA_STAGE: 5;
export type ArenaBounds = { stage: number; left: number; top: number; right: number; bottom: number };
export function arenaForCycles(completedCycles: number): ArenaBounds;
export function contractArena(state: {
  arena: ArenaBounds;
  holes: { id: number; x: number; y: number }[];
  marbles: readonly { x: number; y: number; alive: boolean; inHole: boolean }[];
}, completedCycles: number): void;
export function validHoleCount(count: unknown): count is number;
export function randomHoles(count: number, arena?: ArenaBounds): { id: number; x: number; y: number }[];
