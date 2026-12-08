import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.mts";
import { MULTI_WIN_REWARD, PRACTICE_REWARD, SINGLE_REWARD, SKIN_PRICE, findSkin } from "./skins.mjs";

const roundRewards = {
  practice: { field: "practiceGames", rule: PRACTICE_REWARD },
  single: { field: "singleGames", rule: SINGLE_REWARD },
  multi: { field: "multiWins", rule: MULTI_WIN_REWARD },
};

const sessionSeconds = 30 * 24 * 60 * 60;
const loginSeconds = 600;
const token = () => randomBytes(32).toString("hex");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const isToken = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const nicknameWords = [
  "사자자리", "반딧불이", "해바라기", "무지갯빛", "구름다리", "사막여우", "바다거북",
  "고슴도치", "개똥벌레", "소금쟁이", "산들바람", "은하열차", "왕잠자리", "별빛정원",
  "달빛산책", "바람개비", "물수제비", "나무늘보",
];

function randomNickname() {
  return nicknameWords[randomInt(nicknameWords.length)] + String(randomInt(10_000)).padStart(4, "0");
}

async function readJson(req) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes <= 1024) chunks.push(chunk);
  }
  if (bytes > 1024) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

export async function createAccounts({
  env = process.env,
  fetchProvider = fetch,
  db = env.DATABASE_URL ? new PrismaClient({
    adapter: new PrismaPg({
      connectionString: env.DATABASE_URL,
      connectionTimeoutMillis: 5000,
      statement_timeout: 5000,
    }, {
      onPoolError: () => console.error("PostgreSQL connection error"),
    }),
  }) : undefined,
} = {}) {
  const configuredUrl = env.APP_URL?.trim();
  const appUrl = configuredUrl ? URL.parse(configuredUrl) : null;
  if (configuredUrl && (!appUrl || !["http:", "https:"].includes(appUrl.protocol) ||
      appUrl.username || appUrl.password)) {
    throw new Error("APP_URL must be an absolute HTTP or HTTPS service URL.");
  }
  const redirectUri = env.KAKAO_REDIRECT_URI;
  const kakaoKey = env.KAKAO_REST_API_KEY;
  const loginEnabled = Boolean(appUrl && db && kakaoKey && redirectUri);
  const secure = appUrl?.protocol === "https:" || Boolean(redirectUri?.startsWith("https:"));
  const sessionCookie = secure ? "__Host-lion_session" : "lion_session";
  const stateCookie = secure ? "__Host-lion_state" : "lion_state";
  try {
    await db?.member.findFirst({ select: { id: true } });
  } catch (error) {
    if (error.code === "P2021") {
      throw new Error("Database tables are missing. Run npm run db:deploy before starting the server.", { cause: error });
    }
    throw error;
  }

  function getCookie(req, name) {
    return req.headers.cookie?.split(";").map((part) => part.trim())
      .find((part) => part.startsWith(name + "="))?.slice(name.length + 1);
  }

  function cookie(name, value, age) {
    return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? "; Secure" : ""}`;
  }

  function json(res, status, body) {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(body));
  }

  function redirect(res, url, cookies = []) {
    res.writeHead(302, { Location: String(url), "Set-Cookie": cookies });
    res.end();
  }

  function loginResult(res, status, session) {
    const destination = new URL(appUrl);
    if (status) destination.searchParams.set("login", status);
    const cookies = [cookie(stateCookie, "", 0)];
    if (session) cookies.push(cookie(sessionCookie, session, sessionSeconds));
    redirect(res, destination, cookies);
  }

  async function member(req) {
    const session = getCookie(req, sessionCookie);
    if (!db || !isToken(session)) return null;
    const current = await db.loginSession.findUnique({
      where: { tokenHash: hash(session), expiresAt: { gt: new Date() } },
      select: { member: { select: { id: true, nickname: true, backgroundSkin: true, marbleSkin: true } } },
    });
    return current?.member ?? null;
  }

  async function kakaoCallback(req, res, url) {
    const state = url.searchParams.get("state");
    const expected = getCookie(req, stateCookie);
    if (!isToken(state) || !isToken(expected) ||
        !timingSafeEqual(Buffer.from(state), Buffer.from(expected))) {
      return loginResult(res, "failed");
    }
    if (url.searchParams.get("error") === "access_denied") return loginResult(res, "cancelled");
    const code = url.searchParams.get("code");
    if (!code) return loginResult(res, "failed");
    const body = new URLSearchParams({
      grant_type: "authorization_code", client_id: kakaoKey, redirect_uri: redirectUri, code,
    });
    if (env.KAKAO_CLIENT_SECRET) body.set("client_secret", env.KAKAO_CLIENT_SECRET);
    const exchange = await fetchProvider("https://kauth.kakao.com/oauth/token", {
      method: "POST", body, signal: AbortSignal.timeout(8000),
    });
    if (!exchange.ok) return loginResult(res, "failed");
    const { access_token: accessToken } = await exchange.json();
    if (typeof accessToken !== "string" || !accessToken) return loginResult(res, "failed");
    const tokenInfo = await fetchProvider("https://kapi.kakao.com/v1/user/access_token_info", {
      headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8000),
    });
    if (!tokenInfo.ok) return loginResult(res, "failed");
    const info = JSON.parse(await tokenInfo.text(), (key, value, context) =>
      key === "id" && Number.isInteger(value) && /^\d+$/.test(context?.source ?? "")
        ? context.source : value,
    );
    const kakaoId = String(info.id ?? "");
    if (!/^\d{1,20}$/.test(kakaoId)) return loginResult(res, "failed");
    const account = await db.member.upsert({
      where: { kakaoId },
      create: { kakaoId, nickname: randomNickname() },
      update: { kakaoId },
      select: { id: true },
    });
    const session = token();
    const previous = getCookie(req, sessionCookie);
    const now = new Date();
    const obsolete = [{ expiresAt: { lte: now } }];
    if (isToken(previous)) obsolete.push({ tokenHash: hash(previous) });
    await db.$transaction([
      db.loginSession.deleteMany({ where: { OR: obsolete } }),
      db.loginSession.create({
        data: {
          tokenHash: hash(session),
          memberId: account.id,
          expiresAt: new Date(now.getTime() + sessionSeconds * 1000),
        },
      }),
    ]);
    loginResult(res, undefined, session);
  }

  async function handle(req, res) {
    const url = new URL(req.url, appUrl ?? "http://request.invalid");
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "GET" && url.pathname === "/api/auth/kakao") {
      if (!loginEnabled) return json(res, 503, { error: "카카오 로그인 설정이 필요합니다." });
      const state = token();
      const authorize = new URL("https://kauth.kakao.com/oauth/authorize");
      authorize.search = new URLSearchParams({
        response_type: "code", client_id: kakaoKey, redirect_uri: redirectUri, state,
      });
      return redirect(res, authorize, [cookie(stateCookie, state, loginSeconds)]);
    }
    if (req.method === "GET" && url.pathname === "/api/auth/kakao/callback") {
      if (!loginEnabled) return json(res, 503, { error: "카카오 로그인 설정이 필요합니다." });
      try {
        return await kakaoCallback(req, res, url);
      } catch {
        console.error("Kakao login request failed");
        return loginResult(res, "failed");
      }
    }
    if (req.method === "GET" && url.pathname === "/api/auth/session") {
      const account = await member(req);
      return json(res, 200, { loginEnabled, member: account ? {
        nickname: account.nickname, backgroundSkin: account.backgroundSkin, marbleSkin: account.marbleSkin,
      } : null });
    }
    if (url.pathname === "/api/auth/profile" && (req.method === "GET" || req.method === "PATCH")) {
      if (req.method === "PATCH" && (!appUrl || req.headers.origin !== appUrl.origin)) {
        return json(res, 403, { error: "허용되지 않은 요청입니다." });
      }
      const account = await member(req);
      if (!account) return json(res, 401, { error: "카카오 로그인 후 이용할 수 있습니다." });
      if (req.method === "GET") {
        return json(res, 200, { nickname: account.nickname });
      }
      const body = await readJson(req);
      const nickname = typeof body?.nickname === "string" ? body.nickname.trim().normalize("NFC") : "";
      if (!/^[\p{L}\p{N}]{2,10}$/u.test(nickname)) {
        return json(res, 400, { error: "닉네임은 문자와 숫자로 2~10자까지 입력해 주세요." });
      }
      const rows = await db.member.updateManyAndReturn({
        where: {
          id: account.id,
          sessions: {
            some: { tokenHash: hash(getCookie(req, sessionCookie)), expiresAt: { gt: new Date() } },
          },
        },
        data: { nickname },
        select: { nickname: true },
      });
      if (!rows[0]) return json(res, 401, { error: "로그인 세션이 만료되었습니다." });
      return json(res, 200, rows[0]);
    }
    if (req.method === "POST" && url.pathname === "/api/auth/logout") {
      if (!appUrl || req.headers.origin !== appUrl.origin) return json(res, 403, { error: "허용되지 않은 요청입니다." });
      const session = getCookie(req, sessionCookie);
      if (db && isToken(session)) {
        await db.loginSession.deleteMany({ where: { tokenHash: hash(session) } });
      }
      res.setHeader("Set-Cookie", cookie(sessionCookie, "", 0));
      return json(res, 200, { ok: true });
    }
    if (req.method === "GET" && url.pathname === "/api/leaderboard") {
      const mode = url.searchParams.get("mode");
      if (mode !== "single" && mode !== "multi") return json(res, 400, { error: "게임 모드를 선택해 주세요." });
      if (!db) return json(res, 503, { error: "순위표 데이터베이스가 연결되지 않았습니다." });
      const rows = await db.$queryRaw`
        WITH totals AS (
          SELECT member_id, CASE WHEN ${mode} = 'single' THEN max(score) ELSE count(*) END AS value
          FROM lion_results WHERE mode = ${mode} GROUP BY member_id
        )
        SELECT dense_rank() OVER (ORDER BY value DESC) AS rank, m.nickname, value
        FROM totals JOIN lion_members m ON m.id = totals.member_id
        ORDER BY value DESC, totals.member_id LIMIT 10
      `;
      return json(res, 200, { entries: rows.map(({ rank, nickname, value }) => ({
        rank: Number(rank), nickname, value: Number(value),
      })) });
    }
    if (url.pathname.startsWith("/api/shop")) return shop(req, res, url);
    return json(res, 404, { error: "요청을 찾을 수 없습니다." });
  }

  async function shopState(memberId) {
    const row = await db.member.findUnique({
      where: { id: memberId },
      select: {
        points: true, practiceGames: true, singleGames: true, multiWins: true, backgroundSkin: true, marbleSkin: true,
        skins: { select: { skinId: true } },
      },
    });
    if (!row) return null;
    return {
      points: row.points,
      price: SKIN_PRICE,
      practiceGames: row.practiceGames,
      singleGames: row.singleGames,
      multiWins: row.multiWins,
      practiceReward: PRACTICE_REWARD,
      singleReward: SINGLE_REWARD,
      multiWinReward: MULTI_WIN_REWARD,
      owned: row.skins.map(({ skinId }) => skinId).filter((id) => findSkin(id)),
      equipped: { background: row.backgroundSkin, marble: row.marbleSkin },
    };
  }

  async function shop(req, res, url) {
    if (!db) return json(res, 503, { error: "데이터베이스가 연결되지 않았습니다." });
    if (req.method === "POST" && (!appUrl || req.headers.origin !== appUrl.origin)) {
      return json(res, 403, { error: "허용되지 않은 요청입니다." });
    }
    const account = await member(req);
    if (!account) return json(res, 401, { error: "카카오 로그인 후 이용할 수 있습니다." });
    if (req.method === "GET" && url.pathname === "/api/shop") {
      return json(res, 200, await shopState(account.id));
    }
    if (req.method === "POST" && url.pathname === "/api/shop/purchase") {
      const body = await readJson(req);
      const skin = findSkin(body?.skinId);
      if (!skin) return json(res, 400, { error: "존재하지 않는 스킨입니다." });
      const outcome = await db.$transaction(async (tx) => {
        const owned = await tx.memberSkin.findUnique({
          where: { memberId_skinId: { memberId: account.id, skinId: skin.id } }, select: { skinId: true },
        });
        if (owned) return "owned";
        const { count } = await tx.member.updateMany({
          where: { id: account.id, points: { gte: SKIN_PRICE } },
          data: { points: { decrement: SKIN_PRICE } },
        });
        if (!count) return "points";
        await tx.memberSkin.create({ data: { memberId: account.id, skinId: skin.id } });
        return "ok";
      }).catch((error) => {
        if (error?.code === "P2002") return "owned";
        throw error;
      });
      if (outcome === "owned") return json(res, 409, { error: "이미 보유한 스킨입니다." });
      if (outcome === "points") return json(res, 400, { error: "포인트가 부족합니다." });
      return json(res, 200, await shopState(account.id));
    }
    if (req.method === "POST" && url.pathname === "/api/shop/equip") {
      const body = await readJson(req);
      const type = body?.type;
      if (type !== "background" && type !== "marble") return json(res, 400, { error: "스킨 종류를 확인해 주세요." });
      const skinId = body?.skinId ?? null;
      if (skinId !== null) {
        if (!findSkin(skinId, type)) return json(res, 400, { error: "존재하지 않는 스킨입니다." });
        const owned = await db.memberSkin.findUnique({
          where: { memberId_skinId: { memberId: account.id, skinId } }, select: { skinId: true },
        });
        if (!owned) return json(res, 403, { error: "구매한 스킨만 적용할 수 있습니다." });
      }
      await db.member.update({
        where: { id: account.id },
        data: type === "background" ? { backgroundSkin: skinId } : { marbleSkin: skinId },
      });
      return json(res, 200, await shopState(account.id));
    }
    return json(res, 404, { error: "요청을 찾을 수 없습니다." });
  }

  // Saves a finished round once and awards points: solo rounds count completed games,
  // multiplayer rounds count wins. Returns the reward only when this call recorded the round.
  async function record(roundId, memberId, mode, score) {
    if (!db || !memberId) return null;
    return db.$transaction(async (tx) => {
      const { count } = await tx.matchResult.createMany({
        data: { roundId, memberId, mode, score },
        skipDuplicates: true,
      });
      if (!count) return null;
      const { field, rule } = roundRewards[mode];
      const counted = await tx.member.update({
        where: { id: memberId },
        data: { [field]: { increment: 1 } },
        select: { [field]: true, points: true },
      });
      const progress = counted[field];
      const earned = progress % rule.every === 0 ? rule.points : 0;
      let points = counted.points;
      if (earned) {
        ({ points } = await tx.member.update({
          where: { id: memberId },
          data: { points: { increment: earned } },
          select: { points: true },
        }));
      }
      return { mode, earned, points, progress: progress % rule.every, every: rule.every };
    });
  }

  return { handle, member, record };
}
