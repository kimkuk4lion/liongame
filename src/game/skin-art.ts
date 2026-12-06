import type { Scene } from "phaser";
import { findSkin, type BackgroundSkin, type MarbleSkin } from "../../server/skins.mjs";
import { GAME_HEIGHT, GAME_WIDTH } from "../constants";

const color = (hex: string) => Number.parseInt(hex.slice(1), 16);

/** Draws the owner's background skin behind the board. Only the local player sees it. */
export function drawBackgroundSkin(scene: Scene, skinId: string | null | undefined) {
  const skin = findSkin(skinId, "background");
  if (!skin) return;
  const g = scene.add.graphics().setDepth(-10);
  const [top, bottom] = skin.colors.map(color);
  g.fillGradientStyle(top, top, bottom, bottom, 1);
  g.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
  drawBackgroundPattern(g, skin);
}

function drawBackgroundPattern(g: Phaser.GameObjects.Graphics, skin: BackgroundSkin) {
  const accent = color(skin.accent);
  switch (skin.pattern) {
    case "dots":
      g.fillStyle(accent, 0.25);
      for (let y = 30; y < GAME_HEIGHT; y += 60) {
        for (let x = (y / 60) % 2 ? 60 : 30; x < GAME_WIDTH; x += 60) g.fillCircle(x, y, 6);
      }
      break;
    case "stars":
      g.fillStyle(accent, 0.8);
      for (let i = 0; i < 120; i += 1) {
        // Fixed pseudo-random spread so the sky looks the same every round.
        const x = (i * 137.5) % GAME_WIDTH;
        const y = (i * 71.3 + (i % 7) * 23) % GAME_HEIGHT;
        g.fillCircle(x, y, i % 5 === 0 ? 2.5 : 1.3);
      }
      break;
    case "waves":
      g.lineStyle(3, accent, 0.3);
      for (let y = 40; y < GAME_HEIGHT; y += 70) {
        g.beginPath();
        for (let x = 0; x <= GAME_WIDTH; x += 10) {
          const wave = y + Math.sin(x / 30) * 8;
          if (x === 0) g.moveTo(x, wave);
          else g.lineTo(x, wave);
        }
        g.strokePath();
      }
      break;
    case "stripes":
      g.fillStyle(accent, 0.15);
      for (let y = 0; y < GAME_HEIGHT; y += 80) g.fillRect(0, y, GAME_WIDTH, 40);
      break;
    case "grid":
      g.lineStyle(2, accent, 0.45);
      for (let x = 0; x <= GAME_WIDTH; x += 50) g.lineBetween(x, 0, x, GAME_HEIGHT);
      for (let y = 0; y <= GAME_HEIGHT; y += 50) g.lineBetween(0, y, GAME_WIDTH, y);
      break;
  }
}

/** Returns the texture key for a marble skin, generating the 32x32 texture on first use. */
export function marbleSkinTexture(scene: Scene, skinId: string | null | undefined) {
  const skin = findSkin(skinId, "marble");
  if (!skin) return undefined;
  const key = `skin:${skin.id}`;
  if (!scene.textures.exists(key)) {
    const g = scene.make.graphics({}, false);
    drawMarble(g, skin);
    g.generateTexture(key, 32, 32);
    g.destroy();
  }
  return key;
}

function drawMarble(g: Phaser.GameObjects.Graphics, skin: MarbleSkin) {
  const base = color(skin.base);
  const light = color(skin.light);
  const dark = color(skin.dark);
  g.fillStyle(dark, 1).fillCircle(16, 16, 15);
  g.fillStyle(base, 1).fillCircle(16, 16, 13);
  switch (skin.pattern) {
    case "ring":
      g.lineStyle(2, light, 0.9).strokeCircle(16, 16, 9);
      break;
    case "swirl":
      g.lineStyle(2.5, light, 0.85);
      g.beginPath().arc(16, 16, 8, 0, Math.PI * 1.3).strokePath();
      g.beginPath().arc(16, 16, 4, Math.PI, Math.PI * 2.3).strokePath();
      break;
    case "stars":
      g.fillStyle(light, 1);
      [[11, 20, 1.6], [20, 22, 1.2], [22, 13, 1.8], [15, 15, 1], [18, 9, 1]].forEach(([x, y, r]) => g.fillCircle(x, y, r));
      break;
    case "dots":
      g.fillStyle(light, 0.95);
      [[16, 9], [22, 18], [10, 18], [16, 22]].forEach(([x, y]) => g.fillCircle(x, y, 2.2));
      break;
    case "stripe":
      g.fillStyle(light, 0.75).fillRect(5, 14, 22, 4);
      break;
  }
  g.fillStyle(0xffffff, 0.75).fillCircle(11, 10, 3.5);
}
