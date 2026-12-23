# K-LIVE Enterprise v2.0.0 패치 적용
기준: v1.9.0 Smart Meeting Patch까지 적용한 프로젝트. 변경 및 신규 파일만 포함.
1. 사용 중인 회의와 송출을 종료하고 기존 소스, .env, SQLite DB, 인증서, Docker 볼륨/녹화/파일을 백업한다. 운영 DB를 복제한 시험 환경에서 먼저 검증. docker compose down -v 금지.
2. ZIP의 상대 경로 그대로 INSTALL.cmd 위치에 덮어쓴다. 기존 환경변수와 계정은 유지. SQLite 신규 테이블은 기동 시 생성된다.
3. npm ci; 기존 승인된 설치/Compose 프로필로 재빌드 및 시작. 공개 전 HTTPS·RTMPS·TURN·접근권한 확인.
4. GitHub에 패치 파일을 반영하고 기존 CI를 통과시킨다. Cloudflare Pages 빌드 npm run build:pages, 출력 dist, Node 22 이상. 기존 API 게이트웨이와 Tunnel 및 Access 승인 정책 유지. 실제 배포는 운영자가 수행.
5. / 에서 직원 인증 후 화상회의, /admin/ 에서 관리자 번호+비밀번호 인증 후 운영 콘솔 및 통계. 
6. docs/V2.0_ENTERPRISE_OPERATIONS.md 및 docs/V2.0_TEST_REPORT.md 참조. 실제 단말·망 환경, SFU 300인 및 음향/이중화 인수시험 전 정식 운영 승인 금지.
롤백은 신규 회의·데이터 수집을 종료하고 승인된 백업으로 소스와 DB 및 볼륨을 함께 복구한다. 복구 이후 생성된 자료가 유실될 수 있으므로 먼저 별도 보존한다.
