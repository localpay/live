# 운영 및 보안 경계
## 포트
| 포트 | 기본 노출 | 용도 |
|---|---|---|
| TCP 8080 | 호스트 127.0.0.1 | 웹 UI, 세션·미디어 게이트웨이, API |
| TCP 1935 | 호스트 127.0.0.1 | OBS PoC RTMP |
| TCP 8554 | Compose 내부망 | FFmpeg RTSP TCP |
| TCP 9997 | Compose 내부망 | MediaMTX Control API |
| TCP 9001 | Compose 내부망 | 외부 인증 콜백(엔진 비밀값 필요) |

기본적으로 평문 HTTP/RTMP PoC만 제공한다. LAN에 노출하는 구성을 그대로 쓰지 말 것. HTTPS 내부 도메인/Nginx 게이트웨이, TLS 인증서 신뢰, 세션 Secure 쿠키, RTMPS 입력/주소 설정, 송출 VLAN·방화벽, SSO/직원별 역할과 콘텐츠 권한, 기관 보안심사 반영 후 사내 운영 승인 필요. 엔진 서비스는 HTTPS 역방향 프록시 뒤에서 loopback 유지, SECURE_COOKIE=true 적용. 신뢰 가능한 프록시에서 Host 헤더 제한, CSRF/요청 제한, HLS/MP4 무단 캐시 방지. PoC는 관리자 공유 비밀번호 및 선택적 시험용 공용 시청자, 사번별 직원 계정을 제공한다. ALLOW_LEGACY_VIEWER=false로 공용 시청자 차단. 실제 기관 SSO/AD·MFA와 세분화된 조직별 인가는 미연동. FFmpeg stderr를 폐기하여 인증 URL 로그를 줄였으나 내부 호스트 관리자에게 프로세스 인자가 보일 수 있다.

## API (동일 출처)
| Method/Path | 권한 | 기능 |
|---|---|---|
| GET /healthz | 공개(local only) | 자체 API 기동 |
| POST /api/login | 공개(local only) | 로그인, HttpOnly·SameSite Strict 세션 쿠키 |
| GET /api/session | 공개 | 현재 역할 |
| POST /api/logout | 인증 | 세션 폐기 |
| GET /api/status | 세션 | MediaMTX, 입력, 작업자, HLS 및 저장공간 상태 |
| GET /api/recordings | 세션 | 검증된 녹화 목록 |
| POST /api/admin/arm | 관리자 | OBS 송출 키 발급, 60분 |
| POST /api/admin/demo | 관리자 | 합성 FFmpeg 패턴 |
| GET /api/admin/diagnostics | 관리자 | 진단 스냅샷 및 이벤트 |
| GET /api/admin/diagnostics/download | 관리자 | 진단 JSON 다운로드 |
| POST /api/admin/restart | 관리자 | FFmpeg 작업 재시작, 키 유지 |
| POST /api/admin/stop | 관리자 | 송출키 폐기, worker 종료 |
| GET /media/{channel}/{id}/master.m3u8 및 variant playlist/segment | 세션 | 현재 실행 HLS |
| GET /recordings/{channel}/{id}.mp4 | 세션 | MP4 및 Range 재생 |
POST는 X-Komsco-Request: 1 필요. 인증 서비스 POST /internal/auth는 별도 내부 포트 9001과 engine secret URL 검증, 권한별 publish/read/api 구분. 포털 세션은 8시간 이내, 서버 재시작 시 폐기. 시청자는 송출 키 발급 불가. 직원과 시청자는 전체 공개 채널 및 관리자 공개 승인된 영상만 접근 가능. 관리자 전용 채널은 HLS와 VOD 모두 접근 차단.

## 작업 상태
idle → obs(arm/auth/ready) → worker start → ready HLS → stop/finalize → idle.
idle → demo(합성 소스) → ready HLS → stop/finalize → idle.
비정상 FFmpeg 종료 및 HLS 갱신 정체 때 15분 이동 시간창 기준 최대 4회 자동 재시도, 한도 도달 시 관리자 수동 재시작. 정상 상태 복귀는 재시도 예산을 즉시 초기화하지 않는다. 입력 단절 시 입력 복귀 대기, 키 만료 시 중지. 제어 서버 재기동 시 메모리 복구 상태와 송출키가 폐기된다. 디스크 최저 여유 미달 시 키 폐기 및 작업 중단. 종료는 SIGINT, 8초 후 미종료 시 강제 종료. HLS 임시 저장소는 작업 종료 15초 후 정리; 재기동 시 오래된 실행 경로 정리. 녹화 MP4는 fMP4로 저장 후 ffprobe(영상 코덱/기간 양수) 유효성 확인 시 이름 변경. 재시작 시 partial 파일 재검수; 유효하지 않은 partial은 관리자 수동 검토를 위해 비공개로 보존. 영상 복제 및 보존기간 자동 관리는 구현 전이며 수동 백업과 점검 필요.
백업: 방송 종료 후 서비스를 중지하고 이름 있는 Docker volume(engine-data)의 recordings, audit.jsonl, engine-events.jsonl 및 engine-events.jsonl.1 및 별도 .env와 설정을 승인된 백업 위치로 암호화 저장. scripts/backup.sh는 Linux/sh 백업 도우미(초기 로그인 이후 audit.log 파일이 있어야 함). 복원은 서비스를 멈춘 상태에서 일치 버전의 볼륨에 백업 경로를 검토 후 풀고 권한 복구; 서비스 기동 후 MP4 재생 확인. 실제 복원 훈련은 사용자 인프라에서 수행. down -v 금지.

## 운영 시험
- 30명 60분: 개별 브라우저 또는 HLS 클라이언트로 새 playlist/segment를 지속 요청, 시작 성공률·재버퍼·회선·CPU·디스크 기록.
- 300명 목표는 미검증. 서버·WAN 산정 후 통합부하 시험 및 보안승인 필요.
- 중요 방송은 OBS 로컬 녹화 병행, 원본 백업, 후속 이중화.

## v0.5 포털 API
기존 상태 및 관리자 방송 명령에 ?channel=<채널ID> (미지정 live). POST arm/demo의 profile은 abr 또는 single.
| 경로 | 권한 / 기능 |
|---|---|
| GET /api/channels | 사용자별 허용 채널 및 상태 |
| GET /api/schedule | 사용자별 허용 방송 편성 |
| GET /api/vod | 승인 영상 / 관리자 전체 검증 영상 |
| POST /api/admin/channels | 채널 등록 |
| POST /api/admin/channel-settings | 채널 제목, 공개 범위 변경 |
| GET/POST /api/admin/users | 직원 목록/등록/비밀번호 재설정/중지 |
| POST /api/admin/schedule | 편성 등록/삭제 |
| POST /api/admin/vod | 검증된 MP4 공개 승인/취소 |
사번 계정 비밀번호는 scrypt 임의 salt 해시로 DB 저장되고 관리자에게 반환하지 않음. 관리자 등록 시 사번 및 성명 정확성은 내부 확인 필요. 영상별 공개 승인과 채널 범위 정책을 결합한다. 편성표는 수동 운영용이며 방송 자동 시작 기능은 없다.
SQLite 및 채널 영상·이력은 /data 전체 백업 대상. 기존 live 폴더의 녹화파일은 그대로 유지되며 업그레이드 후 미공개 상태. 이전 버전으로 롤백할 때 v0.2의 VOD 공개 정책에 유의.
