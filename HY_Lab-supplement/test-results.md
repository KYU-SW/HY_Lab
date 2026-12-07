# 시험 결과

시험일 2026-12-06 · 기준: `main`(7aed959) + 좌식 합산·좌식시간 통일·시험 추가 수정본 · Node.js 22 · Linux

## 요약

| 구분 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 타입 검사 | `npm run check` | 성공, 오류 0 | [typecheck.log](verification/typecheck.log) |
| 프로덕션 빌드 | `npm run build` | 성공, 화면·서버 번들 생성 | [build.log](verification/build.log) |
| 단위 시험 | `npm run test:unit` ([tests/scoring.test.ts](tests/scoring.test.ts)) | **31/31 통과** | [unit-test.log](verification/unit-test.log) |
| 스모크 테스트 | `npm run test:smoke` ([scripts/smoke-test.mjs](scripts/smoke-test.mjs)) | **14/14 통과** | [smoke-test.log](verification/smoke-test.log) |
| CI | [.github/workflows/ci.yml](.github/workflows/ci.yml) | PR·main 반영마다 위 4단계 자동 실행 | GitHub Actions 탭 |
| API 단위 시험 (로컬 추가) | 시험 서버에 요청 23건 | 23/23 통과 | 단위시험계획서 V0.0.3 5장 |
| 화면 흐름 시험 (로컬 추가) | Playwright, iPhone 13 화면 크기 | 11/11 통과 | 통합시험계획서 V0.0.2 3장 |
| 알림 보류·지정 시각 알림 (에뮬레이션) | 실제 서버 + 헤드리스 Chrome + 로컬 푸시 수신기, 2026-12-07 | **11/11 통과** (실기기 아님) | [device-test.md 0절](device-test.md), [로그](verification/device-emulation/) |
| 실기기 시험 | iPhone·Android 실제 걷기·푸시 | 미실행 (팀원 점검으로 일부 확인) | 아래 "남은 시험" |

모든 자동 시험은 임시 데이터 폴더와 별도 포트에서 실행한다. 실제 사용자 DB(`DATABASE_URL`)는 시험 프로세스에 전달하지 않는다.

## 단위 시험 (31건)

| 묶음 | 건수 | 확인한 규칙 |
| --- | --- | --- |
| 일어나기 인정·목표 (U01~U10) | 10 | 30분 안 중복 1회, 앉아서 한 동작 제외, 목표 범위(÷30·÷60), 상한 48회, 목표 +1 제안 조건, 강도 분 계산 |
| 운동 추천·권장 시간·칼로리 (U11~U17) | 7 | 무릎 불편 시 스쿼트·런지 제외, 강의실에서 버피·점핑잭 제외, 1분이면 짧은 이동만, 운동 수준별 1순위, 추천 제외 목록, 30분 이상 앉으면 5분, 몸 정보 없으면 칼로리 미표시 |
| 걷기 감지 (U18~U25) | 8 | 주머니·손에 든 걷기는 감지, 정지·흔들기·버스 진동은 무시, GPS 정지·걷기·탈것 구분 |
| 좌식 구간 합산 (S01~S06) | 6 | 9~11시 수업 + 10:00~10:05 걷기 → 합계 115분·최장 60분, 겹침 한 번, 앉아서 한 동작은 빼지 않음, 미확인 제외, 시작·끝 모르는 기록은 만들지 않음 |

## 스모크 테스트 (14건)

| ID | 흐름 | 결과 |
| --- | --- | --- |
| SM01 | 회원가입·로그인 | 통과 |
| SM02~SM03 | 토큰 없음 401, 다른 사용자 기록 403 | 통과 |
| SM04, SM14 | 좌식 타이머 기록(heartbeat), 타이머 끈 뒤에는 누적 안 됨 | 통과 |
| SM05 | 앉을 시간 4시간 → 권장 8회, 목표 5회 저장 | 통과 |
| SM06 | 지금 앞뒤 1시간 수업 일정 등록 | 통과 |
| SM07~SM08 | 걷기 5분 완료 → 일어나기 1회, 캘린더에 같은 기록 | 통과 |
| SM09 | 캘린더·통계·CSV 좌식 분이 같은 값, 움직인 5분 제외 | 통과 |
| SM10~SM11 | 잘못된 입력 400, 동의 없는 건강 정보 400 | 통과 |
| SM12~SM13 | CSV에 이메일 없음, 계정 삭제 후 토큰 무효 | 통과 |

## 이전 시험 절차(T01~T13)와의 대응

| ID | 내용 | 결과 |
| --- | --- | --- |
| T01 | 가입 후 로그인 | 통과 (SM01) |
| T02 | 타이머 동기화, 끄면 누적 중지 | 통과 (SM04, SM14) |
| T03 | 동작 완료 후 캘린더 일치 | 통과 (SM07~SM08, 화면 I04~I05) |
| T04~T07 | 무음 일정 중 보류 → 종료 후 재판단, 보류 중 움직임·타이머 끄기 시 취소 | 통과 (에뮬레이션 D01~D04, 앱 내·서버 푸시 두 경로). 실기기 확인은 남음 |
| T08 | 장소·시간·제외 운동에 따른 추천 | 통과 (U11~U15) |
| T09 | 목표 상향 조건 | 통과 (U07~U09) |
| T10 | 앉아서 한 동작·30분 중복 | 통과 (U01~U03) |
| T11 | 잘못된 운동 ID·입력 | 통과 (SM10) |
| T12 | 기기 푸시 | 일부: 서버가 암호화된 Web Push를 정상 발송함은 확인(D02·D05·D08 수신기 복호화). 기기 알림 센터 표시는 미실행 |
| T13 | 지정 시각 알림 (수업 없는 시각 발송, 수업 중 건너뜀) | 통과 (에뮬레이션 D08~D09). 실기기 확인은 남음 |

## 남은 시험

| 시험 | 담당 | 기록 방법 |
| --- | --- | --- |
| 실내·손에 든 걷기 자동 정지, 흔들기 무시 (iPhone·Android) | 실기기 점검 | 실패 시 설정 > 감지 기록 보기 캡처 |
| 수업 중 알림 보류 → 종료 후 알림, 보류 중 움직이면 취소 (로직은 에뮬레이션 통과, 휴대폰 표시 확인) | 실기기 점검 | [device-test.md](device-test.md) 5절 |
| 홈 화면 추가 후 백그라운드 푸시 | 실기기 점검 | 기기·OS 버전 |

## 다시 실행하는 법

```bash
npm ci --legacy-peer-deps
npm run check && npm run build && npm test

# 알림 보류 에뮬레이션 (약 6분, Chrome·Python Playwright 필요)
cd scripts && openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 2 -subj "/CN=127.0.0.1" -addext "subjectAltName=IP:127.0.0.1"
python3 notify-hold-test.py .. ../verification/device-emulation/run-$(date +%m%d)
```
