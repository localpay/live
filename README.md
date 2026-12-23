# K-LIVE Enterprise / KOMSCO Streaming Engine v2.0.0
한국조폐공사 사내 방송 엔진의 **다중 채널 사내 방송 운영 준비 버전**. Wowza 제품을 설치하지 않으며 MediaMTX 1.22.1 및 FFmpeg를 독립 프로세스로 사용한다. 제어 API·송출 승인·실시간 HLS·녹화·재생 웹 콘솔은 자체 코드다.

> 실험실/개발 PC에서 먼저 실행할 것. 기본 HTTP와 RTMP는 localhost 전용이다. 실제 직원 영상 저장·전송 및 사내 전체 공개 전에 TLS, SSO, 개인정보·보안 검토를 수행해야 한다. 이 릴리스는 320개 방송 시청 세션으로 60초 HLS 합성 영상 요청 시험을 수행했으나 장시간/고화질 실제 시청 및 대규모 회의 성능을 보장하지 않는다.

## v2.1 K-LIVE Cloud Meeting
- 첨부 Koring SFU 회의 모듈을 Cloudflare Worker/Durable Objects 기반으로 이식. Pages 홈은 새 회의 UI, /admin/는 기존 자체 방송 엔진 유지.
- 회의용 자체 서버/별도 TURN/Tunnel 불필요. [간편 설정](docs/V2.1_CLOUD_MEETING_SETUP.md). 최대 6명, 주최자 생성 코드와 승인 방식. 기존 회사 계정/중앙 운영 회의 데이터와 별개. 실제 미디어·기관 보안 승인 전 검증 필요.

## v2.0.1 배포 자동화 패치
- 승인된 GitHub Actions 운영 배포에서 Environment Secrets를 자체 운영 서버의 private .env로 동기화한다. Pages 화면 빌드에는 비밀값을 전달하지 않는다.
- [GitHub 설정 및 설치 안내](docs/V2.0.1_GITHUB_SECRETS_DEPLOYMENT.md). 앱 표시 버전은 v2.0.0 유지.

## v2.0 K-LIVE Enterprise
- 회의 예약 변경 및 ICS 초대, 독립 P2P 소회의실과 배정 접근통제, 실시간 투표, 최신 발언 자막, 녹화 미리보기, 선택형 AI 회의록 자동 생성(검토용).
- 관리자 사업장·부서별 참여 통계와 CSV, 보존 정책 연계, 서버 재기동 시 미완료 상태 정리, 300인 모의 제어 시험.
- 정식 운영 기능 구현판이며 현장 인수시험·보안 승인 전에는 시험 운영용이다. 실제 300인 회의의 SFU 미디어 부하 및 HA 무중단 전환은 미검증.
- [운영 안내](docs/V2.0_ENTERPRISE_OPERATIONS.md), [시험 보고](docs/V2.0_TEST_REPORT.md).

## v1.9 K-LIVE Smart Meeting
- 기기 내 MediaPipe 인물 분리 AI 가상 배경/흐림, 녹색 배경 모드 및 전체 영상 밝기, 전후면 카메라 요청, 발언자 강조, 회의 반응, 네트워크 적응 화질, 음향 진단.
- P2P 응답 측 transceiver 중복 생성 방지 및 마이크·스피커 안전 경로 유지. [사용 및 기술 안내](docs/V1.9_SMART_MEETING.md), [시험 결과](docs/V1.9_TEST_REPORT.md).
- 잠금된 npm 의존성으로 자체 서버/Pages에서 AI 모델 제공, 외부 AI 서비스로 카메라 영상 전송 없음. 지원 기기·현장 음향·개인정보 보안 검토 필수.

## v1.8 K-LIVE Meeting Studio
- 밝은 조작 영역과 네이비 영상 영역, SVG 툴바, 참가자·채팅 독립 탭, 장치 설정 및 협업 도구 탭.
- PC·태블릿·스마트폰 반응형 배치, 갤러리/발표자 강조/고정, 전체 화면, 영상 채우기, 내 영상 반전, 입장 경과시간 및 회의번호 복사.
- 기존 v1.7 관리자 분리/Pages 게이트웨이, v1.6 오디오 안전 정책을 유지. [디자인·사용 안내](docs/V1.8_STUDIO_DESIGN.md), [시험 결과](docs/V1.8_TEST_REPORT.md).

