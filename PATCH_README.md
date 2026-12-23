# K-LIVE v1.8.0 · Meeting Studio 디자인 패치
기준: v1.7.0 K-LIVE Responsive Portal Patch 적용 완료 프로젝트. 변경 파일만 포함.
1. 운영 종료 및 백업: 소스, .env, 인증서, DB, 볼륨, 녹화 자료. docker compose down -v 금지.
2. ZIP의 파일을 기존 INSTALL.cmd 위치 기준 상대 경로 그대로 덮어쓴다. 기존 .env 및 인증은 유지한다.
3. INSTALL.cmd 또는 기존 승인된 Compose 프로필로 재빌드/기동. root는 화상회의, /admin/은 미디어 운영 콘솔.
4. GitHub에 소스 변경 반영 후 Cloudflare Pages 재빌드: npm run build:pages / dist / Node 22 이상. 기존 v1.7 API 게이트웨이, Tunnel 및 승인 계정 설정 유지.
5. docs/V1.8_STUDIO_DESIGN.md 및 docs/V1.8_TEST_REPORT.md 참조. 실제 회의 및 현장 음향 검증 후 운영 전환.
