# K-LIVE v1.7.0 · 화상회의 전용 홈 / 관리자 콘솔 분리 패치
기준: v1.6.0 오디오 안전 패치 적용 완료 프로젝트. 변경 파일만 포함.
1. 운영 종료 및 백업: 소스, .env, 인증서, DB, 볼륨, 녹화 자료. docker compose down -v 금지.
2. ZIP 전체를 기존 INSTALL.cmd 위치에 덮어쓰고 .env에 ADMIN_LOGIN_NUMBER(6~32자리 숫자)를 직접 추가한다. 기존 ADMIN_PASSWORD는 유지한다. 번호 미설정 시 신규 관리자 콘솔 로그인 불가.
3. INSTALL.cmd 또는 기존 승인된 Compose 프로필로 재빌드/기동. root에서 화상회의, /admin/에서 미디어 운영 콘솔 확인. npm ci 필요.
4. Pages 실제 연결을 원하면 GitHub 변경 소스 포함 functions/까지 커밋, Pages 빌드 명령 npm run build:pages, dist, Node 22 이상. 승인된 원본 서버 연결 비밀값과 Cloudflare Tunnel/Service Auth, 계정/채널 승인 후 사용.
5. docs/V1.7_KLIVE_DEPLOYMENT.md 및 docs/V1.7_TEST_REPORT.md 참조. 기존 v1.6 하울링 관련 실제 회의실 음향 검증도 계속 필요.
