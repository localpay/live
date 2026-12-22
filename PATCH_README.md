# KOMSCO Streaming Engine v1.1.0 — 화상회의 추가 패치
대상: 기존 v1.0.0 RC 프로젝트. 변경/신규 파일만 포함. 단독 설치용 전체 소스 아님.
1. 모든 방송/회의 종료, 실행한 Compose 프로필로 서비스 정지. 기존 소스/.env/인증서/DB/영상/볼륨 백업.
2. ZIP 내용 전체(숨김 파일 포함)를 기존 INSTALL.cmd가 있는 디렉터리에 덮어쓰기. 기존 .env와 데이터 유지. down -v 금지.
3. 개발 localhost: INSTALL.cmd 또는 docker compose up -d --build. 승인된 운영 인증서: START_SECURE.cmd 또는 docker compose -f compose.yaml -f compose.secure.yaml up -d --build. START.cmd만으로는 새 이미지 빌드되지 않을 수 있음.
4. v1.1.0 확인 → 관리자/임직원 로그인 → 화상회의 → 회의 개설 → 다른 임직원 대기실 승인 → 카메라/마이크 버튼.
5. 부서·사업장 간 실제 연결이 실패할 경우 기관 승인 TURN 서비스/네트워크 구성 검토. 실제 Cloudflare 외부 접속 회의는 차단됨.
6. 회의 도입 전 개인정보·보안·망분리 검토와 부서 간 회선 시험 수행. 상세 docs/V1.1_MEETING_OPERATIONS.md.
