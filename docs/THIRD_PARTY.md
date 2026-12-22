# Third-party components and obligations
This project contains original orchestration and UI code. It does not copy or redistribute Wowza code or UI.
- MediaMTX 1.22.1: MIT, official release/container fetched separately. Source/license: https://github.com/bluenviron/mediamtx/tree/v1.22.1 — retain its copyright and permission notice when distributing copies. The source ZIP does not embed its binary.
- FFmpeg: OS package (Debian base). LGPL/GPL varies by build options; check actual `ffmpeg -version`; bundled libx264 may be GPL. https://ffmpeg.org/legal.html — distribution of built images/binaries requires respective notices/source obligations, H.264/AAC patent considerations evaluated separately. ZIP contains no FFmpeg binaries.
- hls.js 1.7.5: Apache-2.0, installed using npm lockfile; https://github.com/video-dev/hls.js. Retain package notices/license when distributing dependencies.
- Node.js: https://github.com/nodejs/node/blob/main/LICENSE. Base Docker and Debian packages carry their own terms.
- Docker tooling: check organization licensing and security policy (Docker Desktop may require paid licensing for certain organizations).
- Production before release: generate SBOM for approved digest-pinned images; assess CVEs and legal/redistribution conditions; preserve licenses/NOTICE and source obligations. A source-only ZIP does not include upstream binaries.

Official implementation references:
- https://mediamtx.org/docs/kickoff/install
- https://mediamtx.org/docs/features/authentication
- https://mediamtx.org/docs/publish/obs-studio
- https://mediamtx.org/docs/features/control-api
- https://ffmpeg.org/ffmpeg-formats.html#hls-2
- https://developers.cloudflare.com/pages/configuration/git-integration/
- https://developers.cloudflare.com/fundamentals/reference/policies-compliances/delivering-videos-with-cloudflare/

v1.5 additions (source patch contains no upstream binaries):
- LiveKit server v1.9.0, livekit-client 2.15.4, livekit-server-sdk 2.13.3: Apache-2.0; upstream https://github.com/livekit/livekit and https://github.com/livekit/client-sdk-js and https://github.com/livekit/node-sdks . Preserve licenses/NOTICE from actual packaged SDK.
- Optional LiveKit Egress and Redis images: verify actual pinned release licensing, security and distribution conditions with institution before deployment.
- Playwright 1.62.1: Apache-2.0 dev-only; Chromium has its own third-party license notices.
- STT and AI model/service are external to this source package; check actual model and runtime licenses.
