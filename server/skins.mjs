export const SKIN_PRICE = 500;
export const PRACTICE_REWARD = { every: 5, points: 500 };
export const SINGLE_REWARD = { every: 3, points: 500 };
export const MULTI_WIN_REWARD = { every: 3, points: 500 };

export const BACKGROUND_SKINS = [
  { id: "bg-savanna", type: "background", name: "노을 사바나", colors: ["#ffd59e", "#e8875b"], accent: "#fff3d6", pattern: "dots" },
  { id: "bg-night", type: "background", name: "별밤 초원", colors: ["#25306b", "#0d1430"], accent: "#fff6c9", pattern: "stars" },
  { id: "bg-ocean", type: "background", name: "푸른 바다", colors: ["#9be3f2", "#2a7fb8"], accent: "#e8fbff", pattern: "waves" },
  { id: "bg-forest", type: "background", name: "숲속 잔디", colors: ["#b9e08a", "#4f8f3a"], accent: "#e9f8d2", pattern: "stripes" },
  { id: "bg-candy", type: "background", name: "솜사탕 구름", colors: ["#ffd6ec", "#c9b6ff"], accent: "#ffffff", pattern: "grid" },
];

export const MARBLE_SKINS = [
  { id: "marble-gold", type: "marble", name: "황금 구슬", base: "#f2b52c", light: "#fff2b0", dark: "#9a6400", pattern: "ring" },
  { id: "marble-ocean", type: "marble", name: "바다 구슬", base: "#2f8fd8", light: "#c7ecff", dark: "#164b80", pattern: "swirl" },
  { id: "marble-galaxy", type: "marble", name: "은하 구슬", base: "#5b3aa8", light: "#e5d8ff", dark: "#24124f", pattern: "stars" },
  { id: "marble-cherry", type: "marble", name: "벚꽃 구슬", base: "#f48fb1", light: "#ffe6ef", dark: "#b24a73", pattern: "dots" },
  { id: "marble-onyx", type: "marble", name: "흑요석 구슬", base: "#3a3a42", light: "#c9c9d6", dark: "#101014", pattern: "stripe" },
];

export const SKINS = [...BACKGROUND_SKINS, ...MARBLE_SKINS];

export function findSkin(id, type) {
  return SKINS.find((skin) => skin.id === id && (!type || skin.type === type));
}
