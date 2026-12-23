# KOMSCO Streaming Engine v1.6.0 — 오디오 안전 및 회의 고도화 패치
기준: v1.2~v1.5.0 누적 패치 적용이 완료된 프로젝트. 이 ZIP은 변경 파일만 포함하며 단독 실행용이 아니다.
1. 방송과 회의 및 Egress를 종료하고 기존 운영 방식으로 서비스를 정지한다. 소스, .env, 인증서, DB, 볼륨, 녹화 파일, 설정을 백업한다. docker compose down -v 금지.
2. ZIP 전체를 INSTALL.cmd가 있는 기존 프로젝트 루트에 덮어쓴다. 기존 .env 및 데이터는 보존한다.
3. Docker Desktop 기동 후 INSTALL.cmd 또는 기존 보안 구성의 START_SECURE.cmd를 이용하거나 기존 Compose 프로필로 docker compose up -d --build 실행. Node 단독 개발 환경은 npm ci 후 재시작.
4. 브라우저를 강력 새로고침(Ctrl+F5), v1.6.0 확인. 화상회의 메뉴 → 장치 테스트 → 회의 입장 → 동일 장소 코드 설정 후 오디오 연결 → 진행자 및 교대 발언 시험.
5. GitHub에는 변경 파일만 커밋한다(.env, 비밀값, 실제 회의자료 금지). 기존 GitHub Actions에서 서버·P2P/SFU 브라우저 시험이 실행되도록 유지했다. 승인된 사내 배포 전 CI 성공, 운영망 및 현장 음향 시험을 확인한다.
6. docs/V1.6_AUDIO_OPERATIONS.md 및 docs/V1.6_TEST_REPORT.md 참조. 실제 SFU·현장 하울링·다수 참가자 시험은 별도 필요.
