# KOMSCO Streaming Engine v1.0.0 RC 누적 운영 강화 패치
대상: v0.5.0 프로젝트. 변경 파일만 제공. 신규 설치 ZIP 아님.
1. 방송 종료, 기존 실행 프로필에 해당하는 compose stop 또는 STOP.cmd. .env, DB와 녹화 볼륨 및 원본 소스의 승인 백업 필수. down -v 금지.
2. 압축 해제 후 INSTALL.cmd가 있는 기존 프로젝트 루트에 전체 덮어쓰기(숨김 폴더 포함). 실제 .env, certs, 영상, DB 포함하지 않음.
3. 개발 확인: INSTALL.cmd 또는 docker compose up -d --build. 기존 .env 유지. localhost PoC에서만 사용.
4. 운영 승인 인증서 설치 후 START_SECURE.cmd 또는 docker compose -f compose.yaml -f compose.secure.yaml up -d --build. 운영 프로필에서 기본 START.cmd 사용 금지. 기본 HTTPS 8443, RTMPS 1936. 승인된 인증서 이름으로 접속.
5. 관리자 → 직원 계정 관리에서 부서/사업장 등록 → 방송 포털 채널 설정에서 공개 범위 지정. 기존 all 유지. 저장소 관리에서 보존 정책 검토 및 백업 후 명시 활성화.
6. 실제 Cloudflare, GitHub Actions/GHCR 및 HA 배포는 docs/V1.0_OPERATIONS.md의 선행 승인·인프라 설정에 따라 별도 진행.
7. rollback 시 DB와 영상 및 소스 전체 백업 복원. DB 열 추가 마이그레이션이 있어 기존 v0.5 코드만 덮어쓰는 rollback 금지.
