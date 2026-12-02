const MARBLE_RADIUS = 12.5;
const HOLE_RADIUS = 17.5;

function contactOnSegment(start, end, target, radius) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return undefined;
  const projection = ((target.x - start.x) * dx + (target.y - start.y) * dy) / lengthSquared;
  const t = Math.max(0, Math.min(1, projection));
  const x = start.x + dx * t;
  const y = start.y + dy * t;
  if (Math.hypot(target.x - x, target.y - y) > radius) return undefined;
  return { x, y, t };
}

export function firstShotContact(current, end, marbles, goal) {
  let first;
  for (const target of marbles) {
    if (target.id === current.id || !target.alive) continue;
    const contact = contactOnSegment(current, end, target, MARBLE_RADIUS * 2);
    if (contact && (!first || contact.t < first.t)) first = { kind: "marble", target, ...contact };
  }
  if (goal && !current.lion) {
    const contact = contactOnSegment(current, end, goal, HOLE_RADIUS + MARBLE_RADIUS);
    if (contact && (!first || contact.t < first.t)) first = { kind: "hole", target: goal, ...contact };
  }
  return first;
}
