# 시험 결과 — 2026-12-22
개발 실행환경: Node v24.24.0, FFmpeg 7.1.6, 정식 Linux MediaMTX v1.22.1 (공식 release 바이너리 다운로드 후 확인, Docker 아님). 테스트 자격증명 및 데이터는 임시로 생성/삭제.

| 시험 | 결과 |
|---|---|
| 코드 문법 및 고유 실행 ID 검증 | PASS |
| 관리자/시청자 로그인, 오인증, CSRF 헤더·권한 구분 | PASS |
| MediaMTX Control API 실제 연결 및 키 발급 | PASS |
| MediaMTX 인증 callback: 올바른 키/오류 키/타 경로 | PASS |
| FFmpeg RTMP 합성 송출 → MediaMTX → RTSP → FFmpeg HLS | PASS |
| 인증된 세그먼트 30개 병렬 요청 | PASS |
| 인증 없는 playlist·녹화 요청 차단 | PASS |
| OBS 에뮬레이터 송출 중지 요청·정상 녹화 | PASS |
| 실제 FFmpeg 직접 합성 테스트 패턴 HLS | PASS |
| ffprobe 녹화 검수 및 MP4 HTTP 206 Range | PASS |
| 세션 로그아웃 후 조회 차단 | PASS |
| 재시작 시 fMP4 partial 파일 검수 복구(미종료 파일명 시뮬레이션) | PASS |
| Chromium UI 로그인, 합성 HLS 실제 영상 시각 확인·재생시간 증가 | PASS |
| Chromium 녹화 보관함 MP4 시각 확인·재생시간 증가 | PASS |
| Cloudflare preview 정적 빌드 / JS 문법 / YAML 구문 파싱 | PASS |

자동 시험 2개 그룹 PASS, 최종 중단/실패 0개. Chromium 초기 native HLS demux 오류를 hls.js 우선 재생 방식으로 수정하고 재시험했다. 브라우저 재생 성공 스크린샷: screenshots/live.png, screenshots/recordings.png.
30개의 병렬 segment GET은 전송 동작 시험으로 30명 장시간 동시 시청 시험을 대체하지 않는다.
Docker Desktop·Docker Compose 실제 빌드/구동, 사내 망에서 OBS GUI 연결, SSO, TLS/RTMPS, 30/300명 연속 시청부하, 실서비스 장애조치 및 보안 감사는 현 단계 미검증. 공식 버전 기반 컨테이너 설정 제공, 실제 운영 승인 전에 확인 필요.
