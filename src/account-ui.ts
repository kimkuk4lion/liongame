export type Session = {
  loginEnabled: boolean;
  member: { nickname: string; backgroundSkin?: string | null; marbleSkin?: string | null } | null;
};
type Mode = "practice" | "multi";
type Entry = { rank: number; nickname: string; value: number };

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...options, signal: AbortSignal.timeout(6000) });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || "요청을 처리하지 못했습니다.");
  return data as T;
}

export function readAccountSession() {
  return api<Session>("/api/auth/session");
}

export function openLoginPage(reason?: string) {
  const url = new URL("./login.html", location.href);
  if (reason === "cancelled" || reason === "failed" || reason === "logout") {
    url.searchParams.set("login", reason);
  }
  location.replace(url);
}

export function showProfile(root: HTMLElement, onBack: () => void, onLogout: () => void) {
  root.innerHTML = `
    <main class="lobby">
      <div class="flow">
        <button id="profile-back" class="back-button" type="button">← 메인으로</button>
        <h1>마이페이지</h1>
        <section class="panel" aria-label="내 계정">
          <p class="status" role="status" id="profile-status">계정 정보를 불러오는 중입니다…</p>
          <div class="profile-details" hidden>
            <form id="profile-form" class="profile-details">
              <label for="profile-nickname">닉네임</label>
              <input id="profile-nickname" minlength="2" maxlength="10" required
                aria-describedby="nickname-help">
              <small id="nickname-help">문자와 숫자로 2~10자</small>
              <button type="submit">닉네임 저장</button>
            </form>
            <button id="profile-logout" class="secondary-button" type="button">로그아웃</button>
          </div>
        </section>
      </div>
    </main>`;
  const back = root.querySelector<HTMLButtonElement>("#profile-back")!;
  const status = root.querySelector<HTMLElement>("#profile-status")!;
  const details = root.querySelector<HTMLElement>(".profile-details")!;
  const form = root.querySelector<HTMLFormElement>("#profile-form")!;
  const nickname = root.querySelector<HTMLInputElement>("#profile-nickname")!;
  const save = form.querySelector("button")!;
  const logout = root.querySelector<HTMLButtonElement>("#profile-logout")!;
  back.onclick = onBack;
  void api<{ nickname: string }>("/api/auth/profile").then((profile) => {
    nickname.value = profile.nickname;
    details.hidden = false;
    status.textContent = "";
  }).catch((error) => {
    status.textContent = error.message;
  });
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    save.disabled = nickname.disabled = logout.disabled = true;
    status.textContent = "닉네임을 저장하는 중입니다…";
    try {
      const profile = await api<{ nickname: string }>("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nickname: nickname.value }),
      });
      nickname.value = profile.nickname;
      status.textContent = "닉네임을 변경했습니다.";
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "닉네임을 저장하지 못했습니다.";
    } finally {
      save.disabled = nickname.disabled = logout.disabled = false;
    }
  };
  logout.onclick = async () => {
    save.disabled = nickname.disabled = logout.disabled = true;
    try {
      await api("/api/auth/logout", { method: "POST" });
      if (back.isConnected) onLogout();
    } catch {
      save.disabled = nickname.disabled = logout.disabled = false;
      status.textContent = "로그아웃하지 못했습니다. 다시 시도해 주세요.";
    }
  };
}

export function showLeaderboard(root: HTMLElement, onBack: () => void, onShop?: () => void) {
  root.innerHTML = `
    <main class="lobby">
      <div class="flow ranking-page">
        <h1>순위표</h1>
        <section class="panel" aria-label="게임 순위">
          <div class="ranking-tabs" aria-label="순위 분류">
            <button id="ranking-practice" type="button" aria-pressed="true">연습 최고 점수</button>
            <button id="ranking-multi" type="button" aria-pressed="false">멀티 승리 횟수</button>
          </div>
          <p class="status" role="status" id="ranking-status"></p>
          <ol class="ranking-podium" aria-label="상위 3명" hidden></ol>
          <table class="ranking-table" hidden>
            <thead><tr><th scope="col">순위</th><th scope="col">플레이어</th><th scope="col" id="ranking-metric"></th></tr></thead>
            <tbody></tbody>
          </table>
        </section>
        <nav class="shell-nav" aria-label="주 메뉴">
          <button id="ranking-back" type="button">로비</button>
          <span aria-current="page">순위표</span>
          <button id="ranking-shop" type="button">상점</button>
        </nav>
      </div>
    </main>`;
  const back = root.querySelector<HTMLButtonElement>("#ranking-back")!;
  const practice = root.querySelector<HTMLButtonElement>("#ranking-practice")!;
  const multi = root.querySelector<HTMLButtonElement>("#ranking-multi")!;
  const status = root.querySelector<HTMLElement>("#ranking-status")!;
  const metric = root.querySelector<HTMLElement>("#ranking-metric")!;
  const table = root.querySelector<HTMLTableElement>(".ranking-table")!;
  const podium = root.querySelector<HTMLOListElement>(".ranking-podium")!;
  let request = 0;
  async function load(mode: Mode) {
    const currentRequest = ++request;
    practice.setAttribute("aria-pressed", String(mode === "practice"));
    multi.setAttribute("aria-pressed", String(mode === "multi"));
    status.textContent = "순위를 불러오는 중입니다…";
    table.hidden = true;
    podium.hidden = true;
    try {
      const { entries } = await api<{ entries: Entry[] }>(`/api/leaderboard?mode=${mode}`);
      if (!back.isConnected || currentRequest !== request) return;
      metric.textContent = mode === "practice" ? "최고 점수" : "승리 횟수";
      const [leaders, others] = [entries.slice(0, 3), entries.slice(3, 10)];
      const unit = mode === "practice" ? "점" : "승";
      podium.replaceChildren(...leaders.map(({ rank, nickname, value }) => {
        const item = document.createElement("li");
        item.className = `podium-place podium-place-${rank}`;
        const place = document.createElement("span");
        place.className = "rank-number";
        place.textContent = `${rank}위`;
        const name = document.createElement("strong");
        name.textContent = nickname;
        const score = document.createElement("span");
        score.textContent = `${value.toLocaleString("ko-KR")}${unit}`;
        item.append(place, name, score);
        return item;
      }));
      podium.hidden = !leaders.length;
      const rows = others.map(({ rank, nickname, value }) => {
        const row = document.createElement("tr");
        for (const text of [String(rank), nickname, `${value.toLocaleString("ko-KR")}${unit}`]) row.insertCell().textContent = text;
        return row;
      });
      table.tBodies[0].replaceChildren(...rows);
      status.textContent = entries.length ? "" : "아직 등록된 기록이 없습니다.";
      table.hidden = !rows.length;
    } catch (error) {
      if (back.isConnected && currentRequest === request) {
        status.textContent = error instanceof Error && error.name === "Error"
          ? error.message : "순위를 불러오지 못했습니다.";
      }
    }
  }
  back.onclick = onBack;
  const shop = root.querySelector<HTMLButtonElement>("#ranking-shop")!;
  if (onShop) shop.onclick = onShop;
  else shop.hidden = true;
  practice.onclick = () => void load("practice");
  multi.onclick = () => void load("multi");
  void load("practice");
}