## v1.7 K-LIVE 화상회의 전용 서비스
- / 화상회의 홈, /admin/ 관리자 번호+비밀번호 로그인 미디어 콘솔. Bootstrap 5.3.8 responsive grid.
- 직원 사번 인증, 11자리 번호/초대 링크, 참여 준비 화면, 장치 미리보기 및 모바일 참가자·채팅 전환.
- Cloudflare Pages 실연결 빌드와 전용 API 게이트웨이 추가. 서버/Tunnel/승인 계정·채널과 보안 설정 required. [배포 안내](docs/V1.7_KLIVE_DEPLOYMENT.md), [시험 결과](docs/V1.7_TEST_REPORT.md).

## v1.6 화상회의 음성 안전
- 장치 사전 시험, 브라우저 에코 제거 확인, 단일 원격 음성 재생 경로, 동일 장소 회의실 코드 기반 오디오 연결 독점, 교대 발언, 음성 이상 자동 차단과 수동 복구.
- 진행자 음소거/발언 허용, 발표자 강조 및 고정, 참가자 검색, 연결 품질 표시, 키보드 단축키.
- [오디오 운영 가이드](docs/V1.6_AUDIO_OPERATIONS.md), [시험 결과](docs/V1.6_TEST_REPORT.md). 실제 스피커·마이크 환경에서 하울링 제거 보장은 불가하며 현장 음향 검증 필요.
 
## v1.2~v1.5 통합 미디어
- 선택형 자체 호스팅 SFU (LiveKit), 예약, 전자칠판, 파일 공유, 발언 기록, AI 회의록, Egress 녹화·방송 브리지 및 승인된 외부 회의.
- 기본 P2P 및 기존 방송 유지. SFU/TURN/Egress/AI/Cloudflare 외부 회의는 별도 승인과 설정 필요. SFU 실제 매체, AI 모델, Egress 미디어 실운영은 미시험.
- 운영 안내 [v1.5 운영 가이드](docs/V1.5_OPERATIONS.md), [시험 결과](docs/V1.5_TEST_REPORT.md). 이전 버전 설명은 당시 기준.
 
## v1.1 화상회의
- 기존 사내 방송과 별도로 화상회의 개설·참가, 대기실 승인, 카메라·마이크, 화면 공유, 채팅, 손들기, 호스트 제어 및 초대 링크. 기존 직원·부서·사업장 권한을 적용.
- 6인 제한 WebRTC P2P mesh (3인 실제 브라우저 양방향 RTP 확인). 공용 시청자, 외부 Cloudflare 및 대기 서버 차단. 기밀/대규모 회의에는 중앙 SFU 및 별도 보안·부하 시험 필요.
- [운영 가이드](docs/V1.1_MEETING_OPERATIONS.md), [시험 결과](docs/V1.1_TEST_REPORT.md).

## 빠른 설치 (Windows 10/11)
1. 승인된 PC에 Docker Desktop(Compose v2 포함)을 설치하고 실행한다. 처음 이미지 빌드에는 인터넷 또는 승인된 내부 레지스트리·패키지 미러가 필요하다.
2. ZIP을 풀고 **INSTALL.cmd** 실행. .env가 없으면 안전한 난수로 관리자·시청자·엔진 비밀값을 생성한다. 재설치할 때 기존 .env는 덮어쓰지 않는다.
3. 브라우저에서 **http://127.0.0.1:8080/admin/** 접속. .env를 내부에서 열어 ADMIN_LOGIN_NUMBER와 ADMIN_PASSWORD로 관리자 로그인한다. 화상회의는 / 에서 직원 계정으로 접속. 비밀번호를 채팅, GitHub, 로그에 올리지 말 것. .env의 파일 접근권한을 사용자 자신으로 제한한다.
4. **테스트 패턴 시작** → HLS 재생까지 2~10초가량 대기(PC 성능에 따라 다름) → 방송 중지 → 녹화 보관함에서 MP4 재생/다운로드.
5. 다음부터 START.cmd, STOP.cmd 사용. 기관 PowerShell 정책이 초기화 스크립트를 막으면 정책을 우회하지 말고 승인된 관리자 절차 또는 Node.js의 scripts/init.mjs를 이용한다. 포트 확인은 DIAGNOSTICS.cmd. Docker 볼륨의 녹화본은 stop/up으로 삭제되지 않는다. **docker compose down -v는 데이터 삭제**이므로 사용하지 않는다.

