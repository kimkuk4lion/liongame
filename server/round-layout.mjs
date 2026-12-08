export const MIN_HOLES = 4;
export const MAX_HOLES = 8;
export const DEFAULT_HOLES = 6;
export const MAX_ARENA_STAGE = 5;

export function arenaForCycles(completedCycles) {
  const stage = Math.min(MAX_ARENA_STAGE, Math.floor(completedCycles / 2));
  return { stage, left: stage * 24, top: stage * 48, right: 600 - stage * 24, bottom: 1300 - stage * 48 };
}

export function contractArena(state, completedCycles) {
  const next = arenaForCycles(completedCycles);
  const previous = state.arena;
  if (previous.stage === next.stage) return;
  const scaleX = (next.right - next.left) / (previous.right - previous.left);
  const scaleY = (next.bottom - next.top) / (previous.bottom - previous.top);
  for (const marble of state.marbles) {
    if (!marble.alive) continue;
    marble.x = Math.max(next.left + 10, Math.min(next.right - 10, next.left + (marble.x - previous.left) * scaleX));
    marble.y = Math.max(next.top + 10, Math.min(next.bottom - 10, next.top + (marble.y - previous.top) * scaleY));
    marble.inHole = false;
  }
  state.holes = randomHoles(state.holes.length, next);
  state.arena = next;
}

export function validHoleCount(count) {
  return Number.isInteger(count) && count >= MIN_HOLES && count <= MAX_HOLES;
}

export function randomHoles(count, arena = arenaForCycles(0)) {
  const slots = [250, 425, 600, 775, 955]
    .flatMap((y) => [105, 235, 365, 495].map((x) => ({ x, y })));
  for (let i = slots.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }
  return slots.slice(0, count).map(({ x, y }, id) => ({
    id,
    x: Math.round(arena.left + (arena.right - arena.left) * (x + Math.floor(Math.random() * 45) - 22) / 600),
    y: Math.round(arena.top + (arena.bottom - arena.top) * (y + Math.floor(Math.random() * 41) - 20) / 1300),
  }));
}
