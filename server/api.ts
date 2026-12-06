import { enabledProviders, registerOAuthRoutes } from "./oauth";
import { authed, requireAuth } from "./auth";
import type { Express, Request, Response } from "express";
import {
  addHeartbeatSeconds,
  addPushSub,
  addReminder,
  addScheduleBlock,
  findOrCreateGoogleUser,
  getPeriodStats,
  listReminders,
  removePushSub,
  removeReminder,
  replaceIcsBlocks,
  setEdema,
  todayIso,
  updateReminder,
  createUser,
  findUserByEmail,
  getLastMovedAt,
  getMonthLog,
  getToday,
  getCurrentSegment,
  scheduleSegments,
  deleteUser,
  exportCsv,
  logAlert,
  lowResponseHours,
  touchSeen,
  moveHistory,
  setTodayPlan,
  getTodayLog,
  getUser,
  getWeeklyLog,
  hashPassword,
  isQuietNow,
  listSchedule,
  markMoved,
  publicUser,
  removeScheduleBlock,
  updateScheduleBlock,
  updateUser,
  verifyPassword,
} from "./db";
import { fetchIcsFromUrl, parseIcs } from "./ics";
import { getPublicKey } from "./push";
import { EXERCISE_BY_ID, LIMITATIONS, standBreaksOf, metCorrection, type BodyProfile, type Limitation } from "../shared/scoring";

// 몸 정보 검증: 범위를 벗어나거나 비운 값은 저장하지 않음 (모두 선택 입력)
function cleanProfile(raw: unknown): BodyProfile | null {
  if (raw === null) return {};
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown, min: number, max: number) => {
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
    return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 10) / 10 : undefined;
  };
  const p: BodyProfile = {};
  const given = (v: unknown) => v !== undefined && v !== null && v !== "";
  if (given(r.sex) && r.sex !== "male" && r.sex !== "female") return null;
  if (r.sex === "male" || r.sex === "female") p.sex = r.sex;
  const by = num(r.birthYear, 1900, new Date().getFullYear());
  if (by) p.birthYear = Math.round(by);
  const h = num(r.heightCm, 100, 250);
  if (h) p.heightCm = h;
  const w = num(r.weightKg, 25, 300);
  if (w) p.weightKg = w;
  const bf = num(r.bodyFatPct, 3, 70);
  if (bf) p.bodyFatPct = bf;
  if (given(r.activityLevel) && !["low", "mid", "high"].includes(r.activityLevel as string)) return null;
  if (r.activityLevel === "low" || r.activityLevel === "mid" || r.activityLevel === "high") p.activityLevel = r.activityLevel;
  if (Array.isArray(r.limitations)) {
    const ok = r.limitations.filter((l): l is Limitation => LIMITATIONS.includes(l as Limitation));
    if (ok.length) p.limitations = Array.from(new Set(ok));
  }
  if (Array.isArray(r.excluded)) {
    const ok = r.excluded.filter((x): x is string => typeof x === "string" && !!EXERCISE_BY_ID[x]);
    if (ok.length) p.excluded = Array.from(new Set(ok));
  }
  // 값을 넣었는데 범위를 벗어난 항목이 있으면 저장하지 않고 거부 (기존 정보를 지우지 않도록)
  if ((given(r.birthYear) && !p.birthYear) || (given(r.heightCm) && !p.heightCm) || (given(r.weightKg) && !p.weightKg) || (given(r.bodyFatPct) && !p.bodyFatPct)) return null;
  return p;
}

// 연속 좌식 구간: 안전 ~30분 / 주의 30~60분 / 위험 60분 이상
function riskZone(elapsedSeconds: number) {
  if (elapsedSeconds < 30 * 60) return { level: "safe", label: "편안함" };
  if (elapsedSeconds < 60 * 60) return { level: "notice", label: "잠깐 전환" };
  return { level: "risk", label: "오래 앉음" };
}

function requireUser(req: Request, res: Response): string | null {
  const id = (req.params.id || req.params.userId || req.body?.user_id) as string | undefined;
  if (!id || !getUser(id)) {
    res.status(404).json({ error: "존재하지 않는 사용자입니다." });
    return null;
  }
  // 토큰의 본인과 요청한 사용자가 같아야 함 (남의 기록 조회·수정 차단)
  if ((req as Request & { authUserId?: string }).authUserId !== id) {
    res.status(403).json({ error: "본인 기록만 볼 수 있어요." });
    return null;
  }
  return id;
}

const HEALTH_KEYS = ["sex", "birthYear", "heightCm", "weightKg", "bodyFatPct", "activityLevel", "limitations"] as const;
const hasHealth = (p: BodyProfile) => HEALTH_KEYS.some((k) => p[k] !== undefined);

