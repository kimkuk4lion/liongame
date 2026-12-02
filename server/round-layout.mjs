export const MIN_HOLES = 4;
export const MAX_HOLES = 8;
export const DEFAULT_HOLES = 6;

export function validHoleCount(count) {
  return Number.isInteger(count) && count >= MIN_HOLES && count <= MAX_HOLES;
}

export function randomHoles(count) {
  const slots = [250, 425, 600, 775, 955]
    .flatMap((y) => [105, 235, 365, 495].map((x) => ({ x, y })));
  for (let i = slots.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }
  return slots.slice(0, count).map(({ x, y }, id) => ({
    id,
    x: x + Math.floor(Math.random() * 45) - 22,
    y: y + Math.floor(Math.random() * 41) - 20,
  }));
}