Linux/macOS: Node.js 22.13+ 및 Docker Compose 설치 후 `sh scripts/install.sh`. 또는 `node scripts/init.mjs && docker compose up -d --build`.
`docker compose ps`, `docker compose logs --tail 50 engine mediamtx`, `docker compose stop`. 로그를 외부로 공유하기 전 주소·정보를 점검한다.

## OBS 실제 송출
- 관리자 화면에서 **OBS 송출 준비**를 클릭하면 방송별 60분 유효 송출 URL이 1회 표시된다.
- OBS 설정 → 방송 → 서비스 사용자 지정 → 서버에 표시된 전체 URL을 붙이고 스트림 키는 비워 둔다. (로컬 기본 1935, 변경 시 .env의 RTMP_PORT 일치)
- H.264 영상 + AAC 오디오, 키프레임 2초(권장), 1080p 30fps 또는 720p 30fps. 기타 코덱은 지원하지 않는다. 원본 모드는 stream copy, ABR 모드는 HLS 영상을 3단계로 재인코딩하며 MP4는 원본을 기록한다. ABR 입력에는 AAC 오디오 필수.
- 방송 시작 시 MediaMTX 외부 인증 → 엔진 FFmpeg 자동 시작 → 콘솔 HLS 표시. OBS 송출을 종료하거나 콘솔 중지. 콘솔 중지는 송출키를 폐기하고 연결 종료를 요청하며 작업을 정상 종료하도록 시도한다.
- 입력/작업자 오류 시 자동 복구 및 새 녹화 파일 생성. 관리자 엔진 관제에서 원인 이력과 복구 한도를 확인한다. 장시간 테스트 패턴을 켜두지 말 것.
- 테스트 패턴은 640×360 H.264/AAC 합성 영상으로 실제 FFmpeg에서 생성하며 RTMP 입력은 통과하지 않는다. 실제 RTMP 검증은 OBS 또는 CLI 통합시험으로 수행.

## 기술 구조
- MediaMTX: RTMP 입력, 내부 RTSP 읽기, Control API, 외부 HTTP 인증. PoC에서는 하위 HLS / SRT / WebRTC / 별도 playback을 비활성화.
- 자체 Node.js API: 세션·역할, 시간제한 송출 키, MediaMTX 인증 콜백 별도 내부 포트, 상태 polling, 프로세스 감독 및 인증 게이트웨이.
- FFmpeg: RTSP 원본 복사 또는 ABR 재인코딩 → HLS(2초 목표, 실제 GOP 의존) 및 fragment MP4 기록. 세그먼트는 고유 실행 ID 사용. 종료 후 ffprobe 확인을 통과한 MP4만 목록에 게시.
- 시청자: 동일 출처 HLS 세그먼트/MP4 Range 요청마다 세션 체크. 관리자·공용 시청자(시험용) 비밀번호 및 직원 사번별 계정. 채널 공개 범위와 녹화본 공개 여부를 매 요청에서 검사한다. 기관 SSO는 미연동.
- 사용자 화면: 자체 HTML/CSS/JS + 로컬 설치 hls.js. Chrome/Edge 브라우저는 JS player, Safari는 native HLS.
- 파일 기반 녹화/감사 로그, SQLite 직원·채널·편성·VOD DB. 비정상 종료된 fragment MP4는 엔진 재기동 시 검수 후 관리자 목록에 등록(검수 실패 파일은 직접 노출하지 않음).

