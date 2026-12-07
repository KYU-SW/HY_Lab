# 실행 폴더와 중복 구조 정리

작성일 2026-11-27 · 개정 2026-12-06

## 역할

| 위치 | 역할 |
| --- | --- |
| 저장소 루트 (`client/`, `server/`, `shared/`, `package.json`) | 현재 앱. 로컬 실행·시험·CI·배포 기준 |
| 루트의 `*.md`, `verification/` | 근거·비교·기여·평가·시험 문서와 실행 로그 |
| `tests/`, `scripts/` | 단위 시험, 스모크 테스트 |
| 중첩 `HY_Lab/` | 이전 복사본. 삭제 대상 |

루트에만 있는 파일: `shared/scoring.ts`, `client/src/pages/Timetable.tsx`, `client/src/lib/motion.ts`, `client/src/lib/bodyShapes.ts`, `server/auth.ts`. 루트 수정을 올린 뒤 배포본에 반영되는 것을 점검으로 확인해 왔다(11월 팀원 점검 대응).

## 중첩 `HY_Lab/` 삭제 절차

1. Render 대시보드 → 서비스 → Settings → **Root Directory가 비어 있는지**(저장소 루트) 확인한다. 비어 있지 않고 `HY_Lab`이면 삭제하지 말고 먼저 비운다.
2. GitHub에서 `HY_Lab/` 폴더를 열고 오른쪽 위 `...` → **Delete directory** → 커밋한다.
3. Render에서 Manual Deploy 후 로그인·기록·일정·알림을 확인한다.
4. 문제가 생기면 GitHub에서 그 커밋을 되돌린다(Revert). 이전 코드는 커밋 이력에 남아 있다.

## 확인표

| 확인 대상 | 상태 |
| --- | --- |
| 루트·중첩본 차이 | 확인됨 (루트가 최신) |
| 배포 Root Directory | 팀 확인 필요 (삭제 후 배포 정상 여부 확인) |
| 중첩본 삭제 | 2026-12-08 완료 (`c7d3443`, 조예은) |
