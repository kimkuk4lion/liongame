import { io, Socket } from "socket.io-client";
import StartGame from "./game/main";
import type { Game as PhaserGame } from "phaser";
import { TURN_SECONDS, type Difficulty } from "./constants";
import type { Hole, Marble, RenderArgs } from "./system";
import { DEFAULT_HOLES, MAX_HOLES, MIN_HOLES, randomHoles } from "../server/round-layout.mjs";
import { openLoginPage, readAccountSession, showLeaderboard, showProfile } from "./account-ui";
import { showShop } from "./shop-ui";
import { findSkin } from "../server/skins.mjs";
import { recordBestScore } from "./best-score";

export type GameSettings = {
  mode: "practice" | "multi" | "single";
  aiDifficulty?: Difficulty;
  playerCount: number;
  names: string[];
  playerIds?: number[];
  roomId?: string;
  gameId?: number;
  initialState?: unknown;
  serverUrl: string;
  playerId?: number;
  reconnectToken?: string;
  turnId?: number;
  socket?: Socket;
  difficulty?: Difficulty;
  holes?: readonly Hole[];
  marbleSkins?: (string | null)[];
  backgroundSkin?: string | null;
  hostId?: number;
  rematchReady?: boolean;
  onHudUpdate?: (state: RenderArgs) => void;
  onHudNotice?: (message: string) => void;
  onAimUpdate?: (metrics?: string, contact?: string) => void;
  onFinished?: (marbles: Marble[], winner?: Marble) => void;
  onReady?: () => void;
  onExit?: () => void;
  onAbort?: () => void;
};

type LobbyRoom = {
  roomId: string;
  title: string;
  count: number;
  maxPlayers: number;
  creatorName: string;
  difficulty: Difficulty;
  holeCount: number;
};
const ROOMS_PER_PAGE = 5;
const aiOptions = '<option value="easy">쉬움</option><option value="normal" selected>중간</option><option value="hard">어려움</option>';
const difficultyLabels: Record<Difficulty, string> = {
  easy: "쉬움",
  normal: "보통",
  hard: "어려움",
};
const difficultyOptions = (Object.keys(TURN_SECONDS) as Difficulty[])
  .map(
    (value) =>
      `<option value="${value}" ${value === "normal" ? "selected" : ""}>${difficultyLabels[value]} · ${TURN_SECONDS[value]}초</option>`,
  )
  .join("");

const holeOptions = Array.from({ length: MAX_HOLES - MIN_HOLES + 1 }, (_, index) => {
  const count = MIN_HOLES + index;
  return `<option value="${count}" ${count === DEFAULT_HOLES ? "selected" : ""}>${count}개</option>`;
}).join("");

function roomSettings({ difficulty = "normal", holeCount = DEFAULT_HOLES }: LobbyRoom) {
  return `구멍 ${holeCount}개 · ${difficultyLabels[difficulty]} ${TURN_SECONDS[difficulty]}초`;
}

type WaitingRoomUpdate = LobbyRoom & {
  hostId: number;
  players?: { id: number; name: string; isHost: boolean; ready: boolean; connected: boolean }[];
  status: string;
  rematchReady?: boolean;
};

type GameStartPayload = {
  roomId: string;
  gameId: number;
  playerId: number;
  turnId: number;
  deadline?: number;
  difficulty?: Difficulty;
  aiDifficulty?: Difficulty;
  holes?: Hole[];
  hostId?: number;
  rematchReady?: boolean;
  players: { id: number; name: string; skin?: string | null }[];
  state: unknown;
};

const SERVER_URL = import.meta.env.VITE_SOCKET_URL || location.origin;
let socket: Socket | undefined;
let game: PhaserGame | undefined;
let disposeRound: (() => void) | undefined;
let screenGeneration = 0;
let screen: "main" | "waiting" | "playing" = "main";
let roomSession: { roomId: string; playerId: number; token?: string } | undefined;
let navigationTimer: number | undefined;
let backgroundSkin: string | null = null;
let accountName: string | undefined;

function clearNavigationTimer() {
  if (navigationTimer !== undefined) {
    window.clearTimeout(navigationTimer);
    navigationTimer = undefined;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  void showLobby();
});

async function showLobby(notice = "") {
  clearNavigationTimer();
  const generation = ++screenGeneration;
  screen = "main";
  roomSession = undefined;
  disposeRound?.();
  game?.destroy(true);
  game = undefined;
  socket?.disconnect();
  socket = undefined;
  const root = document.getElementById("game-container");
  if (!root) return;
  root.classList.remove("game-active");
  root.innerHTML =
    '<main class="lobby"><p class="status" role="status">로그인 상태를 확인 중입니다…</p></main>';
  const session = await readAccountSession().catch(() => null);
  if (generation !== screenGeneration) return;
  if (!session?.member) {
    openLoginPage(new URLSearchParams(location.search).get("login") ?? undefined);
    return;
  }
  backgroundSkin = session.member.backgroundSkin ?? null;
  accountName = session.member.nickname;
  root.innerHTML = `
    <main class="lobby">
      <div class="home">
        <header class="home-account" aria-label="내 계정">
          <div id="account-actions"><img src="./assets/stitch-lion.png" alt="" class="account-avatar"><strong id="account-nickname"></strong></div>
          <button id="my-page" class="secondary-button" type="button">마이페이지</button>
        </header>
        <section class="hero home-hero" aria-label="사자구슬게임 소개">
          <div class="hero-art" aria-hidden="true"></div>
          <div class="hero-copy">
          <h1>사자구슬게임</h1>
          <p class="subtitle">제한 시간 안에 조준하고 상대 구슬을 밀어내세요.</p>
          </div>
        </section>
        <section class="mode-grid" aria-label="게임 모드">
          <article class="panel mode-card">
            <h2>싱글 플레이</h2>
            <p>난이도를 선택하고 AI 구슬 하나와 1대1로 대결하세요.</p>
            <button id="single" type="button">AI 대전 시작</button>
          </article>
          <article class="panel mode-card">
            <h2>연습 모드</h2>
            <p>구슬 4개로 조준과 힘 조절을 익혀보세요.</p>
            <button id="practice" type="button">연습 시작</button>
          </article>
          <article class="panel mode-card">
            <h2>멀티플레이</h2>
            <p>대기실에서 방을 만들거나 참가해 2~4인 대전을 즐기세요.</p>
            <button id="multi" class="teal-button" type="button">멀티플레이 입장</button>
          </article>
        </section>
        <nav class="shell-nav" aria-label="주 메뉴">
          <span aria-current="page">로비</span>
          <button id="leaderboard" type="button">순위표</button>
          <button id="shop" type="button">상점</button>
        </nav>
        <p id="home-status" class="status" role="status"></p>
      </div>
    </main>`;
  const practice = root.querySelector<HTMLButtonElement>("#practice")!;
  const multi = root.querySelector<HTMLButtonElement>("#multi")!;
  const status = root.querySelector<HTMLElement>("#home-status")!;
  root.querySelector("#account-nickname")!.textContent = session.member.nickname;
  status.textContent = notice;
  practice.onclick = () => showPracticeSetup(root);
  root.querySelector<HTMLButtonElement>("#single")!.onclick = () => showSingleSetup(root);
  multi.onclick = () => showMultiplayer(root);
  root.querySelector("#my-page")?.addEventListener("click", () => {
    socket?.disconnect();
    socket = undefined;
    showProfile(
      root,
      () => showLobby(),
      () => {
        clearSession();
        openLoginPage("logout");
      },
    );
  });
  const openLeaderboard = () => {
    socket?.disconnect();
    socket = undefined;
    showLeaderboard(root, () => showLobby(), openShop);
  };
  const openShop = () => {
    socket?.disconnect();
    socket = undefined;
    showShop(
      root,
      () => showLobby(),
      openLeaderboard,
      (equipped) => {
        backgroundSkin = equipped.background;
      },
    );
  };
  root.querySelector("#leaderboard")?.addEventListener("click", openLeaderboard);
  root.querySelector("#shop")?.addEventListener("click", openShop);
}