async function verifyGoogleCredential(credential: string) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) throw new Error("구글 로그인이 아직 설정되지 않았어요.");
  const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`, {
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error("구글 인증에 실패했어요.");
  const info = (await res.json()) as { aud?: string; email?: string; email_verified?: string | boolean; name?: string };
  if (info.aud !== clientId || !info.email) throw new Error("구글 인증 정보가 올바르지 않아요.");
  if (info.email_verified !== true && info.email_verified !== "true") throw new Error("이메일이 확인되지 않은 구글 계정이에요.");
  return { email: info.email, name: info.name ?? "" };
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function registerApiRoutes(app: Express) {
  app.use("/api", requireAuth);

  // ---------- 공개 설정 (구글 클라이언트 ID, 푸시 공개키) ----------

  app.get("/api/config", (_req, res) => {
    res.json({ googleClientId: process.env.GOOGLE_CLIENT_ID || null, vapidPublicKey: getPublicKey(), providers: enabledProviders() });
  });

  registerOAuthRoutes(app);

  app.post("/api/auth/google", async (req, res) => {
    try {
      const { email, name } = await verifyGoogleCredential(String(req.body?.credential ?? ""));
      res.json(authed(findOrCreateGoogleUser(email, name)));
    } catch (e) {
      res.status(401).json({ error: e instanceof Error ? e.message : "구글 로그인에 실패했어요." });
    }
  });

  // ---------- 인증 ----------

  app.post("/api/auth/signup", (req, res) => {
    const { nickname, email, password } = req.body ?? {};
    if (!nickname || !email || !password) {
      return res.status(400).json({ error: "닉네임, 이메일, 비밀번호를 모두 입력해주세요." });
    }
    if (String(password).length < 4) {
      return res.status(400).json({ error: "비밀번호는 4자 이상이어야 해요." });
    }
    const user = createUser(String(nickname).trim(), String(email).trim(), String(password));
    if (!user) return res.status(409).json({ error: "이미 가입된 이메일입니다." });
    res.status(201).json(authed(user));
  });

  app.post("/api/auth/login", (req, res) => {
    const { email, password } = req.body ?? {};
    const user = findUserByEmail(String(email ?? ""));
    if (!user || !verifyPassword(String(password ?? ""), user.salt, user.passwordHash)) {
      return res.status(401).json({ error: "이메일 또는 비밀번호가 올바르지 않습니다." });
    }
    res.json(authed(user));
  });

  // ---------- 사용자 ----------

  app.get("/api/users/:id", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    res.json({ user: publicUser(getUser(id)!) });
  });

  app.patch("/api/users/:id", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    const { nickname, breakIntervalMin, scheduleQuietEnabled, trackingEnabled, profile, healthConsent } = req.body ?? {};
    const patch: Record<string, unknown> = {};
    if (typeof nickname === "string") {
      const trimmed = nickname.trim();
      if (!trimmed || trimmed.length > 20) return res.status(400).json({ error: "닉네임은 1~20자로 입력해주세요." });
      patch.nickname = trimmed;
    }
    if (typeof breakIntervalMin === "number") patch.breakIntervalMin = breakIntervalMin;
    if (typeof scheduleQuietEnabled === "boolean") patch.scheduleQuietEnabled = scheduleQuietEnabled;
    if (typeof trackingEnabled === "boolean") patch.trackingEnabled = trackingEnabled;
    if (healthConsent === true) patch.healthConsentAt = new Date().toISOString();
    if (healthConsent === false) { patch.healthConsentAt = undefined; patch.profile = { excluded: getUser(id)!.profile?.excluded }; } // 동의 철회 → 건강 정보 삭제
    if (profile !== undefined && healthConsent !== false) {
      const cleaned = cleanProfile(profile);
      if (!cleaned) return res.status(400).json({ error: "범위를 벗어난 값이 있어요. 출생연도·키(100~250cm)·몸무게(25~300kg)·체지방률(3~70%)을 확인해주세요." });
      if (hasHealth(cleaned) && !getUser(id)!.healthConsentAt && healthConsent !== true) return res.status(400).json({ error: "건강 정보 수집·이용에 동의해야 저장할 수 있어요." });
      patch.profile = cleaned;
    }
    const user = updateUser(id, patch);
    res.json({ user: publicUser(user!) });
  });

  // ---------- 앉은 시간 / 대시보드 ----------

  app.get("/api/dashboard/:id", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    const user = getUser(id)!;
    touchSeen(id);
    const lastMovedAt = getLastMovedAt(id);
    const trackingEnabled = user.trackingEnabled !== false;
    const elapsedSeconds = trackingEnabled ? Math.max(0, Math.round((Date.now() - new Date(lastMovedAt).getTime()) / 1000)) : 0;
    const today = getTodayLog(id);
    const zone = riskZone(elapsedSeconds);
    res.json({
      continuousSeconds: elapsedSeconds,
      todaySeconds: today.totalSeconds,
      todayMovementCount: today.movementCount,
      todayMoves: today.moves ?? [],
      todayRecoveries: today.recoveries ?? [],
      todaySegments: [...(today.segments ?? []), ...scheduleSegments(id, todayIso())],
      todayBreaks: standBreaksOf(today.moves ?? []),
      currentSegment: getCurrentSegment(id),
      lowHours: lowResponseHours(id),
      ...getToday(id),
      history: moveHistory(id),
      profile: user.profile ?? {},
      accuracy: metCorrection(user.profile).accuracy,
      breakIntervalMin: user.breakIntervalMin,
      risk: zone,
      quiet: isQuietNow(id),
      trackingEnabled,
      lastMovedAt,
    });
  });

  app.post("/api/heartbeat", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    // 타이머가 꺼져 있으면 좌식시간을 누적하지 않음
    const seconds = getUser(id)!.trackingEnabled === false ? 0 : Number(req.body?.seconds ?? 0);
    const dayLog = addHeartbeatSeconds(id, seconds);
    res.json({ todaySeconds: dayLog.totalSeconds, todayMovementCount: dayLog.movementCount });
  });

  app.post("/api/movements", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    const exerciseId = String(req.body?.exerciseId ?? "");
    if (!EXERCISE_BY_ID[exerciseId]) return res.status(400).json({ error: "알 수 없는 운동이에요." });
    const durationSec = Number(req.body?.durationSec) || 0;
    const c = req.body?.check;
    const check = c === "verified" || c === "unverified" || c === "na" ? c : undefined;
    const dayLog = markMoved(id, exerciseId, durationSec, check)!;
    res.json({
      todayMovementCount: dayLog.movementCount,
      todayMoves: dayLog.moves ?? [],
      todayRecoveries: dayLog.recoveries ?? [],
      ...getToday(id),
      history: moveHistory(id),
      standing: EXERCISE_BY_ID[exerciseId].category !== "seated",
    });
  });

  // 앱 안에서 보여준 휴식 알림 기록 (푸시는 서버가 직접 기록)
  app.post("/api/users/:id/alerts", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    logAlert(id);
    res.status(201).json({ ok: true });
  });

  // 파일럿 분석용 내 기록 내보내기 (CSV, 이름·이메일 없음)
  app.get("/api/users/:id/export", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="sijakjeom_records.csv"');
    res.send("\ufeff" + exportCsv(id));
  });

  // 계정과 모든 기록 삭제
  app.delete("/api/users/:id", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    deleteUser(id);
    res.status(204).end();
  });

  // 오늘 목표 / 예정 앉은 시간 (null이면 지움)
  app.put("/api/users/:id/today", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    const { goal, plannedSitMin } = req.body ?? {};
    const patch: { goal?: number | null; plannedSitMin?: number | null } = {};
    if (goal !== undefined) {
      if (goal !== null && !(Number.isInteger(goal) && goal >= 1 && goal <= 48)) return res.status(400).json({ error: "목표는 1~48회로 정해주세요." });
      patch.goal = goal;
    }
    if (plannedSitMin !== undefined) {
      if (plannedSitMin !== null && !(Number.isFinite(plannedSitMin) && plannedSitMin >= 30 && plannedSitMin <= 16 * 60)) return res.status(400).json({ error: "앉을 시간은 30분~16시간 사이로 정해주세요." });
      patch.plannedSitMin = plannedSitMin === null ? null : Math.round(plannedSitMin);
    }
    setTodayPlan(id, patch);
    res.json(getToday(id));
  });

  app.get("/api/weekly/:id", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    res.json({ days: getWeeklyLog(id, 7) });
  });

  app.get("/api/calendar/:id", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    const month = String(req.query.month ?? "");
    if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: "month=YYYY-MM 형식이 필요해요." });
    res.json({ month, days: getMonthLog(id, month) });
  });

  app.get("/api/stats/:id", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    const kind = req.query.period === "monthly" ? "monthly" : "weekly";
    res.json({ period: kind, items: getPeriodStats(id, kind, 7) });
  });

  app.put("/api/users/:id/signal", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    const { date, level } = req.body ?? {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date)) || String(date) > todayIso()) {
      return res.status(400).json({ error: "올바른 날짜가 아니에요." });
    }
    if (level !== null && !["없음", "약함", "보통", "심함"].includes(level)) {
      return res.status(400).json({ error: "올바른 부종 정도가 아니에요." });
    }
    setEdema(id, String(date), level);
    res.json({ date, level });
  });

  // ---------- 지정 시각 알림 ----------

  app.get("/api/users/:id/reminders", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    res.json({ reminders: listReminders(id) });
  });

  app.post("/api/users/:id/reminders", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    const { day, time, label } = req.body ?? {};
    if (!HHMM.test(String(time))) return res.status(400).json({ error: "시간은 HH:MM 형식이어야 해요." });
    const reminder = addReminder(id, {
      day: day === null || day === undefined || day === "" ? null : Number(day),
      time: String(time),
      label: String(label ?? "").slice(0, 40),
      enabled: true,
    });
    res.status(201).json({ reminder });
  });

  app.patch("/api/users/:id/reminders/:rid", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    const patch: Record<string, unknown> = {};
    if ("day" in (req.body ?? {})) patch.day = req.body.day === null ? null : Number(req.body.day);
    if (typeof req.body?.time === "string" && HHMM.test(req.body.time)) patch.time = req.body.time;
    if (typeof req.body?.label === "string") patch.label = req.body.label.slice(0, 40);
    if (typeof req.body?.enabled === "boolean") patch.enabled = req.body.enabled;
    const reminder = updateReminder(id, req.params.rid, patch);
    if (!reminder) return res.status(404).json({ error: "알림을 찾을 수 없어요." });
    res.json({ reminder });
  });

  app.delete("/api/users/:id/reminders/:rid", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    removeReminder(id, req.params.rid);
    res.status(204).end();
  });

  // ---------- 웹 푸시 구독 ----------

  app.post("/api/users/:id/push", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    const sub = req.body?.subscription;
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) return res.status(400).json({ error: "구독 정보가 올바르지 않아요." });
    addPushSub(id, { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
    res.status(201).json({ ok: true });
  });

  app.delete("/api/users/:id/push", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    if (req.body?.endpoint) removePushSub(id, String(req.body.endpoint));
    res.status(204).end();
  });

  // ---------- 캘린더(.ics) 가져오기 ----------

  app.post("/api/users/:id/schedule/import", async (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    try {
      const text = req.body?.ics ? String(req.body.ics) : await fetchIcsFromUrl(String(req.body?.url ?? ""));
      if (!text.includes("BEGIN:VCALENDAR")) return res.status(400).json({ error: "캘린더(.ics) 형식이 아니에요." });
      const { blocks, skipped } = parseIcs(text);
      const added = replaceIcsBlocks(id, blocks);
      res.json({ added: added.length, skipped, blocks: listSchedule(id) });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : "캘린더를 가져오지 못했어요." });
    }
  });

  // ---------- 수동 시간표 (알림 on/off 스케줄) ----------

  app.get("/api/users/:id/schedule", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    res.json({ blocks: listSchedule(id) });
  });

  app.post("/api/users/:id/schedule", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    const { day, start, end, title, notify, professor, place, color, groupId } = req.body ?? {};
    if (!start || !end) return res.status(400).json({ error: "시작/종료 시간을 입력해주세요." });
    if (!HHMM.test(String(start)) || !HHMM.test(String(end))) return res.status(400).json({ error: "시간 형식이 올바르지 않아요." });
    const block = addScheduleBlock(id, {
      day: day === null || day === undefined || day === "" ? null : Number(day),
      start: String(start),
      end: String(end),
      title: String(title ?? "일정").slice(0, 40),
      notify: Boolean(notify),
      ...(typeof professor === "string" && professor ? { professor: professor.slice(0, 30) } : {}),
      ...(typeof place === "string" && place ? { place: place.slice(0, 30) } : {}),
      ...(typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color) ? { color } : {}),
      ...(typeof groupId === "string" && groupId ? { groupId: groupId.slice(0, 64) } : {}),
    });
    res.status(201).json({ block });
  });

  app.patch("/api/users/:id/schedule/:blockId", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    const b = req.body ?? {};
    const patch: Record<string, unknown> = {};
    if ("day" in b) patch.day = b.day === null || b.day === "" ? null : Number(b.day);
    if (typeof b.start === "string" && HHMM.test(b.start)) patch.start = b.start;
    if (typeof b.end === "string" && HHMM.test(b.end)) patch.end = b.end;
    if (typeof b.title === "string") patch.title = b.title.slice(0, 40);
    if (typeof b.notify === "boolean") patch.notify = b.notify;
    if (typeof b.professor === "string") patch.professor = b.professor.slice(0, 30);
    if (typeof b.place === "string") patch.place = b.place.slice(0, 30);
    if (typeof b.color === "string" && /^#[0-9a-fA-F]{6}$/.test(b.color)) patch.color = b.color;
    const block = updateScheduleBlock(id, req.params.blockId, patch);
    if (!block) return res.status(404).json({ error: "일정을 찾을 수 없습니다." });
    res.json({ block });
  });

  app.delete("/api/users/:id/schedule/:blockId", (req, res) => {
    const id = requireUser(req, res);
    if (!id) return;
    removeScheduleBlock(id, req.params.blockId);
    res.status(204).end();
  });
}