## GitHub 및 Cloudflare Pages
1. GitHub에 **Private** 저장소를 신규 생성(기관 승인 필요). 프로젝트 폴더에서 `git init`, `git add .`, `git commit -m "K-LIVE v1.7.0"`, `git branch -M main`, `git remote add origin <본인 저장소 URL>`, `git push -u origin main`.
2. Cloudflare Pages에서 해당 GitHub 저장소 연결. Framework preset None, build command `npm run build:pages` (승인 연결 환경만; 단순 미리보기는 `npm run build:preview`), output directory `dist`, root directory 프로젝트 최상단. 빌드 시 Node 22 이상 사용. 실제 GitHub/Cloudflare 계정에 아직 배포하지 않음.
3. Preview 빌드는 운영 API에 연결하지 않는다. Pages 실제 연결 빌드는 승인된 API 게이트웨이 설정이 필요하며 직원 DB와 키를 빌드에 포함하지 않는다.
4. `.env`, 데이터 폴더, 영상 파일 제외는 .gitignore 참조. 승인된 Tunnel 및 Service Auth를 적용한다. 실제 회의의 RTP 미디어는 별도 WebRTC 서버를 사용한다.

## 개발/시험
```sh
npm ci
npm test
npm run build:preview
```
Node 22.13+, FFmpeg/ffprobe 필요. 미디어 통합시험에는 설치된 MediaMTX 1.22.1 실행 파일 경로를 지정:
```sh
MEDIAMTX_BIN=/path/to/mediamtx npm test
```
테스트는 임시 포트/디렉터리/난수 자격증명을 사용하며 실제 검사 영상만 생성한다. Windows 로컬 직접 실행보다는 Docker 권장. 공식 v1.22.1 바이너리는 https://github.com/bluenviron/mediamtx/releases/tag/v1.22.1 에서 받아 서명/체크섬 검증 후 사용.
Docker 설치를 쓰지 않는 Linux 개발용: `node scripts/init.mjs --local`, `npm ci`, `node --env-file=.env.local apps/api/server.mjs`. 다른 터미널에서 `.env.local`의 엔진 비밀값을 읽어 MediaMTX 환경변수 MTX_AUTHHTTPADDRESS=`http://127.0.0.1:9001/internal/auth?key=<ENGINE_SECRET>` 설정 후 공식 바이너리로 infra/mediamtx.yml 실행. 별도 실행 시 MTX_APIADDRESS=127.0.0.1:9997, MTX_RTSPADDRESS=127.0.0.1:8554, MTX_RTMPADDRESS=127.0.0.1:1935를 반드시 설정하여 외부를 차단한다.
- 테스트의 상세 결과는 docs/TEST_REPORT.md.
- 구성 및 보안 경계는 docs/OPERATIONS.md.
- 외부 프로젝트는 docs/THIRD_PARTY.md의 고지 참조.

## v0.2 엔진 관제 및 복구
- 관리자만 **엔진 관제** 메뉴에 접근. HLS 갱신 지연, FFmpeg 진행 정보, 현재 녹화량, 디스크 용량, 제어 프로세스 RSS/누적 CPU 시간, 최근 점검 시각 표시. 전체 시스템 CPU·RAM 또는 실제 시청자 수로 해석하지 않는다.
- 2초 목표 주기 점검(라우터 응답 등으로 지연 가능), 최초 HLS 생성 25초 유예, 이후 playlist 갱신이 15초 이상 지연되면 정지 후 재시작. OBS 입력 유실 시 입력 재연결 대기.
- 비정상 종료 및 HLS 정체는 15분 내 최대 4회 자동 재시도. 기본 백오프 3·6·12·24초 + 점검/종료/녹화 검수 시간. 정상 재생으로 바뀌어도 재시도 횟수를 즉시 지우지 않고 이동 시간창으로 관리. 한도 도달 시 관리자 조치 전까지 정지.
- 수동 재시작은 OBS 키 및 현재 모드를 유지하고 FFmpeg만 재시작. 녹화는 재시작 단위로 분리될 수 있으며 무중단 재생은 보장하지 않는다.
- 진단 JSON과 최근 최대 120개 타임라인. 고정 이벤트 코드만 기록하며 비밀번호·키·URL·원시 FFmpeg stderr는 포함하지 않는다. 이력 파일은 약 256 KiB 기준 2세대로 순환 보존. 서버 재기동 시 조회 가능하지만 복구 제한 상태 자체는 메모리에만 유지된다.
- .env 옵션은 .env.example 참조. 방송 키 만료·수동 중지·디스크 부족으로 정지한 경우 자동 복구되지 않는다. 저장공간 조회 실패 시 새 작업 시작을 보류한다.
- [v0.2 변경사항](docs/V0.2_CHANGELOG.md), [시험 결과](docs/V0.2_TEST_REPORT.md). 기존 v0.1 시험 결과와 화면은 이전 버전 자료이다.