function showSingleSetup(root: HTMLElement) {
  root.innerHTML = `
    <main class="lobby"><div class="flow">
      <button id="single-back" class="back-button" type="button">← 메인으로</button>
      <h1>싱글 플레이</h1>
      <form id="single-settings" class="panel">
        <label for="single-ai">AI 난이도</label>
        <select id="single-ai" name="difficulty">${aiOptions}</select>
        <label for="single-holes">구멍 개수</label>
        <select id="single-holes" name="holeCount">${holeOptions}</select>
        <button type="submit">1대1 시작</button>
        <p class="status" role="status"></p>
      </form>
    </div></main>`;
  root.querySelector<HTMLButtonElement>("#single-back")!.onclick = () => void showLobby();
  const form = root.querySelector<HTMLFormElement>("#single-settings")!;
  const button = form.querySelector("button")!;
  const status = form.querySelector("p")!;
  form.onsubmit = (event) => {
    event.preventDefault();
    if (button.disabled) return;
    const values = new FormData(form);
    button.disabled = true;
    void startSolo("single", button, status, String(values.get("difficulty")), Number(values.get("holeCount")));
  };
}

function showPracticeSetup(root: HTMLElement) {
  root.innerHTML = `
    <main class="lobby"><div class="flow">
      <button id="practice-back" class="back-button" type="button">← 메인으로</button>
      <h1>연습 모드</h1>
      <form id="practice-settings" class="panel">
        <label for="practice-difficulty">난이도</label>
        <select id="practice-difficulty" name="difficulty">${difficultyOptions}</select>
        <label for="practice-hole-count">구멍 개수</label>
        <select id="practice-hole-count" name="holeCount">${holeOptions}</select>
        <button type="submit">연습 시작</button>
        <p class="status" role="status"></p>
      </form>
    </div></main>`;
  root.querySelector<HTMLButtonElement>("#practice-back")!.onclick = () => {
    void showLobby();
  };
  const form = root.querySelector<HTMLFormElement>("#practice-settings")!;
  const button = form.querySelector("button")!;
  const status = form.querySelector("p")!;
  form.onsubmit = (event) => {
    event.preventDefault();
    if (button.disabled) return;
    const values = new FormData(form);
    button.disabled = true;
    void startSolo(
      "practice",
      button,
      status,
      String(values.get("difficulty")),
      Number(values.get("holeCount")),
    );
  };
}

async function startSolo(
  mode: "single" | "practice",
  button: HTMLButtonElement,
  status: HTMLElement,
  difficulty: string,
  holeCount: number,
) {
  const current = io(SERVER_URL, { reconnection: false, withCredentials: true, timeout: 4000 });
  socket = current;
  current.on("connect_error", (error) => {
    if (button.isConnected && error.message === "AUTH_REQUIRED") openLoginPage();
  });
  const label = mode === "single" ? "싱글 플레이" : "연습 경기";
  status.textContent = `${label}를 준비 중입니다…`;
  try {
    const result = await current
      .timeout(5000)
      .emitWithAck(`${mode}:start`, { difficulty, holeCount });
    if (!button.isConnected) {
      current.disconnect();
      return;
    }
    if (!result?.ok) throw new Error(result?.error || `${label}를 시작할 수 없습니다.`);
    const round: GameStartPayload = result.round;
    screen = "playing";
    current.on("disconnect", () => {
      if (socket === current && screen === "playing") {
        showLobby(`${label} 연결이 끊겼습니다.`);
      }
    });
    start({
      mode,
      playerCount: round.players.length,
      names: round.players.map((player) => player.name),
      marbleSkins: round.players.map((player) => player.skin ?? null),
      playerIds: round.players.map((player) => player.id),
      roomId: round.roomId,
      gameId: round.gameId,
      playerId: round.playerId,
      turnId: round.turnId,
      hostId: round.hostId,
      difficulty: round.difficulty,
      aiDifficulty: round.aiDifficulty,
      holes: round.holes,
      rematchReady: round.rematchReady,
      initialState: round.state,
      serverUrl: SERVER_URL,
      socket: current,
    });
  } catch (error) {
    current.disconnect();
    if (button.isConnected) {
      button.disabled = false;
      status.textContent =
        error instanceof Error ? error.message : `${label}를 시작할 수 없습니다.`;
    }
  }
}

