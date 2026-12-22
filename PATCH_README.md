# KOMSCO Streaming Engine v1.5.0 — v1.2~v1.5 누적 변경 패치
기준: v1.1.0 Meeting Patch 적용 완료된 프로젝트. 단독 실행용 전체 소스 아님.
1. 방송·회의·Egress 종료 후 기존 Compose 프로필로 서비스 정지. 소스/.env/인증서/DB/볼륨/녹화/설정 백업.
2. ZIP 전체를 기존 INSTALL.cmd가 있는 루트에 덮어쓰기(숨김 파일 포함). 기존 .env·데이터·인증서를 보존. down -v 금지.
3. 기존 P2P/방송 환경: INSTALL.cmd 또는 START_SECURE.cmd 재빌드. .env.example 신규 선택값을 필요한 만큼 승인된 .env에 반영.
4. SFU·TURN·Egress·AI·외부 회의는 기본 OFF. 별도 승인된 서버·TLS·회선 구성 후 docs/V1.5_OPERATIONS.md 순서대로 활성화.
5. 변경/시험 범위와 미시험 항목은 docs/V1.5_TEST_REPORT.md 참조. 320 방송 시청 세션의 HLS 요청 시험은 완료했지만 50~100명 SFU 실회의 및 원격/AI/녹화 서버 운영시험은 미완료.
