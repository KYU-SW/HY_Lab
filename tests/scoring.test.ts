/**
 * 공통 규칙 단위 시험 (shared/scoring.ts, client/src/lib/motion.ts)
 * 실행: npm run test:unit   (tsx로 직접 실행, 별도 프레임워크 없음)
 * 결과를 사람이 읽는 형식으로 출력하고, 하나라도 실패하면 종료 코드 1
 */
import { summarizeDay, goalRange, goalSuggestion, activeMinutesOf, recommend, recommendedSec, kcalOf, combineSitting, standBreaksOf } from "../shared/scoring";
import { StepDetector, GpsClassifier } from "../client/src/lib/motion";
const out: any[] = [];
const T = (id: string, name: string, fn: () => [boolean, string]) => { try { const [ok, got] = fn(); out.push({ id, name, ok, got }); } catch (e: any) { out.push({ id, name, ok: false, got: "오류 " + e.message }); } };
const at = (min: number) => new Date(Date.UTC(2026, 10, 27, 0, 0) + min * 60000).toISOString();
const mv = (id: string, min: number) => ({ at: at(min), exerciseId: id, durationSec: 60, priorSitSec: 1800 });
T("U01", "30분 안 두 번 일어나기", () => { const s = summarizeDay({ moves: [mv("walk_easy", 0), mv("half_squat", 10)], plannedSitMin: null, planSource: "none" }); return [s.standCount === 1 && s.standRaw === 2, `인정 ${s.standCount}, 전체 ${s.standRaw}`]; });
T("U02", "30분 넘게 떨어진 두 번", () => { const s = summarizeDay({ moves: [mv("walk_easy", 0), mv("half_squat", 35)], plannedSitMin: null, planSource: "none" }); return [s.standCount === 2, `인정 ${s.standCount}`]; });
T("U03", "앉아서 한 동작", () => { const s = summarizeDay({ moves: [mv("ankle_pump", 0)], plannedSitMin: null, planSource: "none" }); return [s.standCount === 0 && s.seatedCount === 1 && s.totalCount === 1, `일어나기 ${s.standCount}, 앉아서 ${s.seatedCount}, 전체 ${s.totalCount}`]; });
T("U04", "목표 범위 (앉을 시간 4시간)", () => { const r = goalRange(240); return [r.min === 4 && r.rec === 8, `최소 ${r.min}, 권장 ${r.rec}`]; });
T("U05", "목표 범위 (앉을 시간 없음)", () => { const r = goalRange(null); return [r.min === 1 && r.rec === null, `최소 ${r.min}, 권장 ${r.rec}`]; });
T("U06", "목표 상한 48회", () => { const s = summarizeDay({ moves: [], plannedSitMin: 600, planSource: "self", goal: 100 }); return [s.goal === 48, `목표 ${s.goal}`]; });
T("U07", "목표 제안: 5일 모두 달성", () => { const today = summarizeDay({ moves: [], plannedSitMin: 240, planSource: "self", goal: 5 }); const g = goalSuggestion(Array(5).fill({ standDone: true, goal: 5 }), today); return [g === 6, `제안 ${g}`]; });
T("U08", "목표 제안: 4일만 기록", () => { const today = summarizeDay({ moves: [], plannedSitMin: 480, planSource: "self", goal: 5 }); const g = goalSuggestion(Array(4).fill({ standDone: true, goal: 5 }), today); return [g === null, `제안 ${g}`]; });
T("U09", "목표 제안: 이미 권장 이상", () => { const today = summarizeDay({ moves: [], plannedSitMin: 240, planSource: "self", goal: 8 }); const g = goalSuggestion(Array(5).fill({ standDone: true, goal: 8 }), today); return [g === null, `제안 ${g}`]; });
T("U10", "숨찬 운동 분 (고강도 2배)", () => { const a = activeMinutesOf("jumping_jack", 60), b = activeMinutesOf("half_squat", 60), c = activeMinutesOf("ankle_pump", 60); return [a === 2 && b === 1 && c === 0, `점핑잭 ${a}, 하프스쿼트 ${b}, 발목펌프 ${c}`]; });
T("U11", "추천: 무릎 불편 → 스쿼트·런지 제외", () => { const r = recommend({ categories: ["strength"], place: "home", availableMin: 10, profile: { limitations: ["knee"] } }); const ids = r.list.map((x) => x.id); return [!ids.includes("half_squat") && !ids.includes("lunge"), `추천 ${ids.join(",")}`]; });
T("U12", "추천: 강의실에서 버피·점핑잭 제외", () => { const r = recommend({ categories: ["vigorous"], place: "class", availableMin: 10 }); const ids = r.list.map((x) => x.id); return [!ids.includes("burpee") && !ids.includes("jumping_jack"), `추천 ${ids.join(",")}`]; });
T("U13", "추천: 1분이면 짧은 이동만", () => { const r = recommend({ categories: ["walk"], place: "class", availableMin: 1 }); const ids = r.list.map((x) => x.id).sort(); return [ids.join() === "hallway,water", `추천 ${ids.join(",")}`]; });
T("U14", "추천: 운동 자주 함 → 고강도 1순위", () => { const r = recommend({ categories: ["walk", "strength", "vigorous"], place: "outdoor", availableMin: 10, profile: { activityLevel: "high" } }); return [r.list[0] && ["stairs_slow","stairs_fast","brisk_walk","jog_place","jumping_jack","burpee","jump_rope"].includes(r.list[0].id), `1순위 ${r.list[0]?.id}`]; });
T("U15", "추천: 사용자가 뺀 운동 제외", () => { const r = recommend({ categories: ["walk"], place: "home", availableMin: 10, profile: { excluded: ["water"] } }); return [!r.list.some((x) => x.id === "water"), `추천 ${r.list.map((x) => x.id).join(",")}`]; });
T("U16", "권장 시간: 30분 넘게 앉음 → 5분", () => { const a = recommendedSec("walk", 31 * 60), b = recommendedSec("walk", 10 * 60); return [a === 300 && b < 300, `31분 ${a}초, 10분 ${b}초`]; });
T("U17", "칼로리: 몸무게 없으면 표시 안 함", () => { const k = kcalOf("walk_easy", 300, undefined); return [k === null, `${k}`]; });
// 걸음 박자
const run = (f: (t: number) => number, sec = 6, hz = 60) => { const d = new StepDetector(); for (let i = 0; i < sec * hz; i++) { const t = i * 1000 / hz; d.push(0.3, 0.2, 9.8 + f(t / 1000), t); } return d.analyze(); };
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
T("U18", "걸음 박자: 주머니 걷기(1.8Hz, 진폭 1.5)", () => { const r = run((t) => 1.5 * Math.sin(2 * Math.PI * 1.8 * t) + (rnd() - 0.5) * 0.3); return [r === true, `${r}`]; });
T("U19", "걸음 박자: 손에 들고 걷기(진폭 0.6)", () => { const r = run((t) => 0.6 * Math.sin(2 * Math.PI * 1.8 * t) + (rnd() - 0.5) * 0.4); return [r === true, `${r}`]; });
T("U20", "걸음 박자: 가만히 있음", () => { const r = run(() => (rnd() - 0.5) * 0.05); return [r === false, `${r}`]; });
T("U21", "걸음 박자: 불규칙하게 흔들기", () => { const r = run(() => (rnd() - 0.5) * 8); return [r === false, `${r}`]; });
T("U22", "걸음 박자: 버스 진동(12Hz)", () => { const r = run((t) => 0.5 * Math.sin(2 * Math.PI * 12 * t) + (rnd() - 0.5) * 0.3); return [r === false, `${r}`]; });
// GPS
const gps = (speed: number) => { const g = new GpsClassifier(); for (let i = 0; i <= 15; i++) g.push({ lat: 36.3 + (speed * i) / 111320, lng: 127.35, acc: 8, t: i * 1000, speed: null }); return g.classify(null).state; };
T("U23", "GPS: 정지", () => { const s = gps(0); return [s === "still", s]; });
T("U24", "GPS: 걷기 속도(초속 1.3m)", () => { const s = gps(1.3); return [s === "walking", s]; });
T("U25", "GPS: 버스 속도(초속 10m)", () => { const s = gps(10); return [s === "vehicle", s]; });