function showMultiplayer(root: HTMLElement) {
  socket?.disconnect();
  clearNavigationTimer();
  screen = "waiting";
  root.classList.remove("game-active");
  root.innerHTML = `
    <main class="lobby">
      <div class="flow">
        <button id="main-cancel" class="back-button" type="button">← 메인으로</button>
        <h1>멀티플레이 대기실</h1>
        <div id="room-setup" class="lobby-sections">
          <section class="panel" aria-labelledby="room-list-title">
            <div class="room-list-heading">
              <h2 id="room-list-title">방 목록</h2>
              <button id="open-create-room" type="button">방 만들기</button>
            </div>
            <p id="room-list-empty" class="room-hint" role="status">방 목록을 불러오는 중입니다…</p>
            <ul id="room-list" class="room-list"></ul>
            <nav id="room-pagination" class="room-pagination" aria-label="방 목록 페이지" hidden>
              <button id="previous-room-page" class="secondary-button" type="button">이전</button>
              <span id="room-page-status" role="status"></span>
              <button id="next-room-page" class="secondary-button" type="button">다음</button>
            </nav>
          </section>
          <dialog id="create-room-dialog" aria-labelledby="create-room-title">
          <form id="create-room" class="panel room-create">
            <h2 id="create-room-title">방 만들기</h2>
            <div class="room-field room-title-field">
              <label for="room-title">방 제목</label>
              <input id="room-title" name="title" maxlength="40" required>
            </div>
            <div class="room-field">
              <label for="count">최대 인원</label>
              <select id="count" name="count"><option value="2">2명</option><option value="3">3명</option><option value="4">4명</option></select>
            </div>
            <div class="room-field">
              <label for="room-hole-count">구멍 개수</label>
              <select id="room-hole-count" name="holeCount">${holeOptions}</select>
            </div>
            <div class="room-field">
              <label for="room-difficulty">난이도</label>
              <select id="room-difficulty" name="difficulty">${difficultyOptions}</select>
            </div>
            <p id="create-room-status" class="room-hint" role="status"></p>
            <div class="dialog-actions">
              <button id="cancel-create-room" class="secondary-button" type="button">취소</button>
              <button id="create" type="submit" disabled>방 만들기</button>
            </div>
          </form>
          </dialog>
        </div>
        ${waitingPanel(true)}
        <p id="lobby-status" class="status" role="status">서버에 연결 중입니다…</p>
      </div>
    </main>`;
  const generation = ++screenGeneration;
  socket = io(SERVER_URL, {
    autoConnect: false,
    withCredentials: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  });
  const currentSocket = socket;
  const status = root.querySelector("#lobby-status") as HTMLElement;
  let currentRoomId = roomSession?.roomId ?? "";
  let requestPending = false;
  let leavingToMain = false;
  let latestWaitingRoomUpdate: WaitingRoomUpdate | undefined;
  const publicRooms = new Map<string, LobbyRoom>();
  const createButton = root.querySelector<HTMLButtonElement>("#create")!;
  const createDialog = root.querySelector<HTMLDialogElement>("#create-room-dialog")!;
  const createStatus = root.querySelector<HTMLElement>("#create-room-status")!;
  root.querySelector<HTMLButtonElement>("#open-create-room")!.onclick = () => {
    createStatus.textContent = "";
    createDialog.showModal();
  };
  root.querySelector<HTMLButtonElement>("#cancel-create-room")!.onclick = () =>
    createDialog.close();
  const roomList = root.querySelector<HTMLUListElement>("#room-list")!;
  const roomListEmpty = root.querySelector<HTMLElement>("#room-list-empty")!;
  const pagination = root.querySelector<HTMLElement>("#room-pagination")!;
  const previousPage = root.querySelector<HTMLButtonElement>("#previous-room-page")!;
  const nextPage = root.querySelector<HTMLButtonElement>("#next-room-page")!;
  const pageStatus = root.querySelector<HTMLElement>("#room-page-status")!;
  let roomPage = 0;
  const renderRoomList = () => {
    const focusedRoom =
      document.activeElement instanceof HTMLButtonElement
        ? document.activeElement.dataset.roomId
        : undefined;
    const pageCount = Math.max(1, Math.ceil(publicRooms.size / ROOMS_PER_PAGE));
    roomPage = Math.max(0, Math.min(roomPage, pageCount - 1));
    const firstRoom = roomPage * ROOMS_PER_PAGE;
    // The server sends rooms in creation order and Map updates preserve each room's position.
    const visibleRooms = Array.from(publicRooms.values())
      .reverse()
      .slice(firstRoom, firstRoom + ROOMS_PER_PAGE);
    const rows = visibleRooms.map((room) => {
      const row = document.createElement("li");
      const details = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = room.title;
      const description = document.createElement("span");
      description.textContent = `개설자 ${room.creatorName} · ${room.count}/${room.maxPlayers}명`;
      const rules = document.createElement("span");
      rules.textContent = roomSettings(room);
      details.append(title, description, rules);
      const join = document.createElement("button");
      join.type = "button";
      join.className = "room-join";
      join.dataset.roomId = room.roomId;
      const isFull = room.count >= room.maxPlayers;
      join.disabled = isFull || !currentSocket.connected || requestPending;
      join.textContent = isFull ? "정원 마감" : "입장";
      join.setAttribute("aria-label", `${room.title} ${join.textContent}`);
      row.append(details, join);
      return row;
    });
    roomList.replaceChildren(...rows);
    roomListEmpty.hidden = rows.length > 0;
    roomListEmpty.textContent = currentSocket.connected
      ? "대기 중인 방이 없습니다."
      : "서버에 연결 중입니다…";
    const pageLabel = `${roomPage + 1} / ${pageCount} 페이지`;
    if (pageStatus.textContent !== pageLabel) pageStatus.textContent = pageLabel;
    pagination.hidden = pageCount <= 1;
    previousPage.disabled = roomPage === 0;
    nextPage.disabled = roomPage >= pageCount - 1;
    if (focusedRoom) {
      Array.from(roomList.querySelectorAll("button"))
        .find((button) => button.dataset.roomId === focusedRoom && !button.disabled)
        ?.focus();
    }
  };
  previousPage.addEventListener("click", () => {
    roomPage -= 1;
    renderRoomList();
  });
  nextPage.addEventListener("click", () => {
    roomPage += 1;
    renderRoomList();
  });
  const setActions = (disabled: boolean) => {
    requestPending = disabled;
    createButton.disabled = disabled || !currentSocket.connected;
    renderRoomList();
  };
  const onRoomList = (rooms: LobbyRoom[]) => {
    if (generation !== screenGeneration || leavingToMain) return;
    publicRooms.clear();
    rooms.forEach((room) => publicRooms.set(room.roomId, room));
    renderRoomList();
  };
  const onLobbyRoom = ({ roomId, room }: { roomId: string; room?: LobbyRoom }) => {
    if (generation !== screenGeneration || leavingToMain) return;
    if (room) publicRooms.set(roomId, room);
    else publicRooms.delete(roomId);
    renderRoomList();
  };
  currentSocket.on("lobby:rooms", onRoomList);
  currentSocket.on("lobby:room", onLobbyRoom);
  const cancel = root.querySelector<HTMLButtonElement>("#main-cancel")!;
  const leave = (returnToLobby: boolean) => {
    if (leavingToMain) return;
    leavingToMain = true;
    clearNavigationTimer();
    clearSession();
    roomSession = undefined;
    const targetRoomId = currentRoomId;
    let completed = false;
    const finish = () => {
      if (completed || generation !== screenGeneration) return;
      completed = true;
      clearNavigationTimer();
      if (returnToLobby) showMultiplayer(root);
      else showLobby();
    };
    if (currentSocket.connected && targetRoomId) {
      navigationTimer = window.setTimeout(finish, 800);
      currentSocket.emit("room:leave", { roomId: targetRoomId }, finish);
    } else {
      finish();
    }
  };
  const leaveAndReturnToLobby = () => leave(true);
  cancel.addEventListener("click", () => leave(false));
  root.querySelector("#waiting-leave")?.addEventListener("click", leaveAndReturnToLobby);
  currentSocket.on("connect", () => {
    if (generation !== screenGeneration || leavingToMain) return;
    if (screen === "waiting") currentSocket.emit("lobby:watch");
    const session = roomSession
      ? {
          roomId: roomSession.roomId,
          playerId: roomSession.playerId,
          reconnectToken: roomSession.token ?? "",
        }
      : readSession();
    if (session?.roomId && session.reconnectToken) {
      setActions(true);
      currentRoomId = session.roomId;
      roomSession = {
        roomId: session.roomId,
        playerId: session.playerId,
        token: session.reconnectToken,
      };
      status.textContent = "이전 세션을 확인 중입니다...";
      currentSocket.emit(
        "room:rejoin",
        session,
        (result: {
          ok: boolean;
          error?: string;
          playerId?: number;
          status?: "waiting" | "playing" | "finished";
          room?: WaitingRoomUpdate;
          gameStartData?: GameStartPayload;
        }) => {
          if (generation !== screenGeneration || screen !== "waiting" || leavingToMain) return;
          if (!result?.ok) {
            roomSession = undefined;
            clearSession();
            status.textContent = result?.error || "재접속 세션이 만료되었습니다.";
            currentRoomId = "";
            setActions(false);
            return;
          }
          roomSession = {
            roomId: session.roomId,
            playerId: result.playerId ?? session.playerId,
            token: session.reconnectToken,
          };
          saveSession(session.roomId, result.playerId ?? session.playerId, session.reconnectToken);
          if (result.status === "waiting") {
            const room = result.room ?? latestWaitingRoomUpdate;
            if (room) onRoomUpdate(room);
          } else if (result.gameStartData) {
            onStart(result.gameStartData);
          } else {
            status.textContent = "진행 중 게임 상태를 복구 중입니다...";
          }
        },
      );
    } else {
      status.textContent = "";
      setActions(false);
    }
  });
  currentSocket.on("disconnect", () => {
    if (generation === screenGeneration && screen === "waiting" && !leavingToMain) {
      requestPending = false;
      createButton.disabled = true;
      root
        .querySelectorAll<HTMLButtonElement>(
          "#room-ready, #lobby-start-button, #waiting-settings button",
        )
        .forEach((button) => {
          button.disabled = true;
        });
      publicRooms.clear();
      renderRoomList();
      (createDialog.open ? createStatus : status).textContent =
        "서버 연결이 끊겼습니다. 다시 연결하는 중입니다…";
    }
  });
  const onReconnectAttempt = () => {
    if (generation === screenGeneration && screen === "waiting")
      status.textContent = "서버에 재접속 중...";
  };
  currentSocket.io.on("reconnect_attempt", onReconnectAttempt);
  currentSocket.on("connect_error", (error) => {
    if (error.message === "AUTH_REQUIRED") {
      if (status.isConnected) openLoginPage();
      return;
    }
    status.textContent = "멀티플레이 서버에 연결할 수 없습니다. 다시 시도하는 중입니다…";
  });
  const onCreated = (room: { roomId: string; playerId: number; reconnectToken: string }) => {
    if (generation !== screenGeneration || leavingToMain) return;
    currentRoomId = room.roomId;
    roomSession = { roomId: room.roomId, playerId: room.playerId, token: room.reconnectToken };
    saveSession(room.roomId, room.playerId, room.reconnectToken);
  };
  const onRoomUpdate = (room: WaitingRoomUpdate) => {
    if (generation !== screenGeneration || screen !== "waiting" || leavingToMain) return;
    latestWaitingRoomUpdate = room;
    currentRoomId = room.roomId;
    if (createDialog.open) createDialog.close();
    renderWaitingRoom(root, currentSocket, room, status);
  };
  const onStart = (data: GameStartPayload) => {
    if (generation !== screenGeneration || screen !== "waiting" || leavingToMain) return;
    dispose();
    screen = "playing";
    start({
      mode: "multi",
      playerCount: data.players.length,
      names: data.players.map((player) => player.name),
      marbleSkins: data.players.map((player) => player.skin ?? null),
      playerIds: data.players.map((player) => player.id),
      roomId: data.roomId,
      gameId: data.gameId,
      playerId: data.playerId,
      hostId: data.hostId,
      difficulty: data.difficulty,
      holes: data.holes,
      rematchReady: data.rematchReady,
      reconnectToken: roomSession?.token,
      turnId: data.turnId,
      initialState: data.state,
      serverUrl: SERVER_URL,
      socket: currentSocket,
      onAbort: () => {
        if (generation === screenGeneration && screen === "playing") {
          showWaiting(
            root,
            currentSocket,
            currentRoomId,
            generation,
            leaveAndReturnToLobby,
            latestWaitingRoomUpdate,
          );
        }
      },
      onExit: leaveAndReturnToLobby,
    });
  };
  const onError = (message: string) => {
    if (generation !== screenGeneration || leavingToMain) return;
    (createDialog.open ? createStatus : status).textContent = message;
    setActions(false);
  };
  currentSocket.on("room:created", onCreated);
  currentSocket.on("room:update", onRoomUpdate);
  currentSocket.on("game:start", onStart);
  currentSocket.on("game:error", onError);
  const dispose = () => {
    currentSocket.off("room:created", onCreated);
    currentSocket.off("room:update", onRoomUpdate);
    currentSocket.off("game:start", onStart);
    currentSocket.off("game:error", onError);
    currentSocket.off("lobby:rooms", onRoomList);
    currentSocket.off("lobby:room", onLobbyRoom);
    currentSocket.emit("lobby:unwatch");
    currentSocket.io.off("reconnect_attempt", onReconnectAttempt);
  };
  currentSocket.connect();
  root.querySelector<HTMLFormElement>("#create-room")?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!currentSocket.connected || requestPending) return;
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const title = String(form.get("title") ?? "").trim();
    if (!title) {
      createStatus.textContent = "방 제목을 입력해 주세요.";
      return;
    }
    setActions(true);
    createStatus.textContent = "방을 만드는 중입니다…";
    currentSocket.emit(
      "room:create",
      {
        title,
        maxPlayers: Number(form.get("count")),
        difficulty: form.get("difficulty"),
        holeCount: Number(form.get("holeCount")),
      },
      (result: { ok: boolean; error?: string; playerId?: number; reconnectToken?: string }) => {
        if (!result?.ok) onError(result?.error || "방 생성에 실패했습니다.");
      },
    );
  });
  roomList.addEventListener("click", (event) => {
    const join = (event.target as HTMLElement).closest<HTMLButtonElement>(".room-join");
    const targetRoomId = join?.dataset.roomId;
    if (!targetRoomId || join.disabled) return;
    if (!currentSocket.connected || requestPending) return;
    setActions(true);
    currentSocket.emit(
      "room:join",
      { roomId: targetRoomId },
      (result: { ok: boolean; playerId?: number; reconnectToken?: string; error?: string }) => {
        if (generation !== screenGeneration || leavingToMain) return;
        if (result?.ok && result.playerId !== undefined && result.reconnectToken) {
          roomSession = {
            roomId: targetRoomId,
            playerId: result.playerId,
            token: result.reconnectToken,
          };
          saveSession(targetRoomId, result.playerId, result.reconnectToken);
          if (latestWaitingRoomUpdate) onRoomUpdate(latestWaitingRoomUpdate);
        } else onError(result?.error || "방 참여에 실패했습니다.");
      },
    );
  });
}

