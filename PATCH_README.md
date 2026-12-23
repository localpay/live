# K-LIVE Cloud Meeting v2.1.0 간편 회의 패치
기준: v2.0.1 적용 완료. GitHub 저장소와 필요 시 기존 운영 서버의 패치 파일을 백업 후 덮어쓴다.
- 회의: Cloudflare Realtime SFU 앱 → Worker k-live-meeting → Worker Secrets 3개 → Pages KLIVE_MEETING 바인딩 → Pages 재배포.
- 기존 방송 콘솔 /admin/와 로컬 미디어 엔진은 그대로. 새로운 회의는 별도의 방장 코드 기반 인증 사용, 최대 6명. 기존 회의 데이터와 호환되지 않음.
- docs/V2.1_CLOUD_MEETING_SETUP.md 참고. 실제 배포/미디어 시험은 미실행.
