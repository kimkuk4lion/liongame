import { api } from "./account-ui";
import { BACKGROUND_SKINS, MARBLE_SKINS, type Skin, type SkinType } from "../server/skins.mjs";

type ShopState = {
  points: number;
  price: number;
  practiceGames: number;
  singleGames: number;
  multiWins: number;
  practiceReward: { every: number; points: number };
  singleReward: { every: number; points: number };
  multiWinReward: { every: number; points: number };
  owned: string[];
  equipped: { background: string | null; marble: string | null };
};

export function skinPreviewStyle(skin: Skin) {
  if (skin.type === "background") {
    return `background: linear-gradient(${skin.colors[0]}, ${skin.colors[1]});`;
  }
  return `background: radial-gradient(circle at 35% 30%, ${skin.light} 0 18%, ${skin.base} 45%, ${skin.dark} 100%);`;
}

export function showShop(
  root: HTMLElement,
  onBack: () => void,
  onLeaderboard: () => void,
  onEquipped: (equipped: ShopState["equipped"]) => void,
) {
  root.innerHTML = `
    <main class="lobby">
      <div class="flow shop-page">
        <h1>스킨 상점</h1>
        <section class="panel shop-wallet" aria-label="내 포인트">
          <p class="shop-points"><span>보유 포인트</span><strong id="shop-points">—</strong></p>
          <ul class="shop-progress">
            <li id="shop-practice-progress"></li>
            <li id="shop-single-progress"></li>
            <li id="shop-multi-progress"></li>
          </ul>
        </section>
        <section class="panel" aria-label="스킨 목록">
          <div class="ranking-tabs" aria-label="스킨 종류">
            <button id="shop-tab-marble" type="button" aria-pressed="true">구슬 스킨</button>
            <button id="shop-tab-background" type="button" aria-pressed="false">배경 스킨</button>
          </div>
          <p class="room-hint" id="shop-hint"></p>
          <p class="status" role="status" id="shop-status">상점 정보를 불러오는 중입니다…</p>
          <ul class="shop-grid" id="shop-grid" aria-label="스킨"></ul>
        </section>
        <nav class="shell-nav" aria-label="주 메뉴">
          <button id="shop-back" type="button">로비</button>
          <button id="shop-ranking" type="button">순위표</button>
          <span aria-current="page">상점</span>
        </nav>
      </div>
    </main>`;
  const back = root.querySelector<HTMLButtonElement>("#shop-back")!;
  const points = root.querySelector<HTMLElement>("#shop-points")!;
  const practiceProgress = root.querySelector<HTMLElement>("#shop-practice-progress")!;
  const singleProgress = root.querySelector<HTMLElement>("#shop-single-progress")!;
  const multiProgress = root.querySelector<HTMLElement>("#shop-multi-progress")!;
  const marbleTab = root.querySelector<HTMLButtonElement>("#shop-tab-marble")!;
  const backgroundTab = root.querySelector<HTMLButtonElement>("#shop-tab-background")!;
  const hint = root.querySelector<HTMLElement>("#shop-hint")!;
  const status = root.querySelector<HTMLElement>("#shop-status")!;
  const grid = root.querySelector<HTMLUListElement>("#shop-grid")!;
  let state: ShopState | undefined;
  let tab: SkinType = "marble";
  let busy = false;

  back.onclick = onBack;
  root.querySelector<HTMLButtonElement>("#shop-ranking")!.onclick = onLeaderboard;
  marbleTab.onclick = () => { tab = "marble"; render(); };
  backgroundTab.onclick = () => { tab = "background"; render(); };

  function render() {
    marbleTab.setAttribute("aria-pressed", String(tab === "marble"));
    backgroundTab.setAttribute("aria-pressed", String(tab === "background"));
    hint.textContent = tab === "marble"
      ? "적용한 구슬 스킨은 멀티플레이 상대 화면에도 보입니다."
      : "배경 스킨은 내 화면에서만 보입니다.";
    if (!state) return;
    const current = state;
    points.textContent = `${current.points.toLocaleString("ko-KR")}P`;
    const { every: practiceEvery, points: practicePoints } = current.practiceReward;
    const { every: singleEvery, points: singlePoints } = current.singleReward;
    const { every: multiEvery, points: multiPoints } = current.multiWinReward;
    practiceProgress.textContent =
      `연습 모드 완료 ${current.practiceGames % practiceEvery}/${practiceEvery} · 달성 시 ${practicePoints}P`;
    singleProgress.textContent =
      `싱글 플레이 완료 ${current.singleGames % singleEvery}/${singleEvery} · 달성 시 ${singlePoints}P`;
    multiProgress.textContent =
      `멀티플레이 우승 ${current.multiWins % multiEvery}/${multiEvery} · 달성 시 ${multiPoints}P`;
    const skins: Skin[] = tab === "marble" ? MARBLE_SKINS : BACKGROUND_SKINS;
    const equipped = current.equipped[tab];
    const items = skins.map((skin) => {
      const item = document.createElement("li");
      item.className = "shop-item";
      const preview = document.createElement("span");
      preview.className = `shop-preview shop-preview-${skin.type}`;
      preview.setAttribute("style", skinPreviewStyle(skin));
      preview.setAttribute("aria-hidden", "true");
      const name = document.createElement("strong");
      name.textContent = skin.name;
      const button = document.createElement("button");
      button.type = "button";
      button.disabled = busy;
      const owned = current.owned.includes(skin.id);
      if (equipped === skin.id) {
        item.classList.add("shop-item-equipped");
        button.textContent = "적용 해제";
        button.className = "secondary-button";
        button.onclick = () => void act("/api/shop/equip", { type: skin.type, skinId: null }, "기본 스킨으로 변경했습니다.");
      } else if (owned) {
        button.textContent = "적용하기";
        button.className = "teal-button";
        button.onclick = () => void act("/api/shop/equip", { type: skin.type, skinId: skin.id }, `${skin.name}을(를) 적용했습니다.`);
      } else {
        button.textContent = `${current.price.toLocaleString("ko-KR")}P 구매`;
        button.disabled = busy || current.points < current.price;
        button.onclick = () => {
          if (!window.confirm(`${skin.name}을(를) ${current.price}P에 구매할까요?`)) return;
          void act("/api/shop/purchase", { skinId: skin.id }, `${skin.name}을(를) 구매했습니다. 적용하기를 눌러 사용해 보세요.`);
        };
      }
      const label = document.createElement("span");
      label.className = "shop-owned";
      label.textContent = equipped === skin.id ? "적용 중" : owned ? "보유" : "";
      item.append(preview, name, label, button);
      return item;
    });
    grid.replaceChildren(...items);
  }

  async function act(path: string, body: unknown, success: string) {
    if (busy) return;
    busy = true;
    render();
    status.textContent = "처리 중입니다…";
    try {
      const next = await api<ShopState>(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!back.isConnected) return;
      state = next;
      onEquipped(next.equipped);
      status.textContent = success;
    } catch (error) {
      if (back.isConnected) status.textContent = error instanceof Error ? error.message : "요청을 처리하지 못했습니다.";
    } finally {
      busy = false;
      if (back.isConnected) render();
    }
  }

  render();
  void api<ShopState>("/api/shop").then((next) => {
    if (!back.isConnected) return;
    state = next;
    onEquipped(next.equipped);
    status.textContent = "";
    render();
  }).catch((error) => {
    if (back.isConnected) status.textContent = error instanceof Error ? error.message : "상점 정보를 불러오지 못했습니다.";
  });
}