function waitingPanel(hidden = false) {
  return `
    <section id="waiting-panel" class="panel" aria-label="대기방" ${hidden ? "hidden" : ""}>
      <div class="room-summary">
        <div><span class="field-label">방 제목</span><strong id="waiting-title" class="waiting-title">—</strong></div>
        <span id="waiting-count"></span>
      </div>
      <p id="waiting-rules" class="room-hint"></p>
      <ul id="waiting-players" class="player-list" aria-label="참가자"></ul>
      <div class="waiting-actions">
        <p id="waiting-next" class="room-hint" role="status"></p>
        <button id="room-ready" type="button" hidden>준비하기</button>
        <button id="lobby-start-button" type="button" hidden>게임 시작</button>
      </div>
      <p id="waiting-unsaved" class="room-hint" role="status" hidden>경기를 시작하기 전에 변경한 설정을 적용해 주세요.</p>
      <details id="waiting-settings-panel" class="settings-disclosure" hidden>
      <summary>경기 설정</summary>
      <form id="waiting-settings" class="waiting-settings" hidden>
        <div class="room-field">
          <label for="waiting-difficulty">난이도</label>
          <select id="waiting-difficulty" name="difficulty">${difficultyOptions}</select>
        </div>
        <div class="room-field">
          <label for="waiting-hole-count">구멍 개수</label>
          <select id="waiting-hole-count" name="holeCount">${holeOptions}</select>
        </div>
        <button type="submit">설정 적용</button>
      </form>
      </details>
      <button id="waiting-leave" class="secondary-button" type="button">방 나가기</button>
    </section>`;
}

