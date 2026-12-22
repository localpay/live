# KOMSCO Streaming Engine v0.2.0 변경 파일 패치
대상: 기존 KOMSCO Streaming Engine v0.1.0 원본 프로젝트. 독립 실행용 전체 ZIP이 아니다.

## Windows 적용
1. OBS 송출 및 콘솔 방송을 먼저 중지한 후 기존 프로젝트의 STOP.cmd 실행.
2. 기존 소스 폴더 및 .env, Docker 볼륨의 영상/로그를 기관 승인된 위치에 안전하게 백업.
3. 이 ZIP을 임시 폴더에 풀어 **내용 전체(숨김 파일 포함)** 를 기존 프로젝트 루트(기존 INSTALL.cmd가 있는 곳)에 복사하여 덮어쓴다. .env.example은 변경되지만 실제 .env는 포함되지 않아 그대로 유지된다.
4. 기존 프로젝트의 INSTALL.cmd 실행(기존 .env 유지, Docker 이미지 재빌드). 또는 해당 폴더에서 docker compose up -d --build 실행. START.cmd만 실행하면 기존 이미지가 사용될 수 있다.
5. http://127.0.0.1:8080 에 관리자 로그인 → 헤더 v0.2.0 확인 → 테스트 패턴 시작 → 엔진 관제 → 정상 송출 및 이벤트 확인 → 방송 중지.
6. GitHub Private 저장소를 사용하는 경우 변경 파일을 커밋 후 push. Cloudflare Pages 기존 빌드 방식 유지(정적 미리보기이며 실제 관제는 내부 서버에서만).
7. 복원 필요 시 방송 중지하고 백업한 v0.1 소스를 복원한 뒤 다시 빌드. Docker volume 및 .env는 삭제하지 않는다. docker compose down -v 금지.

## 변경 범위
관리자 관제·진단·Watchdog·복구 정책·로그 순환 및 관련 시험/문서.
MANIFEST.sha256은 패치 적용 후 전체 배포 소스 파일의 해시 목록이다. PATCH_README.md는 신규 파일이다.
