import type { Socket } from "socket.io-client";
import { Scene } from "phaser";
import { firstShotContact } from "../../../server/shot-contact.mjs";
import { AIM_SENSITIVITY, GAME_HEIGHT, GAME_WIDTH, MOVE_DURATION, TURN_SECONDS } from "../../constants";
import type { GameSettings } from "../../main";
import { Marble, RenderArgs, ShotImpact, System } from "../../system";
import { showImpact } from "../impact-effects";
import { drawBackgroundSkin, marbleSkinTexture } from "../skin-art";
import { chooseAiShot } from "../ai-opponent";

const MIN_PULL_DISTANCE = 6;
const MIN_SHOT_DISTANCE = 8;

type TurnHud = {
  activeRing: Phaser.GameObjects.Graphics;
  goalRing: Phaser.GameObjects.Arc;
  goalNumber: Phaser.GameObjects.Text;
};

export class Game extends Scene {
  static initialSettings?: GameSettings;
  private settings!: GameSettings;
  private socket?: Socket;
  private system?: System;
  private aim?: { pointerId: number; turn: number; x: number; y: number };
  private requestSequence = 0;
  private latestVersion = 0;
  private aborted = false;
  private resultShown = false;
  private abortTimer: number | undefined;
  private readonly cleanup: (() => void)[] = [];
  private skinTextures = new Map<number, string | undefined>();

  constructor() {
    super("Game");
  }

  preload() {
    this.load.setPath("assets");
    this.load.image("marble_red", "marble_red.png");
    this.load.image("marble_green", "marble_green.png");
    this.load.image("cursor", "cursor.png");
  }

  init(data: GameSettings) {
    this.settings = data?.playerCount
      ? data
      : (Game.initialSettings ?? {
          mode: "practice",
          playerCount: 4,
          names: ["연습 1", "연습 2", "연습 3", "연습 4"],
          serverUrl: "",
        });
  }