function renderWaitingRoom(
  root: HTMLElement,
  socket: Socket,
  room: WaitingRoomUpdate,
  status: HTMLElement,
) {
  root.querySelector("#room-setup")?.setAttribute("hidden", "");
  root.querySelector("#main-cancel")?.setAttribute("hidden", "");
  root.querySelector("#waiting-panel")?.removeAttribute("hidden");
  root.querySelector("h1")!.textContent = "대기방";
  root.querySelector("#waiting-title")!.textContent = room.title;
  root.querySelector("#waiting-count")!.textContent = `${room.count} / ${room.maxPlayers}명`;
  root.querySelector("#waiting-rules")!.textContent = roomSettings(room);
  const players = (room.players ?? []).map((player) => {
    const row = document.createElement("li");
    const avatar = document.createElement("span");
    avatar.className = "player-avatar";
    avatar.setAttribute("aria-hidden", "true");
    avatar.textContent = Array.from(player.name)[0] ?? "?";
    const name = document.createElement("strong");
    name.textContent = player.name;
    const badge = document.createElement("span");
    badge.textContent = !player.connected
      ? "연결 끊김"
      : player.isHost
        ? "방장"
        : player.ready
          ? "준비 완료"
          : "준비 중";
    row.append(avatar, name, badge);
    return row;
  });
  if (room.status === "waiting") {
    for (let i = players.length; i < room.maxPlayers; i += 1) {
      const row = document.createElement("li");
      row.className = "player-slot-empty";
      row.textContent = "빈 자리";
      players.push(row);
    }
  }
  root.querySelector("#waiting-players")!.replaceChildren(...players);
  const button = root.querySelector<HTMLButtonElement>("#lobby-start-button")!;
  const readyButton = root.querySelector<HTMLButtonElement>("#room-ready")!;
  const me = room.players?.find((player) => player.id === roomSession?.playerId);
  const isHost = me?.isHost;
  const isFull = room.count >= room.maxPlayers;
  const allReady = room.players?.every((player) => player.connected && player.ready);
  const unready =
    room.players?.filter((player) => !player.isHost && (!player.connected || !player.ready))
      .length ?? 0;
  const waiting = room.status === "waiting";
  const settingsForm = root.querySelector<HTMLFormElement>("#waiting-settings")!;
  const settingsPanel = root.querySelector<HTMLDetailsElement>("#waiting-settings-panel")!;
  const difficultyInput = settingsForm.querySelector<HTMLSelectElement>("#waiting-difficulty")!;
  const holeInput = settingsForm.querySelector<HTMLSelectElement>("#waiting-hole-count")!;
  const saveSettings = settingsForm.querySelector("button")!;
  const savedDifficulty = room.difficulty ?? "normal";
  const savedHoleCount = String(room.holeCount ?? DEFAULT_HOLES);
  const currentSettings = `${savedDifficulty}/${savedHoleCount}`;
  settingsPanel.hidden = settingsForm.hidden = !isHost || !waiting;
  if (settingsForm.dataset.current !== currentSettings) {
    settingsForm.dataset.current = currentSettings;
    difficultyInput.value = savedDifficulty;
    holeInput.value = savedHoleCount;
  }
  const updateSettingsControls = () => {
    const pending = settingsForm.dataset.pending === "true";
    const changed = Boolean(
      isHost &&
      waiting &&
      (difficultyInput.value !== savedDifficulty || holeInput.value !== savedHoleCount),
    );
    root.querySelector<HTMLElement>("#waiting-unsaved")!.hidden = !changed;
    saveSettings.disabled = !socket.connected || pending || !changed;
    difficultyInput.disabled = holeInput.disabled = !socket.connected || pending;
    button.disabled = !socket.connected || !isFull || !allReady || pending || changed;
  };
  settingsForm.onchange = updateSettingsControls;
  settingsForm.onsubmit = async (event) => {
    event.preventDefault();
    if (saveSettings.disabled || !isHost || !waiting) return;
    settingsForm.dataset.pending = "true";
    updateSettingsControls();
    let updated: WaitingRoomUpdate | undefined;
    let message: string | undefined;
    try {
      const result = await socket.timeout(3000).emitWithAck("room:settings", {
        roomId: room.roomId,
        difficulty: difficultyInput.value,
        holeCount: Number(holeInput.value),
      });
      if (!result?.ok) throw new Error(result?.error || "경기 설정을 저장하지 못했습니다.");
      updated = result.room;
    } catch {
      message = "경기 설정을 저장하지 못했습니다. 다시 시도해 주세요.";
    } finally {
      delete settingsForm.dataset.pending;
      if (settingsForm.isConnected) {
        if (updated) {
          settingsPanel.open = false;
          renderWaitingRoom(root, socket, updated, status);
        } else updateSettingsControls();
        if (message) status.textContent = message;
      }
    }
  };
  readyButton.hidden = !me || Boolean(isHost) || !waiting;
  readyButton.disabled = !socket.connected || !me?.connected;
  readyButton.textContent = me?.ready ? "준비 완료 · 취소" : "준비하기";
  readyButton.classList.toggle("secondary-button", Boolean(me?.ready));
  readyButton.onclick = async () => {
    if (readyButton.disabled || !me) return;
    readyButton.disabled = true;
    try {
      const result = await socket
        .timeout(3000)
        .emitWithAck("room:ready", { roomId: room.roomId, ready: !me.ready });
      if (!result?.ok) status.textContent = result?.error || "준비 상태를 변경하지 못했습니다.";
    } catch {
      status.textContent = "준비 상태를 변경하지 못했습니다. 다시 시도해 주세요.";
    } finally {
      readyButton.disabled = !socket.connected;
    }
  };
  button.hidden = !isHost || !waiting;
  button.textContent = !isFull
    ? `${room.maxPlayers - room.count}명 입장 대기 중`
    : !allReady
      ? `${unready}명 준비 대기 중`
      : "게임 시작";
  updateSettingsControls();
  root.querySelector("#waiting-next")!.textContent = isHost
    ? ""
    : !me?.ready
      ? "준비를 누르면 방장에게 준비 상태가 표시됩니다."
      : allReady && isFull
        ? "방장이 곧 경기를 시작할 수 있습니다."
        : "다른 참가자를 기다리는 중입니다.";
  status.textContent = "";
  button.onclick = () => {
    if (button.disabled) return;
    button.disabled = true;
    socket.emit("room:start", { roomId: room.roomId }, (result: { ok: boolean }) => {
      if (!result?.ok) updateSettingsControls();
    });
  };
}

