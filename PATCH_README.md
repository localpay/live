# K-LIVE v1.9.0 Smart Meeting 기능 패치
기준: v1.8.0 Meeting Studio Design Patch 적용 완료 프로젝트. 변경 파일만 포함.
1. 회의 종료·백업: 소스, .env, 인증서, DB, 볼륨, 녹화 자료. docker compose down -v 금지.
2. 패치 ZIP을 기존 INSTALL.cmd 위치 기준 상대 경로 그대로 덮어쓴다. 환경변수 및 인증 데이터 유지.
3. npm ci (추가 모델 의존성 설치 필수). 기존 INSTALL.cmd 또는 승인된 Docker Compose 프로필 재빌드/기동. /는 화상회의, /admin/은 운영 콘솔.
4. GitHub 변경 소스(패키지 lock 포함) 업로드 후 Cloudflare Pages npm run build:pages, dist, Node 22 이상으로 배포. AI 모델 파일은 빌드 시 dist/vendor/seg에 포함된다. 기존 API 게이트웨이, 도메인/Tunnel, 승인 계정 보존.
5. docs/V1.9_SMART_MEETING.md 및 docs/V1.9_TEST_REPORT.md 참조. 사내 실제 모바일 단말 및 물리 음향 검증 후 운영 전환.