  create() {
    drawBackgroundSkin(this, this.settings.backgroundSkin);
    const edges = this.add.graphics().setDepth(-5);
    edges.lineStyle(20, 0x58351d, 0.10).strokeRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
    edges.lineStyle(7, 0x58351d, 0.16).strokeRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
    edges.fillStyle(0x58351d, 0.20);
    for (let y = 24; y < GAME_HEIGHT - 12; y += 16) {
      const inset = 4 + (y % 11);
      edges.fillCircle(inset, y, 1 + (y % 3) / 2);
      edges.fillCircle(GAME_WIDTH - inset, y + 5, 1 + (y % 4) / 2);
    }
    const marbleImages: Phaser.GameObjects.Image[] = [];
    const skinRings: Phaser.GameObjects.Arc[] = [];
    const labels: Phaser.GameObjects.Text[] = [];
    const lionBadges: Phaser.GameObjects.Graphics[] = [];
    const activeRing = this.add.graphics().setDepth(2);
    activeRing.lineStyle(3, 0x116a5f).strokeCircle(0, 0, 17);
    activeRing.lineStyle(2, 0xdb9d33).strokeCircle(0, 0, 22);
    const goalRing = this.add.circle(0, 0, 25, 0xa3f1e2, 0.35).setStrokeStyle(4, 0x116a5f).setDepth(2);
    const goalNumber = this.add.text(0, 0, "", {
      color: "#ffe2a9",
      fontSize: 23,
      fontStyle: "bold",
      stroke: "#192c25",
      strokeThickness: 3,
    }).setOrigin(0.5).setDepth(3);
    const hud = { activeRing, goalRing, goalNumber };
    const trajectory = this.add.graphics().setDepth(4).setVisible(false);
    const playerIds =
      this.settings.playerIds ??
      Array.from({ length: this.settings.playerCount }, (_, index) => index);
    let pendingShot: string | undefined;
    const aiId = this.settings.mode === "single"
      ? playerIds.find((id) => id !== this.settings.playerId)
      : undefined;
    let aiTimer: Phaser.Time.TimerEvent | undefined;
    const syncAiTurn = (state: RenderArgs) => {
      if (state.turn !== aiId || state.state !== "wait_move" || !state.remainingSeconds) {
        aiTimer?.remove();
        aiTimer = undefined;
        return;
      }
      aiTimer ??= this.time.delayedCall(550, () => {
        aiTimer = undefined;
        const snapshot = system.getSnapshot();
        if (snapshot.turn !== aiId || snapshot.state !== "wait_move" || !snapshot.remainingSeconds) return;
        const ai = snapshot.marbles.find((marble) => marble.id === aiId && marble.alive);
        const opponent = snapshot.marbles.find((marble) => marble.id !== aiId && marble.alive);
        if (!ai || !opponent) return;
        const shot = chooseAiShot(ai, opponent, snapshot.holes, this.settings.aiDifficulty ?? "normal");
        if (shot) system.moveMarble(shot.x, shot.y, ai.id);
      });
    };
    this.cleanup.push(() => aiTimer?.remove());
    const system = new System(
      playerIds,
      (args) => {
        if (this.aim && (args.turn !== this.aim.turn || args.state !== "wait_move" || args.remainingSeconds === 0))
          this.cancelAim(trajectory);
        this.render(args, marbleImages, labels, lionBadges, skinRings, hud);
        syncAiTurn(args);
      },
      this.settings.names,
      Boolean(this.settings.socket),
      (impact) => showImpact(this, impact),
      TURN_SECONDS[this.settings.difficulty ?? "normal"],
      this.settings.holes,
      this.settings.mode === "single",
    );
    this.system = system;
    if (this.settings.socket && this.settings.initialState) {
      const initialState = this.settings.initialState as Parameters<System["applyServerState"]>[0];
      this.latestVersion = Math.max(this.latestVersion, initialState.version ?? 0);
      system.applyServerState(initialState);
    }

    const onState = (state: Parameters<System["applyServerState"]>[0]) => {
      if (state.gameId !== this.settings.gameId || state.version <= this.latestVersion) return;
      this.latestVersion = state.version;
      this.settings.turnId = state.turnId;
      pendingShot = undefined;
      this.cancelAim(trajectory);
      system.applyServerState(state);
    };
    if (this.settings.socket) {
      this.socket = this.settings.socket;
      const onImpact = (impact: ShotImpact & { gameId: number }) => {
        if (impact.gameId !== this.settings.gameId) return;
        this.time.delayedCall(MOVE_DURATION * 0.7, () => showImpact(this, impact));
      };
      this.socket.on("game:impact", onImpact);
      this.cleanup.push(() => this.socket?.off("game:impact", onImpact));
      this.socket.on("game:state", onState);
      this.cleanup.push(() => this.socket?.off("game:state", onState));
      const onError = (message: string) => {
        if (system.getSnapshot().state === "finished") return;
        this.settings.onHudNotice?.(message);
      };
      this.socket.on("game:error", onError);
      this.cleanup.push(() => this.socket?.off("game:error", onError));
      const onTurn = (turn: { playerId: number; turnId: number; deadline: number }) => {
        this.settings.turnId = turn.turnId;
        this.cancelAim(trajectory);
        system.syncTurn(turn.playerId, Math.max(0, turn.deadline - Date.now()));
      };
      this.socket.on("game:turn", onTurn);
      this.cleanup.push(() => this.socket?.off("game:turn", onTurn));
      const onDisconnected = (data: { playerId: number; graceMs: number }) => {
        const player = system.getSnapshot().marbles.find((marble) => marble.id === data.playerId);
        this.settings.onHudNotice?.(
          `${player?.name ?? `플레이어 ${data.playerId + 1}`}의 연결이 끊겼습니다. 재접속을 기다리는 중입니다. (30초)`,
        );
        this.cancelAim(trajectory);
      };
      const onReconnected = (data: { playerId: number }) => {
        const player = system.getSnapshot().marbles.find((marble) => marble.id === data.playerId);
        this.settings.onHudNotice?.(
          `${player?.name ?? `플레이어 ${data.playerId + 1}`}가 다시 접속했습니다. 게임을 재개합니다.`,
        );
      };
      const onEliminated = (data: { playerId: number; reason: string }) => {
        const player = system.getSnapshot().marbles.find((marble) => marble.id === data.playerId);
        const reasonText =
          data.reason === "manual_leave"
            ? "게임에서 나가 탈락했습니다."
            : "복귀 시간이 만료되어 탈락했습니다.";
        this.settings.onHudNotice?.(`${player?.name ?? `플레이어 ${data.playerId + 1}`}가 ${reasonText}`);
      };
      const onPaused = () => {
        this.cancelAim(trajectory);
        this.settings.onHudNotice?.("연결이 끊긴 플레이어를 기다리는 중입니다. 게임이 일시정지되었습니다.");
      };
      const onResumed = () =>
        this.settings.onHudNotice?.("플레이어가 다시 접속했습니다. 게임을 재개합니다.");
      this.socket.on("player:disconnected", onDisconnected);
      this.socket.on("player:reconnected", onReconnected);
      this.socket.on("player:eliminated", onEliminated);
      this.socket.on("game:paused", onPaused);
      this.socket.on("game:resumed", onResumed);
      this.cleanup.push(
        () => this.socket?.off("player:disconnected", onDisconnected),
        () => this.socket?.off("player:reconnected", onReconnected),
        () => this.socket?.off("player:eliminated", onEliminated),
        () => this.socket?.off("game:paused", onPaused),
        () => this.socket?.off("game:resumed", onResumed),
      );
      const onAborted = (data: { message: string }) => {
        if (this.aborted) return;
        this.aborted = true;
        this.settings.onHudNotice?.(data.message);
        this.cancelAim(trajectory);
        this.abortTimer = window.setTimeout(() => this.settings.onAbort?.(), 800);
      };
      this.socket.on("game:aborted", onAborted);
      this.cleanup.push(() => this.socket?.off("game:aborted", onAborted));
    }

    system.render();
    const updateAim = (pointer: Phaser.Input.Pointer) => {
      if (this.aim?.pointerId !== pointer.id) return;
      const snapshot = system.getSnapshot();
      const current = snapshot.marbles.find((marble) => marble.id === snapshot.turn);
      if (!current) return;
      const { x, y, pulled, travel } = aimTarget(current, pointer);
      const contact = travel >= MIN_SHOT_DISTANCE
        ? firstShotContact(current, { x, y }, system.getShotMarbles(), snapshot.holes[current.hole])
        : undefined;
      const end = contact?.kind === "hole" ? contact.target : contact ?? { x, y };
      const distance = Math.hypot(end.x - current.x, end.y - current.y);
      const collisionLabel = contact?.kind === "marble" ? `예상 충돌 · ${contact.target.name}`
        : contact?.kind === "hole" ? `${contact.target.id + 1}번 구멍 진입 예상` : "";
      this.settings.onAimUpdate?.(
        `힘 ${Math.round(travel / 2)}% · 당김 ${Math.round(pulled)}px · 예상 이동 ${Math.round(distance)}px`,
        collisionLabel,
      );
      trajectory.clear().setVisible(travel >= MIN_SHOT_DISTANCE);
      if (travel < MIN_SHOT_DISTANCE) return;

      const pathEnd = contact ?? end;
      const dx = pathEnd.x - current.x;
      const dy = pathEnd.y - current.y;
      const length = Math.hypot(dx, dy);
      if (length > 26) {
        const ux = dx / length;
        const uy = dy / length;
        trajectory.fillStyle(0x116a5f, 1);
        for (let step = 19; step < length - 16; step += 13) {
          trajectory.fillCircle(current.x + ux * step, current.y + uy * step, 2.8);
        }
        const tipX = pathEnd.x - ux * 12;
        const tipY = pathEnd.y - uy * 12;
        const baseX = tipX - ux * 12;
        const baseY = tipY - uy * 12;
        trajectory.fillTriangle(tipX, tipY, baseX - uy * 6, baseY + ux * 6, baseX + uy * 6, baseY - ux * 6);
      }
      trajectory.lineStyle(7, 0xfffaf0, 0.95).strokeCircle(end.x, end.y, 11);
      trajectory.lineStyle(3, 0x116a5f, 1).strokeCircle(end.x, end.y, 11);
      if (contact) {
        trajectory.lineStyle(3, 0xa93e20, 1);
        trajectory.strokeCircle(contact.target.x, contact.target.y, contact.kind === "hole" ? 29 : 23);
      }
    };
    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      if (this.aborted || this.aim || pendingShot || (!pointer.wasTouch && pointer.button !== 0)) return;
      const snapshot = system.getSnapshot();
      const current = snapshot.marbles.find((marble) => marble.id === snapshot.turn);
      if (!current || !current.alive || snapshot.state !== "wait_move" || snapshot.remainingSeconds === 0) return;
      if (this.settings.mode !== "practice" && current.id !== this.settings.playerId) return;
      if (Math.hypot(pointer.x - current.x, pointer.y - current.y) > 40) return;
      this.aim = { pointerId: pointer.id, turn: current.id, x: pointer.x, y: pointer.y };
      updateAim(pointer);
    });
    this.input.on("pointermove", updateAim);
    const shoot = (pointer: Phaser.Input.Pointer) => {
      const aim = this.aim;
      if (!aim || aim.pointerId !== pointer.id || (!pointer.wasTouch && pointer.button !== 0)) return;
      this.cancelAim(trajectory);
      if (pointer.wasCanceled || Math.hypot(pointer.x - aim.x, pointer.y - aim.y) < MIN_PULL_DISTANCE) return;
      const snapshot = system.getSnapshot();
      const current = snapshot.marbles.find((marble) => marble.id === snapshot.turn);
      if (
        !current || snapshot.state !== "wait_move" || snapshot.remainingSeconds === 0 ||
        aim.turn !== snapshot.turn ||
        (this.settings.mode !== "practice" && current.id !== this.settings.playerId)
      )
        return;
      const { x, y, travel } = aimTarget(current, pointer);
      if (travel < MIN_SHOT_DISTANCE) return;
      if (this.socket) {
        if (!this.socket.connected) return;
        const requestId = `${this.settings.gameId}-${this.settings.turnId}-${++this.requestSequence}`;
        pendingShot = requestId;
        this.socket.timeout(4000).emit(
          "game:move",
          {
            roomId: this.settings.roomId,
            gameId: this.settings.gameId,
            turnId: this.settings.turnId,
            requestId,
            x,
            y,
          },
          (error: Error | null, result?: { ok: boolean }) => {
            if (pendingShot !== requestId) return;
            if (error || !result?.ok) pendingShot = undefined;
          },
        );
      } else {
        system.moveMarble(x, y);
      }
    };
    this.input.on("pointerup", shoot);
    this.input.on("pointerupoutside", shoot);
    this.cleanup.push(() => {
      this.input.off("pointerdown");
      this.input.off("pointermove");
      this.input.off("pointerup");
      this.input.off("pointerupoutside");
    });
    const onBlur = () => this.cancelAim(trajectory);
    window.addEventListener("blur", onBlur);
    this.cleanup.push(() => window.removeEventListener("blur", onBlur));
    this.events.once("shutdown", () => this.cleanupScene());
    this.events.once("destroy", () => this.cleanupScene());
    this.cleanup.push(() => { pendingShot = undefined; });
    if (system.getSnapshot().state !== "finished") this.settings.onReady?.();
  }

  private cleanupScene() {
    this.aim = undefined;
    if (this.abortTimer !== undefined) window.clearTimeout(this.abortTimer);
    this.cleanup.splice(0).forEach((dispose) => dispose());
    this.system?.destroy();
  }

  private cancelAim(trajectory: Phaser.GameObjects.Graphics) {
    this.aim = undefined;
    trajectory.clear().setVisible(false);
    this.settings.onAimUpdate?.();
  }

  private render(
    args: RenderArgs,
    marbleImages: Phaser.GameObjects.Image[],
    labels: Phaser.GameObjects.Text[],
    lionBadges: Phaser.GameObjects.Graphics[],
    skinRings: Phaser.GameObjects.Arc[],
    { activeRing, goalRing, goalNumber }: TurnHud,
  ) {
    if (marbleImages.length === 0) {
      const playerIds = this.settings.playerIds ?? args.marbles.map((marble) => marble.id);
      this.skinTextures = new Map(playerIds.map((id, index) =>
        [id, marbleSkinTexture(this, this.settings.marbleSkins?.[index])]));
      args.marbles.forEach(() => {
        marbleImages.push(this.add.image(0, 0, "marble_green").setDepth(1));
        skinRings.push(this.add.circle(0, 0, 17).setStrokeStyle(3, 0xd93b2b).setDepth(1).setVisible(false));
        const crown = this.add.graphics().setDepth(2);
        const outline = [
          { x: -8, y: 5 }, { x: -10, y: -5 }, { x: -4, y: -1 }, { x: 0, y: -7 },
          { x: 4, y: -1 }, { x: 10, y: -5 }, { x: 8, y: 5 },
        ];
        crown.fillStyle(0xffe5a1).fillPoints(outline, true);
        crown.lineStyle(1.5, 0x3d251a).strokePoints(outline, true);
        lionBadges.push(crown);
        labels.push(
          this.add
            .text(0, 0, "", {
              color: "#111",
              fontSize: 12,
              fontStyle: "bold",
              align: "center",
              backgroundColor: "#ffffffbb",
              padding: { x: 3, y: 2 },
            })
            .setOrigin(0.5, 1)
            .setDepth(2),
        );
      });
      const holes = this.add.graphics();
      for (const { x, y } of args.holes) {
        holes.fillStyle(0x573520, 0.3).fillCircle(x, y + 2, 22);
        holes.fillStyle(0xffe8bd).fillCircle(x, y, 21);
        holes.fillStyle(0x8d5a39).fillCircle(x, y - 1, 17.5);
        holes.fillStyle(0x342219).fillCircle(x, y - 2, 14);
      }
    }

    const current = args.marbles.find((marble) => marble.id === args.turn);
    const playing = args.state !== "finished" && Boolean(current?.alive);
    const goal = playing && current && !current.lion ? args.holes[current.hole] : undefined;
    this.settings.onHudUpdate?.(args);
    activeRing.setVisible(playing);
    if (playing && current) activeRing.setPosition(current.x, current.y);
    goalRing.setVisible(Boolean(goal));
    goalNumber.setVisible(Boolean(goal));
    if (goal) {
      goalRing.setPosition(goal.x, goal.y);
      goalNumber.setPosition(goal.x, goal.y).setText(String(goal.id + 1));
    }
    args.marbles.forEach((marble, i) => {
      const image = marbleImages[i];
      const label = labels[i];
      const skinTexture = this.skinTextures.get(marble.id);
      image.setPosition(marble.x, marble.y)
        .setTexture(skinTexture ?? (marble.lion ? "marble_red" : "marble_green"));
      // Skinned marbles keep their look as lions, so a red ring marks the lion state instead.
      skinRings[i].setPosition(marble.x, marble.y).setVisible(Boolean(skinTexture) && marble.alive && marble.lion);
      image.setAlpha(marble.alive ? 1 : 0);
      lionBadges[i].setPosition(marble.x, marble.y).setVisible(marble.alive && marble.lion);
      label.setPosition(marble.x, marble.y - 18).setText(`${marble.name} · ${marble.score}`);
      label.setAlpha(marble.alive ? (marble.id === args.turn ? 1 : 0.65) : 0);
    });

    if (args.state === "finished" && !this.resultShown) {
      this.resultShown = true;
      this.settings.onFinished?.(args.marbles, args.winner);
    }
  }
}

function aimTarget(marble: Marble, pointer: Phaser.Input.Pointer) {
  const dx = marble.x - pointer.x;
  const dy = marble.y - pointer.y;
  const pulled = Math.hypot(dx, dy);
  const scale = Math.min(200, pulled * AIM_SENSITIVITY) / (pulled || 1);
  const x = Phaser.Math.Clamp(marble.x + dx * scale, 10, GAME_WIDTH - 10);
  const y = Phaser.Math.Clamp(marble.y + dy * scale, 10, GAME_HEIGHT - 10);
  return { x, y, pulled, travel: Math.hypot(x - marble.x, y - marble.y) };
}
