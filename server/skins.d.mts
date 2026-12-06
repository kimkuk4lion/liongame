export type BackgroundSkin = {
  id: string;
  type: "background";
  name: string;
  colors: [string, string];
  accent: string;
  pattern: "dots" | "stars" | "waves" | "stripes" | "grid";
};
export type MarbleSkin = {
  id: string;
  type: "marble";
  name: string;
  base: string;
  light: string;
  dark: string;
  pattern: "ring" | "swirl" | "stars" | "dots" | "stripe";
};
export type Skin = BackgroundSkin | MarbleSkin;
export type SkinType = Skin["type"];
export const SKIN_PRICE: number;
export const PRACTICE_REWARD: { every: number; points: number };
export const MULTI_WIN_REWARD: { every: number; points: number };
export const BACKGROUND_SKINS: BackgroundSkin[];
export const MARBLE_SKINS: MarbleSkin[];
export const SKINS: Skin[];
export function findSkin(id: unknown, type: "background"): BackgroundSkin | undefined;
export function findSkin(id: unknown, type: "marble"): MarbleSkin | undefined;
export function findSkin(id: unknown, type?: SkinType): Skin | undefined;