// ---------- 좌식 구간 합산 ----------
const t = (hm: string) => `2026-11-27T${hm}:00+09:00`;
const iso = (hm: string) => new Date(t(hm)).toISOString();
const S = (a: string, b: string, source: string) => ({ start: iso(a), end: iso(b), source });
T("S01", "09~11 일정 + 10:00~10:05 걷기 기록", () => { const c = combineSitting([S("09:00", "11:00", "schedule")], standBreaksOf([{ at: iso("10:05"), exerciseId: "walk_easy", durationSec: 300 }])); return [c.totalMin === 115 && c.longestMin === 60, `합계 ${c.totalMin}분, 최장 ${c.longestMin}분, 제외 ${c.breakMin}분`]; });
T("S02", "09~11 일정만, 움직임 근거 없음", () => { const c = combineSitting([S("09:00", "11:00", "schedule")], []); return [c.totalMin === 120 && c.bySource.schedule === 120 && !c.bySource.estimate, `합계 ${c.totalMin}분, 일정 추정 ${c.bySource.schedule}분`]; });
T("S03", "타이머 09:30~10:30 + 일정 09~11 겹침", () => { const c = combineSitting([S("09:00", "11:00", "schedule"), S("09:30", "10:30", "estimate")], []); return [c.totalMin === 120 && c.bySource.estimate === 60 && c.bySource.schedule === 120, `합계 ${c.totalMin}분 (추정 ${c.bySource.estimate} · 일정 ${c.bySource.schedule} 따로 표시)`]; });
T("S04", "앉아서 한 동작은 빼지 않음", () => { const c = combineSitting([S("09:00", "11:00", "schedule")], standBreaksOf([{ at: iso("10:05"), exerciseId: "ankle_pump", durationSec: 300 }])); return [c.totalMin === 120, `합계 ${c.totalMin}분`]; });
T("S05", "미확인 구간은 합계에서 제외", () => { const c = combineSitting([S("09:00", "10:00", "estimate"), S("10:00", "11:00", "unknown")], []); return [c.totalMin === 60 && c.bySource.unknown === 60, `합계 ${c.totalMin}분, 미확인 ${c.bySource.unknown}분`]; });
T("S06", "시작·끝 모르는 예전 기록은 만들지 않음", () => { const b = standBreaksOf([{ at: "", exerciseId: "walk_easy", durationSec: 60 }, { at: iso("10:00"), exerciseId: "walk_easy", durationSec: 0 }]); return [b.length === 0, `제외 구간 ${b.length}개`]; });


// ---------- 결과 ----------
const failed = out.filter((x) => !x.ok);
for (const x of out) console.log(`${x.ok ? "PASS" : "FAIL"} ${x.id} ${x.name} — ${x.got}`);
console.log(`\n${out.length - failed.length}/${out.length} passed`);
if (process.argv.includes("--json")) console.log(JSON.stringify(out));
process.exit(failed.length ? 1 : 0);
