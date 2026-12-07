"""
시작점 알림 보류·지정 시각 알림 시험 (에뮬레이션)
- 빌드된 서버(dist/index.js)를 임시 데이터 폴더로 실행
- 경로 B(서버 푸시): 로컬 HTTPS 수신기로 실제 Web Push 암호문을 받아 복호화
- 경로 A(앱 내 알림): 헤드리스 Chrome으로 앱을 열고 안내 문구·브라우저 알림 호출을 기록
- 실제 시계를 쓰고, 사용자의 '마지막 움직임 시각'만 19분 30초 전으로 맞춰 20분 휴식 주기가 30초 뒤 도달하게 함
실행: scripts 폴더에서 python3 notify-hold-test.py <저장소 루트> <출력 폴더>  (cert.pem·key.pem은 test-results.md의 openssl 명령으로 먼저 만든다. 커밋하지 않는다.)
"""
import json, os, signal, subprocess, sys, tempfile, time, urllib.request
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

REPO, OUT = sys.argv[1], sys.argv[2]
HERE = os.path.dirname(os.path.abspath(__file__))
os.makedirs(OUT, exist_ok=True)
KST = ZoneInfo("Asia/Seoul")
PORT, PUSH_PORT = 5731, 7443
BASE = f"http://127.0.0.1:{PORT}"
LOG = open(os.path.join(OUT, "run.log"), "w")

def log(msg):
    line = f"{datetime.now(KST).strftime('%H:%M:%S')} {msg}"
    print(line, flush=True); LOG.write(line + "\n"); LOG.flush()

def kst(): return datetime.now(KST)
def hm(d): return d.strftime("%H:%M")

def call(method, path, body=None, tok=None):
    req = urllib.request.Request(BASE + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {tok}"} if tok else {})})
    try:
        with urllib.request.urlopen(req) as r:
            t = r.read().decode(); return r.status, (json.loads(t) if t and t.strip().startswith(("{", "[")) else t)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()

# ---- 자정 경계 피하기: 시험에 약 9분 필요 ----
n = kst()
if (n + timedelta(minutes=9)).date() != n.date():
    wait = (n.replace(hour=0, minute=1, second=0, microsecond=0) + timedelta(days=1) - n).total_seconds()
    log(f"자정 경계를 피하려고 {int(wait)}초 대기")
    time.sleep(wait)

data_dir = tempfile.mkdtemp(prefix="sijakjeom-devtest-")
env = {k: v for k, v in os.environ.items() if k != "DATABASE_URL"}
env.update(PORT=str(PORT), DATA_DIR=data_dir, NODE_ENV="production",
           NODE_EXTRA_CA_CERTS=os.path.join(HERE, "cert.pem"), NO_PROXY="127.0.0.1,localhost", no_proxy="127.0.0.1,localhost")
for k in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"):
    env.pop(k, None)

recv = subprocess.Popen(["node", os.path.join(HERE, "push-receiver.mjs"), REPO, str(PUSH_PORT), OUT], cwd=HERE, env=env)
def start_server():
    p = subprocess.Popen(["node", "dist/index.js"], cwd=REPO, env=env, stdout=open(os.path.join(OUT, "server.log"), "a"), stderr=subprocess.STDOUT)
    for _ in range(80):
        try:
            if call("GET", "/api/config")[0] == 200: return p
        except Exception: pass
        time.sleep(0.25)
    raise SystemExit("서버 시작 실패")
srv = start_server()
time.sleep(0.5)
keys = json.load(open(os.path.join(OUT, "sub-keys.json")))

# ---- 사용자 준비 ----
labels = ["A1", "A2", "A3", "A5", "B1", "B2", "B3", "B5", "R"]
users = {}
rnd = str(int(time.time()))
for L in labels:
    st, d = call("POST", "/api/auth/signup", {"nickname": L, "email": f"{L.lower()}{rnd}@test.local", "password": "pass1234"})
    assert st in (200, 201), (st, d)
    u = d["user"]; users[L] = u
    st, d2 = call("PATCH", f"/api/users/{u['id']}", {"breakIntervalMin": 20}, u["token"])
    assert st == 200 and d2["user"]["breakIntervalMin"] == 20
    users[L] = u = {**d2["user"], "token": u["token"]}  # 앱에서 설정을 바꿀 때처럼 변경 응답을 세션에 저장
    if L.startswith("B") or L == "R":
        st, _ = call("POST", f"/api/users/{u['id']}/push", {"subscription": {"endpoint": f"https://127.0.0.1:{PUSH_PORT}/{L}", "keys": keys}}, u["token"])
        assert st == 201

now = kst()
dow = (now.weekday() + 1) % 7  # JS getDay: 일=0
E = (now + timedelta(minutes=3)).replace(second=0, microsecond=0)  # 수업 종료 시각
cls_start = (now - timedelta(minutes=1)).replace(second=0, microsecond=0)
for L in ["A1", "A2", "A3", "B1", "B2", "B3"]:
    u = users[L]
    st, _ = call("POST", f"/api/users/{u['id']}/schedule", {"day": dow, "start": hm(cls_start), "end": hm(E), "title": "시험 수업", "notify": False}, u["token"])
    assert st == 201
R = users["R"]
R1, R2 = E, E + timedelta(minutes=1)
call("POST", f"/api/users/{R['id']}/reminders", {"day": None, "time": hm(R1), "label": "R1 수업 없는 시각"}, R["token"])
call("POST", f"/api/users/{R['id']}/schedule", {"day": dow, "start": hm(R2), "end": hm(R2 + timedelta(minutes=1)), "title": "R 수업", "notify": False}, R["token"])
call("POST", f"/api/users/{R['id']}/reminders", {"day": None, "time": hm(R2), "label": "R2 수업 중인 시각"}, R["token"])
log(f"수업 {hm(cls_start)}~{hm(E)} (A1~A3, B1~B3) · 지정 알림 R1 {hm(R1)}(수업 없음), R2 {hm(R2)}(수업 {hm(R2)}~{hm(R2 + timedelta(minutes=1))})")

# ---- 마지막 움직임 시각을 19분 30초 전으로 (R 제외) ----
srv.send_signal(signal.SIGTERM); srv.wait()
dbp = os.path.join(data_dir, "db.json")
db = json.load(open(dbp))
T0 = datetime.now(timezone.utc)
seed = (T0 - timedelta(minutes=19, seconds=30)).isoformat().replace("+00:00", "Z")
for L in labels:
    if L != "R": db["state"][users[L]["id"]]["lastMovedAt"] = seed
json.dump(db, open(dbp, "w"))
srv = start_server()
due = T0 + timedelta(seconds=30)
log(f"서버 재시작. 마지막 움직임 {seed} → 20분 도달 예정 {due.astimezone(KST).strftime('%H:%M:%S')}")

# ---- 브라우저(경로 A) ----
INIT = """
(() => {
  window.__ev = [];
  const rec = (kind, text) => window.__ev.push({ kind, text, at: new Date().toISOString() });
  class N { constructor(t, o) { rec('notification', t + ' | ' + (o && o.body)); } static permission = 'granted'; static requestPermission() { return Promise.resolve('granted'); } }
  window.Notification = N;
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) { if (n.nodeType === 1) { const t = n.classList?.contains('toast-message') ? n : n.querySelector?.('.toast-message'); if (t) rec('toast', t.textContent); } } })
    .observe(document, { childList: true, subtree: true });
})();
"""
pw = sync_playwright().start()
browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True)
pages = {}
for L in ["A1", "A2", "A3", "A5"]:
    u = users[L]
    ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR", timezone_id="Asia/Seoul")
    ctx.add_init_script(f"localStorage.setItem('sijakjeom_session_user', {json.dumps(json.dumps(u))}); localStorage.setItem('sijakjeom_bodyinfo_asked_{u['id']}', '1'); localStorage.setItem('sijakjeom_detect_banner','off');")
    ctx.add_init_script(INIT)
    p = ctx.new_page(); p.goto(BASE + "/"); pages[L] = p
