# K-LIVE Enterprise v2.0.1 GitHub Secrets 배포 자동화 패치
기준: v2.0.0 Enterprise 패치 적용 완료. 변경 파일만 포함, 실행 중인 앱 표시 버전은 2.0.0 유지.
1. 소스, .env, DB, 인증서, 녹화 및 Docker 볼륨 백업. 기존 프로젝트 경로/Compose 프로젝트명 유지.
2. 패치를 기존 프로젝트와 승인된 운영 서버 프로젝트에 동일 경로로 덮어쓰기. .env 및 비밀 파일 업로드 금지.
3. GitHub main에 변경 파일을 반영. GitHub Environment komsco-production Secrets/Variables 및 전용 runner 준비.
4. GitHub Actions → Approved release → Run workflow → deploy=true, sync_env=true. 승인 및 시험 환경 확인 후 운영 배포.
5. docs/V2.0.1_GITHUB_SECRETS_DEPLOYMENT.md 참조. 실제 원격 배포는 미실행. 원본 v2.0 운영 기능은 변동 없음.