function showWaiting(
  root: HTMLElement,
  socket: Socket,
  roomId: string,
  generation: number,
  onLeave: () => void,
  initialRoom?: WaitingRoomUpdate,
) {
  clearNavigationTimer();
  if (generation !== screenGeneration) return;
  screen = "waiting";
  root.classList.remove("game-active");
  root.innerHTML = `<main class="lobby"><div class="flow"><h1>대기방</h1>
    ${waitingPanel()}<p id="lobby-status" class="status" role="status">대기방 정보를 불러오는 중입니다…</p>
    </div></main>`;
  let disposed = false;
  root.querySelector("#waiting-leave")?.addEventListener("click", () => {
    dispose();
    onLeave();
  });
  const status = root.querySelector("#lobby-status") as HTMLElement;
  const applyWaitingRoomUpdate = (room: WaitingRoomUpdate) => {
    if (generation !== screenGeneration || screen !== "waiting") return;
    renderWaitingRoom(root, socket, room, status);
  };
  const onUpdate = (room: WaitingRoomUpdate) => {
    applyWaitingRoomUpdate(room);
  };
  const onStart = (data: GameStartPayload) => {
    if (generation !== screenGeneration) return;
    dispose();
    screen = "playing";
    start({
      mode: "multi",
      playerCount: data.players.length,
      names: data.players.map((player) => player.name),
      marbleSkins: data.players.map((player) => player.skin ?? null),
      playerIds: data.players.map((player) => player.id),
      roomId: data.roomId,
      gameId: data.gameId,
      playerId: data.playerId,
      hostId: data.hostId,
      difficulty: data.difficulty,
      holes: data.holes,
      rematchReady: data.rematchReady,
      reconnectToken: roomSession?.token,
      turnId: data.turnId,
      initialState: data.state,
      serverUrl: SERVER_URL,
      socket,
      onAbort: () => showWaiting(root, socket, roomId, generation, onLeave),
      onExit: onLeave,
    });
  };
  const onError = (message: string) => {
    if (generation === screenGeneration) status.textContent = message;
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    socket.off("room:update", onUpdate);
    socket.off("game:start", onStart);
    socket.off("game:error", onError);
  };
  socket.on("room:update", onUpdate);
  socket.on("game:start", onStart);
  socket.on("game:error", onError);
  if (initialRoom) applyWaitingRoomUpdate(initialRoom);
}

function saveSession(roomId: string, playerId: number, token: string) {
  try {
    sessionStorage.setItem(
      "liongame-session",
      JSON.stringify({ roomId, playerId, reconnectToken: token }),
    );
  } catch {
    // Ignore storage failures and keep UI flow alive.
  }
}

function readSession(): { roomId: string; playerId: number; reconnectToken: string } | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem("liongame-session") || "null");
    return value &&
      typeof value.roomId === "string" &&
      typeof value.playerId === "number" &&
      typeof value.reconnectToken === "string"
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

function clearSession() {
  try {
    sessionStorage.removeItem("liongame-session");
  } catch {
    // Ignore storage failures and keep UI flow alive.
  }
}

type RoundReward = {
  gameId: number;
  mode: "practice" | "single" | "multi";
  earned: number;
  points: number;
  progress: number;
  every: number;
};

function rewardMessage({ mode, earned, points, progress, every }: RoundReward) {
  if (earned)
    return `${earned.toLocaleString("ko-KR")} 포인트 획득! 보유 ${points.toLocaleString("ko-KR")}P`;
  const label = mode === "single" ? "싱글 완료" : mode === "practice" ? "연습 완료" : "멀티 우승";
  return `${label} ${progress}/${every} · ${every}회 달성 시 500P`;
}

