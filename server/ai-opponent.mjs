import { firstShotContact } from "./shot-contact.mjs";

const strategies = {
  easy: { angles: 5, spread: 0.85, lengths: [130], error: 0.26 },
  normal: { angles: 9, spread: 0.65, lengths: [110, 160, 200], error: 0.08 },
  hard: { angles: 19, spread: 0.9, lengths: [55, 95, 135, 170, 200], error: 0 },
};

export function chooseAiShot(ai, opponent, holes, difficulty, { arena, pushBase, pushPerForce }) {
  const { left, top, right, bottom } = arena;
  const limitX = (x) => Math.max(left + 10, Math.min(right - 10, x));
  const limitY = (y) => Math.max(top + 10, Math.min(bottom - 10, y));
  const strategy = strategies[difficulty];
  const goal = ai.lion ? undefined : holes[ai.hole];
  const target = goal ?? opponent;
  const directions = [Math.atan2(target.y - ai.y, target.x - ai.x)];
  if (difficulty === "hard" && goal) {
    directions.push(Math.atan2(opponent.y - ai.y, opponent.x - ai.x));
  }
  const error = (Math.random() * 2 - 1) * strategy.error;
  let best;
  for (const direction of directions) {
    for (let i = 0; i < strategy.angles; i += 1) {
      const angle = direction + error + strategy.spread * (2 * i / (strategy.angles - 1) - 1);
      for (const length of strategy.lengths) {
        const x = limitX(ai.x + Math.cos(angle) * length);
        const y = limitY(ai.y + Math.sin(angle) * length);
        const travel = Math.hypot(x - ai.x, y - ai.y);
        if (travel < 8) continue;
        const contact = firstShotContact(ai, { x, y }, [opponent], goal);
        const end = contact ?? { x, y };
        let value = -Math.hypot(target.x - end.x, target.y - end.y);
        if (contact?.kind === "hole") value += 500;
        if (contact?.kind === "marble") {
          value += ai.lion ? 1000 : opponent.lion ? -1000 : 90;
          const opponentGoal = holes[opponent.hole];
          if (difficulty === "hard" && !ai.lion && !opponent.lion && opponentGoal) {
            const dx = opponent.x - end.x;
            const dy = opponent.y - end.y;
            const offset = Math.hypot(dx, dy);
            const push = pushBase + travel / 2 * pushPerForce;
            const pushedX = limitX(opponent.x + (offset ? dx / offset : Math.cos(angle)) * push);
            const pushedY = limitY(opponent.y + (offset ? dy / offset : Math.sin(angle)) * push);
            value += 2 * (Math.hypot(pushedX - opponentGoal.x, pushedY - opponentGoal.y)
              - Math.hypot(opponent.x - opponentGoal.x, opponent.y - opponentGoal.y));
          }
        }
        if (difficulty === "hard" && opponent.lion && !ai.lion) {
          const danger = Math.hypot(opponent.x - end.x, opponent.y - end.y);
          value -= Math.max(0, 225 - danger);
        }
        if (!best || value > best.value) best = { x, y, value };
      }
    }
  }
  return best;
}
