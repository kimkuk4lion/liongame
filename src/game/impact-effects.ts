import { Sound, type Scene } from "phaser";
import type { ShotImpact } from "../system";

const effects = {
  collision: { color: 0x9e4d28, tones: [420, 290], wave: "triangle", duration: 320, rays: 4 },
  hole: { color: 0x168a84, tones: [660, 880], wave: "sine", duration: 420, rays: 0 },
  transform: { color: 0xe7a321, tones: [523, 659, 784, 1047], wave: "triangle", duration: 650, rays: 8 },
  "lion-hit": { color: 0xe86d43, tones: [330, 180], wave: "triangle", duration: 460, rays: 6 },
} as const;

export function showImpact(scene: Scene, impact: ShotImpact) {
  const { x, y, score, kind } = impact;
  const { color, tones, wave, duration, rays } = effects[kind];
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const shape = scene.add.graphics({ x, y }).setDepth(11);
  shape.lineStyle(3, color);
  shape.strokeCircle(0, 0, kind === "hole" ? 24 : 17);
  if (kind === "hole" || kind === "transform") shape.strokeCircle(0, 0, kind === "hole" ? 17 : 10);
  for (let i = 0; i < rays; i += 1) {
    const angle = (i * Math.PI * 2) / rays + Math.PI / 4;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    shape.lineBetween(dx * 19, dy * 19, dx * 29, dy * 29);
  }
  scene.tweens.add({
    targets: shape,
    scale: reduceMotion ? 1 : kind === "hole" ? 0.45 : kind === "transform" ? 2.6 : 1.8,
    alpha: 0,
    duration,
    ease: "Quad.Out",
    onComplete: () => shape.destroy(),
  });

  if (score > 0) {
    const label = kind === "transform" ? `사자 변신 +${score}` : `+${score}`;
    const left = kind === "transform" ? 84 : 34;
    const points = scene.add.text(
      Math.max(left, Math.min(x, scene.scale.width - left)),
      Math.max(128, y - 27),
      label,
      { color: "#fff6d8", fontSize: 26, fontStyle: "bold", stroke: "#192c25", strokeThickness: 5 },
    ).setOrigin(0.5).setDepth(12);
    scene.tweens.add({
      targets: points,
      y: reduceMotion ? points.y : points.y - 26,
      alpha: 0,
      duration: Math.max(520, duration + 140),
      ease: "Quad.Out",
      onComplete: () => points.destroy(),
    });
  }
  if (!(scene.sound instanceof Sound.WebAudioSoundManager) || scene.sound.mute || scene.sound.volume <= 0) return;
  const context = scene.sound.context;
  if (context.state !== "running") return;
  const baseTime = context.currentTime + 0.005;
  for (const [index, frequency] of tones.entries()) {
    const start = baseTime + index * (kind === "transform" ? 0.065 : 0.04);
    const end = start + (kind === "collision" ? 0.075 : 0.13);
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.065 * scene.sound.volume, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(start);
    oscillator.stop(end);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
  }
}