log("브라우저 4개 열림 (A1, A2, A3, A5)")

def held_state():
    try: d = json.load(open(dbp))
    except Exception: return {}
    return {L: bool(d["state"].get(users[L]["id"], {}).get("held")) for L in labels}

timeline, seen_held, acted, shots = [], {}, False, set()
end_at = (R2 + timedelta(minutes=1, seconds=40)).astimezone(timezone.utc)
while datetime.now(timezone.utc) < end_at:
    h = held_state()
    for L, v in h.items():
        if v and L not in seen_held:
            seen_held[L] = datetime.now(timezone.utc).isoformat(); log(f"{L} 서버 보류(held) 기록 확인")
    for L, p in pages.items():
        evs = p.evaluate("window.__ev.splice(0)")
        for e in evs:
            timeline.append({"user": L, "path": "A", **e}); log(f"{L} 앱 {e['kind']}: {e['text']}")
            if e["kind"] == "toast" and L not in shots:
                p.screenshot(path=os.path.join(OUT, f"{L}-toast.png")); shots.add(L)
    if not acted and datetime.now(timezone.utc) >= T0 + timedelta(seconds=75):
        for L in ["A2", "B2"]:
            u = users[L]; st, _ = call("POST", "/api/movements", {"user_id": u["id"], "exerciseId": "walk_easy", "durationSec": 60}, u["token"]); log(f"{L} 보류 중 걷기 완료 기록 → {st}")
        for L in ["A3", "B3"]:
            u = users[L]; st, _ = call("PATCH", f"/api/users/{u['id']}", {"trackingEnabled": False}, u["token"]); log(f"{L} 보류 중 타이머 끔 → {st}")
        p = pages["A3"]; p.screenshot(path=os.path.join(OUT, "A3-before-off.png"))
        acted = True
    time.sleep(1)

# ---- 수집 ----
pushes = []
pf = os.path.join(OUT, "push-received.jsonl")
if os.path.exists(pf):
    for line in open(pf):
        r = json.loads(line); pushes.append(r); timeline.append({"user": r["path"].strip("/"), "path": "B", "kind": "push", "text": (r["payload"] or {}).get("body") or r["error"], "at": r["at"]})
csv = {}
for L in ["B1", "A1"]:
    u = users[L]; st, t = call("GET", f"/api/users/{u['id']}/export", None, u["token"])
    rows = t.strip().split("\n"); H = rows[0].split(","); V = rows[-1].split(",")
    csv[L] = {"alerts": V[H.index("alerts")], "alerts_responded": V[H.index("alerts_responded")]}
json.dump({"T0": T0.isoformat(), "due": due.isoformat(), "class_end": E.isoformat(), "R1": R1.isoformat(), "R2": R2.isoformat(),
           "seen_held": seen_held, "timeline": sorted(timeline, key=lambda x: x["at"]), "csv": csv,
           "commit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=REPO).decode().strip(),
           "node": subprocess.check_output(["node", "-v"]).decode().strip(), "chrome": browser.version},
          open(os.path.join(OUT, "result.json"), "w"), ensure_ascii=False, indent=1)
log(f"CSV alerts: {csv}")
browser.close(); pw.stop(); srv.terminate(); recv.terminate()
log("끝")
