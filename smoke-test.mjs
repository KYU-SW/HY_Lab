/**
 * 스모크 테스트: 빌드된 서버(dist/index.js)를 임시 데이터 폴더·임시 포트로 띄우고
 * 가입 → 로그인 → 좌식 기록 → 일정 → 운동 완료 → 조회 → CSV → 권한·입력 오류 → 계정 삭제를 확인한다.
 * 실제 DB(DATABASE_URL)는 쓰지 않는다. 실행: npm run build && npm run test:smoke
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const PORT = 5600 + Math.floor(Math.random() * 300);
const B = `http://127.0.0.1:${PORT}`;
const dataDir = mkdtempSync(path.join(tmpdir(), "sijakjeom-smoke-"));
const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, NODE_ENV: "production" };
delete env.DATABASE_URL;
const server = spawn(process.execPath, ["dist/index.js"], { env, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
server.stdout.on("data", (d) => (log += d));
server.stderr.on("data", (d) => (log += d));

const out = [];
const j = (m, p, body, tok) => fetch(B + p, { method: m, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
const T = async (id, name, fn) => { try { const [ok, got] = await fn(); out.push({ id, name, ok, got: String(got) }); } catch (e) { out.push({ id, name, ok: false, got: "오류 " + e.message }); } };

async function waitUp() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(B + "/api/config")).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("서버가 15초 안에 뜨지 않음\n" + log);
}

let code = 1;
try {
  await waitUp();
  const r = Math.random().toString(36).slice(2, 8);
  const signup = async (n) => (await (await j("POST", "/api/auth/signup", { nickname: n, email: `${n}${r}@test.local`, password: "pass1234" })).json()).user;
  const a = await signup("smokea"), b = await signup("smokeb");
  const hm = (d) => d.toLocaleTimeString("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit" });
  const now = new Date();
  const dow = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Seoul" })).getDay();
  // 지금 앞뒤 1시간 수업. 자정을 넘으면 시작 23:18·끝 01:18처럼 뒤집히므로 같은 날(00:00~23:59) 안으로 자른다.
  const clsStart = hm(new Date(+now - 3600e3)) > hm(now) ? "00:00" : hm(new Date(+now - 3600e3));
  const clsEnd = hm(new Date(+now + 3600e3)) < hm(now) ? "23:59" : hm(new Date(+now + 3600e3));

  await T("SM01", "회원가입·로그인", async () => { const res = await j("POST", "/api/auth/login", { email: `smokea${r}@test.local`, password: "pass1234" }); const d = await res.json(); return [res.status === 200 && !!(d.user?.token ?? d.token), res.status]; });
  await T("SM02", "토큰 없이 요청 → 401", async () => { const s = (await j("GET", `/api/dashboard/${a.id}`)).status; return [s === 401, s]; });
  await T("SM03", "다른 사용자 기록 → 403", async () => { const s = (await j("GET", `/api/dashboard/${b.id}`, null, a.token)).status; return [s === 403, s]; });
  await T("SM04", "좌식 타이머 기록(heartbeat)", async () => { const res = await j("POST", "/api/heartbeat", { user_id: a.id, seconds: 30 }, a.token); const d = await res.json(); return [res.status === 200 && d.todaySeconds >= 30, `오늘 ${d.todaySeconds}초`]; });
  await T("SM05", "목표 저장(앉을 시간 4시간, 목표 5회)", async () => { const d = await (await j("PUT", `/api/users/${a.id}/today`, { goal: 5, plannedSitMin: 240 }, a.token)).json(); return [d.summary?.goal === 5 && d.summary?.goalRec === 8, `목표 ${d.summary?.goal}, 권장 ${d.summary?.goalRec}`]; });
  await T("SM06", "일정 등록(지금 앞뒤 1시간 수업)", async () => { const s = (await j("POST", `/api/users/${a.id}/schedule`, { day: dow, start: clsStart, end: clsEnd, title: "스모크 수업", notify: false }, a.token)).status; return [s < 300, s]; });
  await j("PATCH", `/api/users/${a.id}`, { trackingEnabled: false }, a.token);
  await T("SM14", "타이머 끈 뒤 heartbeat는 누적 안 됨", async () => { const d = await (await j("POST", "/api/heartbeat", { user_id: a.id, seconds: 30 }, a.token)).json(); return [d.todaySeconds === 30, `오늘 ${d.todaySeconds}초 (끄기 전 30초)`]; });
  await T("SM07", "운동 완료 → 일어나기 1회", async () => { const d = await (await j("POST", "/api/movements", { user_id: a.id, exerciseId: "walk_easy", durationSec: 300, check: "verified" }, a.token)).json(); return [d.summary?.standCount === 1, `일어나기 ${d.summary?.standCount}`]; });
  await T("SM08", "캘린더에 같은 기록", async () => { const month = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" }).slice(0, 7); const d = await (await j("GET", `/api/calendar/${a.id}?month=${month}`, null, a.token)).json(); const day = (d.days ?? d).find?.((x) => x.movementCount > 0); return [!!day && day.summary.standCount === 1 && day.breaks?.length === 1, `일어나기 ${day?.summary?.standCount}, 움직임 구간 ${day?.breaks?.length}`]; });
  await T("SM09", "통계·캘린더·CSV 좌식 분 일치", async () => {
    const month = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" }).slice(0, 7);
    const cal = await (await j("GET", `/api/calendar/${a.id}?month=${month}`, null, a.token)).json();
    const day = (cal.days ?? cal).find?.((x) => x.movementCount > 0);
    const wk = await (await j("GET", `/api/weekly/${a.id}`, null, a.token)).json();
    const today = (wk.days ?? wk).at?.(-1);
    const csv = (await (await j("GET", `/api/users/${a.id}/export`, null, a.token)).text()).trim().split("\n");
    const H = csv[0].split(","), R = csv.at(-1).split(",");
    const c = Number(R[H.indexOf("combined_estimate_min")]);
    return [day?.sitMin === c && today?.minutes === c && Number(R[H.indexOf("confirmed_stand_min")]) === 5, `캘린더 ${day?.sitMin} · 통계 ${today?.minutes} · CSV ${c}분, 제외 ${R[H.indexOf("confirmed_stand_min")]}분`];
  });
  await T("SM10", "잘못된 입력 → 400 (목표 0회, 없는 운동, 시간 형식)", async () => { const s = [(await j("PUT", `/api/users/${a.id}/today`, { goal: 0 }, a.token)).status, (await j("POST", "/api/movements", { user_id: a.id, exerciseId: "flying", durationSec: 60 }, a.token)).status, (await j("POST", `/api/users/${a.id}/schedule`, { day: 1, start: "9시", end: "10:00", title: "x" }, a.token)).status]; return [s.every((x) => x === 400), s.join(",")]; });
  await T("SM11", "동의 없이 건강 정보 저장 → 400", async () => { const s = (await j("PATCH", `/api/users/${a.id}`, { profile: { weightKg: 70 } }, a.token)).status; return [s === 400, s]; });
  await T("SM12", "CSV에 이메일 없음", async () => { const t = await (await j("GET", `/api/users/${a.id}/export`, null, a.token)).text(); return [!t.includes("@test.local"), "이메일 미포함"]; });
  await T("SM13", "계정 삭제 후 토큰 무효", async () => { const s1 = (await j("DELETE", `/api/users/${b.id}`, null, b.token)).status; const s2 = (await j("GET", `/api/dashboard/${b.id}`, null, b.token)).status; return [s1 === 204 && s2 === 401, `${s1} → ${s2}`]; });

  for (const x of out) console.log(`${x.ok ? "PASS" : "FAIL"} ${x.id} ${x.name} — ${x.got}`);
  const failed = out.filter((x) => !x.ok).length;
  console.log(`\n${out.length - failed}/${out.length} passed`);
  if (process.argv.includes("--json")) console.log(JSON.stringify(out));
  code = failed ? 1 : 0;
} catch (e) {
  console.error(e.message);
} finally {
  server.kill();
  rmSync(dataDir, { recursive: true, force: true });
  process.exit(code);
}