function start(settings: GameSettings, showGuide = true) {
  clearNavigationTimer();
  disposeRound?.();
  const root = document.getElementById("game-container")!;
  root.classList.add("game-active");
  root.innerHTML = "";
  const onExit = settings.onExit ?? showLobby;
  const onAbort = settings.onAbort;
  const currentSocket = settings.socket;
  let active = true;
  let room = { hostId: settings.hostId, rematchReady: settings.rematchReady };
  let updateActions: (() => void) | undefined;
  let guide: HTMLElement | undefined;
  let guideTimer: number | undefined;
  const removeGuide = () => {
    window.clearTimeout(guideTimer);
    guide?.remove();
    guide = undefined;
  };
  const onRoomUpdate = (update: WaitingRoomUpdate) => {
    if (update.roomId !== settings.roomId) return;
    room = { hostId: update.hostId, rematchReady: update.rematchReady };
    updateActions?.();
  };
  const onNextRound = (data: GameStartPayload) => {
    if (data.roomId !== settings.roomId || data.gameId < (settings.gameId ?? 0)) return;
    start(
      {
        ...settings,
        gameId: data.gameId,
        turnId: data.turnId,
        difficulty: data.difficulty,
        aiDifficulty: data.aiDifficulty,
        holes: data.holes,
        hostId: data.hostId,
        rematchReady: data.rematchReady,
        playerId: data.playerId,
        playerCount: data.players.length,
        playerIds: data.players.map((player) => player.id),
        names: data.players.map((player) => player.name),
        marbleSkins: data.players.map((player) => player.skin ?? null),
        initialState: data.state,
      },
      data.gameId !== settings.gameId,
    );
  };
  let rewardText = "";
  let rewardTarget: HTMLElement | undefined;
  const onReward = (reward: RoundReward) => {
    if (reward.gameId !== settings.gameId) return;
    rewardText = rewardMessage(reward);
    if (rewardTarget) {
      rewardTarget.textContent = rewardText;
      rewardTarget.hidden = false;
    }
  };
  if (currentSocket) {
    currentSocket.on("game:start", onNextRound);
    currentSocket.on("room:update", onRoomUpdate);
    currentSocket.on("account:reward", onReward);
  }
  disposeRound = () => {
    active = false;
    removeGuide();
    currentSocket?.off("game:start", onNextRound);
    currentSocket?.off("room:update", onRoomUpdate);
    currentSocket?.off("account:reward", onReward);
    disposeRound = undefined;
  };
  const leaveRound = (callback: () => void) => {
    if (!active) return;
    disposeRound?.();
    game?.destroy(true);
    game = undefined;
    callback();
  };
  const menu = document.createElement("details");
  menu.className = "game-menu";
  menu.innerHTML =
    '<summary aria-label="경기 메뉴">메뉴</summary><button class="secondary-button" type="button">경기 나가기</button>';
  menu.querySelector("button")!.onclick = () => {
    if (
      settings.mode !== "multi" ||
      window.confirm("경기에서 나가면 탈락 처리됩니다. 나갈까요?")
    ) {
      leaveRound(onExit);
    }
  };
  const arena = document.createElement("div");
  arena.className = "arena-shell";
  arena.innerHTML = `<header class="arena-header">
      <div class="arena-title"><h1>사자구슬게임</h1></div>
      <dl class="arena-scoreboard" aria-label="경기 현황">
        <div><dt>현재 점수</dt><dd id="arena-score">—</dd></div>
        <div><dt>남은 시간</dt><dd id="arena-time">—</dd></div>
        <div><dt>최고 점수</dt><dd id="arena-leader">—</dd><dd id="arena-leader-score"></dd></div>
      </dl>
    </header>
    <section class="arena-frame" aria-label="구슬 경기판">
      <p class="arena-turn" id="arena-turn"></p>
      <div id="arena-board"></div>
      <div class="arena-aim" aria-label="조준 정보">
        <div class="arena-aim-values" hidden><span></span><small></small></div>
      </div>
    </section>`;
  arena.querySelector(".arena-title")!.append(menu);
  root.append(arena);
  const frame = arena.querySelector<HTMLElement>(".arena-frame")!;
  const aimValues = frame.querySelector<HTMLElement>(".arena-aim-values")!;
  const aimMetrics = aimValues.querySelector("span")!;
  const aimContact = aimValues.querySelector("small")!;
  const backgroundSkinStyle = findSkin(backgroundSkin, "background");
  if (backgroundSkinStyle) {
    const [top, bottom] = backgroundSkinStyle.colors;
    frame.style.background = `linear-gradient(${top}, ${bottom})`;
  }
  const score = arena.querySelector<HTMLElement>("#arena-score")!;
  const time = arena.querySelector<HTMLElement>("#arena-time")!;
  const leaderName = arena.querySelector<HTMLElement>("#arena-leader")!;
  const leaderScore = arena.querySelector<HTMLElement>("#arena-leader-score")!;
  const turnStatus = arena.querySelector<HTMLElement>("#arena-turn")!;
  const onHudUpdate = ({ turn, marbles, holes, arena, state, remainingSeconds }: RenderArgs) => {
    const current = marbles.find((marble) => marble.id === turn);
    const mine =
      settings.mode !== "practice"
        ? marbles.find((marble) => marble.id === settings.playerId)
        : current;
    const leader = marbles.reduce<Marble | undefined>(
      (best, marble) =>
        !marble.eliminated && (!best || marble.score > best.score) ? marble : best,
      undefined,
    );
    score.textContent = mine ? `${mine.score.toLocaleString("ko-KR")}점` : "—";
    time.textContent =
      state === "paused" ? "일시정지" : state === "finished" ? "—" : `${remainingSeconds}초`;
    time.classList.toggle("time-low", state === "wait_move" && remainingSeconds <= 3);
    leaderName.textContent = leader?.name ?? "—";
    leaderScore.textContent = leader ? `${leader.score.toLocaleString("ko-KR")}점` : "";
    const progress = current?.lion
      ? "사자구슬"
      : current
        ? `사자 변신까지 ${Math.max(0, holes.length - current.hole)}개`
        : "";
    turnStatus.textContent =
      state === "finished"
        ? "경기 종료"
        : state === "paused"
          ? "재접속을 기다리는 중"
          : current
            ? `${settings.mode !== "practice" && current.id === settings.playerId ? "내 차례" : settings.mode === "single" ? "AI 차례" : `${current.name}님의 차례`} · ${progress}${arena.stage ? ` · 축소 ${arena.stage}단계` : ""}`
            : "";
  };
  const onFinished = (marbles: Marble[], winner?: Marble) => {
    if (!active) return;
    removeGuide();
    menu.hidden = true;
    const form = document.createElement("form");
    form.className = "result-actions";
    form.innerHTML = `
      <header class="result-hero">
        <img src="./assets/stitch-lion.png" class="result-avatar" alt="">
        <h2 id="result-title" tabindex="-1"></h2>
        <p id="result-reason" class="room-hint"></p>
        <p id="result-reward" class="result-reward" role="status" hidden></p>
        <p id="result-best" class="result-best" hidden></p>
      </header>
      <section class="round-ranking" aria-labelledby="result-rankings-title">
        <h3 id="result-rankings-title">최종 순위</h3>
        <ol id="result-rankings" class="player-list"></ol>
      </section>
      <div class="result-controls">
        <button id="rematch" type="submit">재대결</button>
        <details class="settings-disclosure">
          <summary>다음 경기 설정</summary>
          <div class="room-field">
            <label for="rematch-difficulty">${settings.mode === "single" ? "AI 난이도" : "난이도"}</label>
            <select id="rematch-difficulty">${settings.mode === "single" ? aiOptions : difficultyOptions}</select>
            <label for="rematch-hole-count">구멍 개수</label>
            <select id="rematch-hole-count">${holeOptions}</select>
          </div>
        </details>
      </div>
      <p id="rematch-status" class="status" role="status"></p>
      <button id="result-leave" class="secondary-button" type="button">경기 나가기</button>`;
    form.setAttribute("aria-labelledby", "result-title");
    const resultTitle = form.querySelector<HTMLElement>("#result-title")!;
    rewardTarget = form.querySelector<HTMLElement>("#result-reward")!;
    rewardTarget.textContent = rewardText;
    rewardTarget.hidden = !rewardText;
    const ranked = marbles.filter((marble) => !marble.eliminated).sort((a, b) => b.score - a.score);
    if (settings.mode === "single" && winner) {
      ranked.sort((a, b) => Number(b.id === winner.id) - Number(a.id === winner.id));
    }
    if (settings.mode === "practice" && accountName && ranked.length) {
      const record = recordBestScore(
        accountName,
        settings.difficulty ?? "normal",
        settings.holes?.length ?? DEFAULT_HOLES,
        ranked[0].score,
      );
      const bestTarget = form.querySelector<HTMLElement>("#result-best")!;
      if (record) {
        const best = `${record.best.toLocaleString("ko-KR")}점`;
        bestTarget.textContent = !record.isNew
          ? `최고 기록 ${best}`
          : record.previous === undefined
            ? `첫 기록 ${best}`
            : `신기록! ${best}`;
        bestTarget.classList.toggle("is-new", record.isNew && record.previous !== undefined);
        bestTarget.hidden = false;
      }
    }
    resultTitle.textContent = winner ? `${winner.name}님 우승` : "경기 종료";
    form.querySelector("#result-reason")!.textContent = !winner
      ? "우승자 없음"
      : settings.mode === "single"
        ? "상대 구슬을 탈락시켜 승리"
        : ranked.length === 1 && marbles.length > 1
        ? "상대 이탈로 승리"
        : ranked.filter((marble) => marble.score === winner.score).length > 1
          ? "동점 시 참가 순서 우선"
          : `최고 점수 ${winner.score}점으로 승리`;
    const entries = [...ranked, ...marbles.filter((marble) => marble.eliminated)].map(
      (marble, index) => {
        const row = document.createElement("li");
        row.textContent = marble.eliminated
          ? `이탈 · ${marble.name}`
          : `${index + 1}. ${marble.name}`;
        const score = document.createElement("span");
        score.textContent = `${marble.score}점`;
        row.append(score);
        return row;
      },
    );
    form.querySelector("#result-rankings")!.replaceChildren(...entries);
    form.querySelector<HTMLButtonElement>("#result-leave")!.onclick = () => leaveRound(onExit);
    const controls = form.querySelector<HTMLElement>(".result-controls")!;
    const difficulty = form.querySelector<HTMLSelectElement>("#rematch-difficulty")!;
    const holeCount = form.querySelector<HTMLSelectElement>("#rematch-hole-count")!;
    const rematch = form.querySelector<HTMLButtonElement>("#rematch")!;
    const status = form.querySelector<HTMLElement>("#rematch-status")!;
    difficulty.value = (settings.mode === "single" ? settings.aiDifficulty : settings.difficulty) ?? "normal";
    holeCount.value = String(settings.holes?.length ?? DEFAULT_HOLES);
    let pending = false;
    updateActions = () => {
      const isHost = !currentSocket || room.hostId === settings.playerId;
      controls.hidden = !isHost;
      rematch.disabled = pending || Boolean(currentSocket && !room.rematchReady);
      status.textContent = !isHost
        ? "방장이 재대결을 시작할 수 있습니다."
        : pending
          ? "재대결을 준비 중입니다…"
          : rematch.disabled
            ? "참가자가 두 명 이상이고 모두 연결되어야 재대결할 수 있습니다."
            : "";
    };
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!active || controls.hidden || rematch.disabled) return;
      const selected = difficulty.value as Difficulty;
      if (!currentSocket) {
        const nextDifficulty = settings.mode === "single" ? { aiDifficulty: selected } : { difficulty: selected };
        start({ ...settings, ...nextDifficulty, holes: randomHoles(Number(holeCount.value)) });
        return;
      }
      pending = true;
      updateActions?.();
      try {
        if (!currentSocket.connected) throw new Error("서버에 다시 연결한 뒤 시도해 주세요.");
        const result = await currentSocket.timeout(4000).emitWithAck("room:rematch", {
          roomId: settings.roomId,
          gameId: settings.gameId,
          difficulty: selected,
          holeCount: Number(holeCount.value),
        });
        if (!result?.ok) throw new Error(result?.error || "재대결을 시작할 수 없습니다.");
      } catch (error) {
        if (!active) return;
        pending = false;
        updateActions?.();
        status.textContent =
          error instanceof Error ? error.message : "재대결을 시작할 수 없습니다.";
      }
    });
    updateActions();
    const overlay = document.createElement("section");
    overlay.className = "result-overlay";
    overlay.append(form);
    root.append(overlay);
    resultTitle.focus();
  };
  game?.destroy(true);
  game = StartGame("arena-board", {
    ...settings,
    backgroundSkin,
    onHudUpdate,
    onHudNotice: (message) => {
      turnStatus.textContent = message;
    },
    onAimUpdate: (metrics, contact) => {
      aimValues.hidden = !metrics;
      aimMetrics.textContent = metrics ?? "";
      aimContact.textContent = contact ?? "";
    },
    onFinished,
    onReady: () => {
      if (!active || !showGuide) return;
      guide = document.createElement("aside");
      guide.className = "game-guide";
      guide.setAttribute("role", "status");
      guide.innerHTML = `<strong>게임 방법</strong>
        <span>구슬을 보낼 방향의 반대로 당겼다가 놓으세요. 차례가 두 바퀴 돌 때마다 경기장이 줄고 구멍 위치가 바뀝니다.</span>`;
      frame.append(guide);
      guideTimer = window.setTimeout(removeGuide, 4000);
    },
    onExit: () => leaveRound(onExit),
    onAbort: onAbort ? () => leaveRound(onAbort) : undefined,
  });
}
