import type { Socket } from "socket.io-client";
import { Scene } from "phaser";
import { firstShotContact } from "../../../server/shot-contact.mjs";
import { AIM_SENSITIVITY, GAME_HEIGHT, GAME_WIDTH, MOVE_DURATION, TURN_SECONDS } from "../../constants";
import type { GameSettings } from "../../main";
import { Marble, RenderArgs, ShotImpact, System } from "../../system";
import { showImpact } from "../impact-effects";

const MIN_PULL_DISTANCE = 6;
const MIN_SHOT_DISTANCE = 8;

type TurnHud = {
  description: Phaser.GameObjects.Text;
  details: Phaser.GameObjects.Text;
  timer: Phaser.GameObjects.Text;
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
  private abortTimer: number | undefined;
  private readonly cleanup: (() => void)[] = [];

  constructor() {
    super("Game");
  }

  preload() {
    this.load.setPath("assets");
    this.load.image("marble_red", "marble_red.png");
    this.load.image("marble_green", "marble_green.png");
    this.load.image("hole", "hole.png");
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
    const marbleImages: Phaser.GameObjects.Image[] = [];
    const labels: Phaser.GameObjects.Text[] = [];
    const lionBadges: Phaser.GameObjects.Graphics[] = [];
    this.add.rectangle(300, 44, 580, 72, 0x192c25).setDepth(9);
    const description = this.add.text(22, 16, "", {
      color: "#f7f1df",
      fontSize: 24,
      fontStyle: "bold",
      maxLines: 1,
      wordWrap: { width: 320, useAdvancedWrap: true },
    }).setDepth(10);
    const details = this.add.text(22, 48, "", {
      color: "#f1cc83",
      fontSize: 22,
      fontStyle: "bold",
    }).setDepth(10);
    const timer = this.add.text(423, 18, "", {
      color: "#f7f1df",
      fontSize: 26,
      fontStyle: "bold",
    }).setOrigin(1, 0).setDepth(10);
    const activeRing = this.add.graphics().setDepth(2);
    activeRing.lineStyle(3, 0x315747).strokeCircle(0, 0, 17);
    activeRing.lineStyle(2, 0xdb9d33).strokeCircle(0, 0, 22);
    const goalRing = this.add.circle(0, 0, 25).setStrokeStyle(4, 0xdb9d33).setDepth(2);
    const goalNumber = this.add.text(0, 0, "", {
      color: "#ffe2a9",
      fontSize: 23,
      fontStyle: "bold",
      stroke: "#192c25",
      strokeThickness: 3,
    }).setOrigin(0.5).setDepth(3);
    const hud = { description, details, timer, activeRing, goalRing, goalNumber };
    this.add.text(18, 88, "구멍 +2  ·  타격 +1  ·  사자로 탈락시키기 +2", {
      color: "#31483b",
      fontSize: 18,
    }).setDepth(9);
    const powerText = this.add
      .text(10, 84, "", {
        color: "#f1cc83",
        fontSize: 18,
        fixedWidth: 580,
        backgroundColor: "#192c25",
        padding: { x: 8, y: 5 },
      })
      .setDepth(10)
      .setVisible(false);
    const backButton = this.add.container(516, 38).setDepth(20);
    const backBackground = this.add
      .rectangle(0, 0, 140, 46, 0xf1cc83, 1)
      .setStrokeStyle(2, 0x78663f)
      .setInteractive({ useHandCursor: true });
    const backLabel = this.add
      .text(0, 0, "메인으로", {
        color: "#1c251d",
        fontSize: 18,
        fontStyle: "bold",
      })
      .setOrigin(0.5);
    backButton.add([backBackground, backLabel]);
    backBackground.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      if (!pointer.wasTouch && pointer.button !== 0) return;
      if (
        this.settings.mode === "practice" ||
        this.system?.getSnapshot().state === "finished" ||
        window.confirm("게임을 나가면 현재 플레이어는 탈락 처리됩니다. 메인으로 이동할까요?")
      )
        this.settings.onExit?.();
    });
    const aimLine = this.add
      .line(0, 0, 0, 0, 0, 0x1d70ff, 0.8)
      .setDepth(4)
      .setLineWidth(6, 1)
      .setVisible(false);
    const pullLine = this.add
      .line(0, 0, 0, 0, 0, 0xff9f1c, 0.8)
      .setDepth(4)
      .setLineWidth(4, 1)
      .setVisible(false);
    const trajectory = this.add.graphics().setDepth(4).setVisible(false);
    const playerIds =
      this.settings.playerIds ??
      Array.from({ length: this.settings.playerCount }, (_, index) => index);
    let pendingShot: string | undefined;
    const system = new System(
      playerIds,
      (args) => {
        if (this.aim && (args.turn !== this.aim.turn || args.state !== "wait_move" || args.remainingSeconds === 0))
          this.cancelAim(aimLine, pullLine, trajectory, powerText);
        this.render(args, marbleImages, labels, lionBadges, hud);
      },
      this.settings.names,
      Boolean(this.settings.socket),
      (impact) => showImpact(this, impact),
      TURN_SECONDS[this.settings.difficulty ?? "normal"],
      this.settings.holes,
    );
    this.system = system;
    if (this.settings.socket && this.settings.initialState) {
      const initialState = this.settings.initialState as Parameters<System["applyServerState"]>[0];
      this.latestVersion = Math.max(this.latestVersion, initialState.version ?? 0);
      system.applyServerState(initialState);
    }

    const onState = (state: {
      version: number;
      gameId: number;
      turnId: number;
      turnPlayerId: number;
      deadline: number;
      pausedRemainingMs?: number;
      state: "wait_move" | "moving" | "paused" | "finished";
      marbles: Marble[];
      winnerId?: number;
    }) => {
      if (state.gameId !== this.settings.gameId || state.version <= this.latestVersion) return;
      this.latestVersion = state.version;
      this.settings.turnId = state.turnId;
      pendingShot = undefined;
      this.cancelAim(aimLine, pullLine, trajectory, powerText);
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
        description.setText(message);
      };
      this.socket.on("game:error", onError);
      this.cleanup.push(() => this.socket?.off("game:error", onError));
      const onTurn = (turn: { playerId: number; turnId: number; deadline: number }) => {
        this.settings.turnId = turn.turnId;
        this.cancelAim(aimLine, pullLine, trajectory, powerText);
        system.syncTurn(turn.playerId, Math.max(0, turn.deadline - Date.now()));
      };
      this.socket.on("game:turn", onTurn);
      this.cleanup.push(() => this.socket?.off("game:turn", onTurn));
      const onDisconnected = (data: { playerId: number; graceMs: number }) => {
        const player = system.getSnapshot().marbles.find((marble) => marble.id === data.playerId);
        description.setText(
          `${player?.name ?? `플레이어 ${data.playerId + 1}`}의 연결이 끊겼습니다. 재접속을 기다리는 중입니다. (30초)`,
        );
        this.cancelAim(aimLine, pullLine, trajectory, powerText);
      };
      const onReconnected = (data: { playerId: number }) => {
        const player = system.getSnapshot().marbles.find((marble) => marble.id === data.playerId);
        description.setText(
          `${player?.name ?? `플레이어 ${data.playerId + 1}`}가 다시 접속했습니다. 게임을 재개합니다.`,
        );
      };
      const onEliminated = (data: { playerId: number; reason: string }) => {
        const player = system.getSnapshot().marbles.find((marble) => marble.id === data.playerId);
        const reasonText =
          data.reason === "manual_leave"
            ? "게임에서 나가 탈락했습니다."
            : "복귀 시간이 만료되어 탈락했습니다.";
        description.setText(`${player?.name ?? `플레이어 ${data.playerId + 1}`}가 ${reasonText}`);
      };
      const onPaused = () => {
        this.cancelAim(aimLine, pullLine, trajectory, powerText);
        description.setText("연결이 끊긴 플레이어를 기다리는 중입니다. 게임이 일시정지되었습니다.");
      };
      const onResumed = () =>
        description.setText("플레이어가 다시 접속했습니다. 게임을 재개합니다.");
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
        description.setText(data.message);
        this.cancelAim(aimLine, pullLine, trajectory, powerText);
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
      const collisionLabel = contact?.kind === "marble" ? `\n예상 첫 충돌  ${contact.target.name}`
        : contact?.kind === "hole" ? `\n예상 첫 충돌  ${contact.target.id + 1}번 구멍` : "";
      powerText
        .setText(`당긴 거리 ${Math.round(pulled)} px  ·  예상 이동 ${Math.round(distance)} px  ·  힘 ${Math.round(travel / 2)}%${collisionLabel}`)
        .setVisible(true);
      const pathEnd = contact ?? end;
      aimLine.setTo(current.x, current.y, pathEnd.x, pathEnd.y).setVisible(travel >= MIN_SHOT_DISTANCE);
      pullLine.setTo(current.x, current.y, pointer.x, pointer.y).setVisible(true);
      if (travel < MIN_SHOT_DISTANCE) {
        trajectory.clear().setVisible(false);
        return;
      }
      drawTrajectory(current.x, current.y, pathEnd.x, pathEnd.y);
      trajectory.strokeCircle(end.x, end.y, 9);
      if (contact) {
        trajectory.lineStyle(4, 0xa93e20, 1);
        trajectory.strokeCircle(contact.target.x, contact.target.y, contact.kind === "hole" ? 31 : 23);
      }
    };
    const drawTrajectory = (
      startX: number,
      startY: number,
      endX: number,
      endY: number,
    ) => {
      trajectory.clear().setVisible(true);
      const length = Math.hypot(endX - startX, endY - startY);
      const unitX = (endX - startX) / (length || 1);
      const unitY = (endY - startY) / (length || 1);
      trajectory.lineStyle(2, 0x1359ae, 1);
      for (let distance = 25; distance < length - 10; distance += 25) {
        const x = startX + unitX * distance;
        const y = startY + unitY * distance;
        trajectory.lineBetween(x - unitY * 5, y + unitX * 5, x + unitY * 5, y - unitX * 5);
      }
    };
    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      if (this.aborted || this.aim || pendingShot || (!pointer.wasTouch && pointer.button !== 0)) return;
      const snapshot = system.getSnapshot();
      const current = snapshot.marbles.find((marble) => marble.id === snapshot.turn);
      if (!current || !current.alive || snapshot.state !== "wait_move" || snapshot.remainingSeconds === 0) return;
      if (this.settings.mode === "multi" && current.id !== this.settings.playerId) return;
      if (Math.hypot(pointer.x - current.x, pointer.y - current.y) > 40) return;
      this.aim = { pointerId: pointer.id, turn: current.id, x: pointer.x, y: pointer.y };
      updateAim(pointer);
    });
    this.input.on("pointermove", updateAim);
    const shoot = (pointer: Phaser.Input.Pointer) => {
      const aim = this.aim;
      if (!aim || aim.pointerId !== pointer.id || (!pointer.wasTouch && pointer.button !== 0)) return;
      this.cancelAim(aimLine, pullLine, trajectory, powerText);
      if (pointer.wasCanceled || Math.hypot(pointer.x - aim.x, pointer.y - aim.y) < MIN_PULL_DISTANCE) return;
      const snapshot = system.getSnapshot();
      const current = snapshot.marbles.find((marble) => marble.id === snapshot.turn);
      if (
        !current || snapshot.state !== "wait_move" || snapshot.remainingSeconds === 0 ||
        aim.turn !== snapshot.turn ||
        (this.settings.mode === "multi" && current?.id !== this.settings.playerId)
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
    const onBlur = () => this.cancelAim(aimLine, pullLine, trajectory, powerText);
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

  private cancelAim(
    aimLine: Phaser.GameObjects.Line,
    pullLine: Phaser.GameObjects.Line,
    trajectory: Phaser.GameObjects.Graphics,
    powerText: Phaser.GameObjects.Text,
  ) {
    this.aim = undefined;
    aimLine.setVisible(false);
    pullLine.setVisible(false);
    trajectory.clear().setVisible(false);
    powerText.setVisible(false);
  }

  private render(
    args: RenderArgs,
    marbleImages: Phaser.GameObjects.Image[],
    labels: Phaser.GameObjects.Text[],
    lionBadges: Phaser.GameObjects.Graphics[],
    { description, details, timer, activeRing, goalRing, goalNumber }: TurnHud,
  ) {
    if (marbleImages.length === 0) {
      args.marbles.forEach(() => {
        marbleImages.push(this.add.image(0, 0, "marble_green").setDepth(1));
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
      args.holes.forEach((hole) => this.add.image(hole.x, hole.y, "hole"));
    }

    const current = args.marbles.find((marble) => marble.id === args.turn);
    const playing = args.state !== "finished" && Boolean(current?.alive);
    const goal = playing && current && !current.lion ? args.holes[current.hole] : undefined;
    description.setText(
      args.winner
        ? `${args.winner.name}님이 우승했습니다!`
        : args.state === "paused"
          ? "재접속을 기다리는 중"
          : playing && current
            ? current.id === this.settings.playerId && this.settings.mode === "multi"
              ? `내 차례 · ${current.name}` : `${current.name}님의 차례`
            : "게임이 종료되었습니다.",
    );
    details.setText(
      playing && current
        ? `점수 ${current.score}점  ·  ${current.lion ? "사자구슬" : `사자 변신까지 ${Math.max(0, args.holes.length - current.hole)}개`}`
        : "",
    );
    timer
      .setText(args.state === "paused" ? "일시정지" : playing ? `${args.remainingSeconds}초` : "")
      .setColor(playing && args.state !== "paused" && args.remainingSeconds <= 3 ? "#ffb49a" : "#f7f1df");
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
      image.setPosition(marble.x, marble.y).setTexture(marble.lion ? "marble_red" : "marble_green");
      image.setAlpha(marble.alive ? 1 : 0);
      lionBadges[i].setPosition(marble.x, marble.y).setVisible(marble.alive && marble.lion);
      label.setPosition(marble.x, marble.y - 18).setText(`${marble.name} · ${marble.score}`);
      label.setAlpha(marble.alive ? (marble.id === args.turn ? 1 : 0.65) : 0);
    });

    if (args.state === "finished" && !this.children.getByName("scoreboard")) {
      this.showScoreboard(args.marbles, args.winner);
      this.settings.onFinished?.();
    }
  }

  private showScoreboard(marbles: Marble[], winner?: Marble) {
    const ranked = marbles.filter((marble) => !marble.eliminated).sort((a, b) => b.score - a.score);
    const board = [
      ...ranked.map((marble, index) => `${index + 1}. ${marble.name}  ${marble.score}점`),
      ...marbles.filter((marble) => marble.eliminated).map((marble) => `이탈 · ${marble.name}  ${marble.score}점`),
    ].join("\n");
    const reason = !winner ? "우승자 없음"
      : ranked.length === 1 && marbles.length > 1 ? `${winner.name}님 우승 · 상대 이탈`
        : ranked.filter((marble) => marble.score === winner.score).length > 1
          ? `${winner.name}님 우승 · 동점 시 참가 순서 우선`
          : `${winner.name}님 우승 · 최고 점수 ${winner.score}점`;
    this.add
      .text(300, 650, `최종 순위\n${reason}\n\n${board}`, {
        color: "#f7f1df",
        fontSize: 28,
        align: "center",
        backgroundColor: "#192c25",
        padding: { x: 24, y: 20 },
        wordWrap: { width: 500, useAdvancedWrap: true },
      })
      .setName("scoreboard")
      .setOrigin(0.5)
      .setDepth(20);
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
