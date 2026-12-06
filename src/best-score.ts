import type { Difficulty } from "./constants";

export type BestScoreResult = {
  best: number;
  previous?: number;
  isNew: boolean;
};

function storageKey(account: string, difficulty: Difficulty, holeCount: number) {
  return `liongame-best:${encodeURIComponent(account)}:${difficulty}:${holeCount}`;
}

/** 연습 기록을 비교하고 더 높으면 저장한다. 저장소를 쓸 수 없으면 undefined를 돌려준다. */
export function recordBestScore(
  account: string,
  difficulty: Difficulty,
  holeCount: number,
  score: number,
): BestScoreResult | undefined {
  try {
    const key = storageKey(account, difficulty, holeCount);
    const stored = Number.parseInt(localStorage.getItem(key) ?? "", 10);
    const previous = Number.isFinite(stored) ? stored : undefined;
    if (previous !== undefined && score <= previous)
      return { best: previous, previous, isNew: false };
    localStorage.setItem(key, String(score));
    return { best: score, previous, isNew: true };
  } catch {
    return undefined;
  }
}
