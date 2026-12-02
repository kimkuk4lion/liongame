import { readAccountSession } from "./account-ui";

const login = document.querySelector<HTMLAnchorElement>("#kakao-login")!;
const status = document.querySelector<HTMLElement>("#login-status")!;
const retry = document.querySelector<HTMLButtonElement>("#login-retry")!;
const reason = new URLSearchParams(location.search).get("login");

async function loadLogin() {
  try {
    const session = await readAccountSession();
    if (session.member) {
      location.replace("./");
      return;
    }
    if (!session.loginEnabled) {
      status.textContent = "카카오 로그인 설정을 확인해 주세요.";
      retry.hidden = false;
      return;
    }
    login.hidden = false;
    status.textContent = reason === "cancelled" ? "카카오 로그인을 취소했습니다."
      : reason === "failed" ? "카카오 로그인에 실패했습니다. 다시 시도해 주세요."
      : reason === "logout" ? "로그아웃했습니다." : "";
  } catch {
    status.textContent = "로그인 서버에 연결하지 못했습니다.";
    retry.hidden = false;
  }
}

retry.onclick = () => location.reload();
void loadLogin();