## v0.3~v0.5 기능
- **v0.3 ABR:** 기본 UI 출력 방식은 ABR. 실제 OBS 입력에서 1080p(4.5Mbps), 720p(2.5Mbps), 480p(1Mbps), H.264/AAC 25fps 및 약 2초 정렬 세그먼트 생성. 저해상도 입력은 업스케일되므로 실제 디테일 증가 없음. 시험 패턴은 360p/240p/144p로 처리 부담 감소. hls.js 자동 및 수동 화질 선택, native HLS 자동 선택. 원본 모드 유지.
- **v0.4 채널:** 포털 → 채널 등록. 최대 8개 등록, ID별 별도 작업자, 키, Watchdog, 저장 폴더. 2개 동시 시험 통과; 8개 동시 1080p는 보장하지 않음. 관리자/전체 임직원 공개 범위 설정. 단일 media router/호스트 공유로 이중화 아님.
- **v0.5 포털:** 채널 목록, 방송 편성표(수동 등록·삭제; 자동 송출 아님), 직원 사번 계정(scrypt 해시, 최소 12자, 사용중지/재설정 시 세션 폐기), VOD 검수 공개/취소. 기존 v0.2 영상은 관리자 보관함에 보존되며 모든 시청자 공개 전 검수 승인 필요. 공개된 영상은 기존 공용 시청자 및 직원이 접근 가능. 공용 계정 비활성화는 .env ALLOW_LEGACY_VIEWER=false. SQLite DB는 /data/portal.sqlite 및 WAL/SHM, 기존 live 영상/로그는 동일 위치, 새 채널은 /data/channels/<id>에 기록.
- 직원 계정 자체 구축 단계이며 기관 SSO/AD·MFA·조직부서 단위 RBAC 미연동. 실제 운영 전 기관 승인 및 연동 필요. 채널/계정 삭제는 제공하지 않으며 계정 중지·채널 관리자 제한 사용.
- 백업: 방송 및 엔진 정지 후 전체 데이터 볼륨과 .env를 승인된 위치에 암호화 보관. scripts/backup.sh는 데이터 볼륨만 tar로 저장(암호화는 별도). 복원시 DB와 영상 함께 복원.
- 시험 및 변경 상세: docs/V0.5_CHANGELOG.md, docs/V0.5_TEST_REPORT.md. 이전 버전 자료는 과거 시험 기록.

## 운영 승인 전 남은 과제
 실 SSO, TLS/RTMPS, 권한 세분화, 운영 이중화, 300명 60분 부하·사업장 회선·보안/개인정보 검증, 보존 정책. PoC 테스트 성공과 실서비스 품질 보장을 구분한다.

## v1.0.0 RC 운영 강화
- 부서·사업장 AND/OR 범위 ACL, 승인 이메일과 채널 외부 접근 설정.
- HTTPS/RTMPS secure profile(승인 인증서 필요), Cloudflare Access 토큰 검증 외부 전용 listener(실계정 미연동).
- 보존기간·저장 목표 관리, 기본 자동 삭제 비활성, 공개 및 최근 영상 보호.
- 오프라인 체크섬 복제본 및 수동 승격용 대기 서버 쓰기 차단(자동/무중단 HA 아님).
- GitHub Actions 이미지 검증/빌드/GHCR digest 및 승인 배포 workflow, 실제 계정 및 runner 구성 필요.
- 밝은 UI와 독자 SVG 아이콘. 320개 독립 세션 HLS 부하 시험 스크립트.
상세 설정: [v1.0 운영 가이드](docs/V1.0_OPERATIONS.md), [시험 결과](docs/V1.0_TEST_REPORT.md).
