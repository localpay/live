package kr.klive.meeting;

import android.content.Context;
import android.graphics.Point;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.projection.MediaProjection;
import android.os.Handler;
import android.os.Looper;
import android.view.Display;
import android.view.Surface;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.webrtc.DataChannel;
import org.webrtc.DefaultVideoDecoderFactory;
import org.webrtc.DefaultVideoEncoderFactory;
import org.webrtc.EglBase;
import org.webrtc.IceCandidate;
import org.webrtc.MediaConstraints;
import org.webrtc.MediaStream;
import org.webrtc.PeerConnection;
import org.webrtc.PeerConnectionFactory;
import org.webrtc.RtpParameters;
import org.webrtc.RtpTransceiver;
import org.webrtc.SdpObserver;
import org.webrtc.SessionDescription;
import org.webrtc.SurfaceTextureHelper;
import org.webrtc.VideoFrame;
import org.webrtc.VideoSource;
import org.webrtc.VideoTrack;

/** Captures the whole display and sends it as one WebRTC video track. All calls are on the main thread. */
final class ScreenPublisher implements DisplayManager.DisplayListener {
    interface Listener {
        void onOffer(int seq, String mid, String sdp);
        void onConnected(int seq);
        void onFailed(int seq);
    }

    private static final int LONG_EDGE = 1280;
    private static boolean initialized;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final DisplayManager displays;
    private final int density;
    private final Listener listener;
    private final EglBase egl;
    private final PeerConnectionFactory factory;
    private final SurfaceTextureHelper texture;
    private final VideoSource source;
    private final VideoTrack track;
    private final Surface surface;
    private final VirtualDisplay virtual;
    private Link link;
    private int width;
    private int height;
    private boolean closed;

    ScreenPublisher(Context context, MediaProjection projection, Listener listener) {
        this.listener = listener;
        displays = context.getSystemService(DisplayManager.class);
        density = context.getResources().getDisplayMetrics().densityDpi;
        if (!initialized) {
            PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context.getApplicationContext()).createInitializationOptions());
            initialized = true;
        }
        egl = EglBase.create();
        factory = PeerConnectionFactory.builder()
                .setVideoEncoderFactory(new DefaultVideoEncoderFactory(egl.getEglBaseContext(), true, true))
                .setVideoDecoderFactory(new DefaultVideoDecoderFactory(egl.getEglBaseContext()))
                .createPeerConnectionFactory();
        texture = SurfaceTextureHelper.create("klive-screen", egl.getEglBaseContext());
        source = factory.createVideoSource(true);
        track = factory.createVideoTrack("screen", source);
        measure();
        texture.setTextureSize(width, height);
        surface = new Surface(texture.getSurfaceTexture());
        source.getCapturerObserver().onCapturerStarted(true);
        // Fresh timestamps keep repeated still frames from being discarded as duplicates.
        texture.startListening(frame -> source.getCapturerObserver().onFrameCaptured(new VideoFrame(frame.getBuffer(), frame.getRotation(), System.nanoTime())));
        virtual = projection.createVirtualDisplay("K-LIVE", width, height, density, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, surface, null, null);
        displays.registerDisplayListener(this, main);
        main.postDelayed(repeatFrame, 1000);
    }

    static Point displaySize(DisplayManager displays) {
        Point size = new Point();
        Display display = displays.getDisplay(Display.DEFAULT_DISPLAY);
        if (display != null) display.getRealSize(size);
        if (size.x < 1 || size.y < 1) size.set(1080, 2340);
        return size;
    }

    private void measure() {
        Point p = displaySize(displays);
        float scale = Math.min(1f, LONG_EDGE / (float) Math.max(p.x, p.y));
        width = Math.max(16, Math.round(p.x * scale / 16) * 16);
        height = Math.max(16, Math.round(p.y * scale / 16) * 16);
    }

    /** A still screen produces no frames; repeat the last one so late viewers get a picture. */
    private final Runnable repeatFrame = new Runnable() {
        @Override public void run() {
            if (closed) return;
            texture.forceFrame();
            main.postDelayed(this, 1000);
        }
    };

    @Override public void onDisplayAdded(int id) {}
    @Override public void onDisplayRemoved(int id) {}

    @Override public void onDisplayChanged(int id) {
        if (closed || id != Display.DEFAULT_DISPLAY) return;
        int w = width;
        int h = height;
        measure();
        if (w == width && h == height) return;
        texture.setTextureSize(width, height);
        virtual.resize(width, height, density);
    }

    void offer(int seq, String iceServersJson) {
        if (closed) return;
        if (link != null) link.close();
        link = new Link(seq);
        link.open(iceServersJson);
    }

    void answer(int seq, String sdp) {
        if (link != null && link.seq == seq) link.answer(sdp);
    }

    void close() {
        if (closed) return;
        closed = true;
        main.removeCallbacks(repeatFrame);
        displays.unregisterDisplayListener(this);
        if (link != null) link.close();
        link = null;
        virtual.release();
        texture.stopListening();
        source.getCapturerObserver().onCapturerStopped();
        surface.release();
        track.dispose();
        source.dispose();
        texture.dispose();
        factory.dispose();
        egl.release();
    }

    private static List<PeerConnection.IceServer> parseServers(String json) {
        List<PeerConnection.IceServer> out = new ArrayList<>();
        try {
            JSONArray list = new JSONArray(json);
            for (int i = 0; i < list.length(); i++) {
                JSONObject o = list.getJSONObject(i);
                List<String> urls = new ArrayList<>();
                Object raw = o.get("urls");
                if (raw instanceof JSONArray) {
                    for (int j = 0; j < ((JSONArray) raw).length(); j++) urls.add(((JSONArray) raw).getString(j));
                } else {
                    urls.add(String.valueOf(raw));
                }
                PeerConnection.IceServer.Builder b = PeerConnection.IceServer.builder(urls);
                if (o.has("username")) b.setUsername(o.getString("username")).setPassword(o.optString("credential"));
                out.add(b.createIceServer());
            }
        } catch (JSONException | IllegalArgumentException e) {
            out.clear();
            out.add(PeerConnection.IceServer.builder("stun:stun.cloudflare.com:3478").createIceServer());
        }
        return out;
    }

    /** One peer connection attempt. Late callbacks of a replaced link are ignored. */
    private final class Link implements PeerConnection.Observer {
        final int seq;
        private PeerConnection pc;
        private RtpTransceiver transceiver;
        private boolean offered;
        private boolean done;
        private boolean connected;
        private final Runnable deliver = this::deliverOffer;
        private final Runnable expire = () -> { if (!connected) fail(); };

        Link(int seq) { this.seq = seq; }

        void open(String servers) {
            PeerConnection.RTCConfiguration config = new PeerConnection.RTCConfiguration(parseServers(servers));
            config.sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN;
            config.bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE;
            pc = factory.createPeerConnection(config, this);
            if (pc == null) { fail(); return; }
            transceiver = pc.addTransceiver(track, new RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_ONLY, Collections.singletonList("screen")));
            RtpParameters parameters = transceiver.getSender().getParameters();
            parameters.degradationPreference = RtpParameters.DegradationPreference.MAINTAIN_RESOLUTION;
            for (RtpParameters.Encoding e : parameters.encodings) {
                e.maxBitrateBps = 2000000;
                e.maxFramerate = 20;
            }
            transceiver.getSender().setParameters(parameters);
            main.postDelayed(expire, 30000);
            pc.createOffer(new Sdp() {
                @Override public void onCreateSuccess(SessionDescription d) {
                    main.post(() -> { if (!done) pc.setLocalDescription(new Sdp() {
                        // Candidate gathering is bounded: some mobile networks never finish it.
                        @Override public void onSetSuccess() { main.postDelayed(deliver, 2500); }
                    }, d); });
                }
            }, new MediaConstraints());
        }

        private void deliverOffer() {
            if (done || offered) return;
            SessionDescription local = pc.getLocalDescription();
            String mid = transceiver.getMid();
            if (local == null || mid == null) { fail(); return; }
            offered = true;
            main.removeCallbacks(deliver);
            listener.onOffer(seq, mid, local.description);
        }

        void answer(String sdp) {
            if (!done) pc.setRemoteDescription(new Sdp(), new SessionDescription(SessionDescription.Type.ANSWER, sdp));
        }

        void fail() {
            if (done) return;
            close();
            listener.onFailed(seq);
        }

        void close() {
            if (done) return;
            done = true;
            main.removeCallbacks(deliver);
            main.removeCallbacks(expire);
            if (pc != null) pc.dispose();
        }

        @Override public void onIceGatheringChange(PeerConnection.IceGatheringState s) {
            if (s == PeerConnection.IceGatheringState.COMPLETE) main.post(deliver);
        }

        @Override public void onIceCandidate(IceCandidate c) {
            if (c.sdp.contains(" typ srflx") || c.sdp.contains(" typ relay")) main.postDelayed(deliver, 250);
        }

        @Override public void onConnectionChange(PeerConnection.PeerConnectionState s) {
            main.post(() -> {
                if (done) return;
                connected = s == PeerConnection.PeerConnectionState.CONNECTED;
                if (connected) {
                    main.removeCallbacks(expire);
                    listener.onConnected(seq);
                } else if (s == PeerConnection.PeerConnectionState.FAILED) {
                    fail();
                } else if (s == PeerConnection.PeerConnectionState.DISCONNECTED) {
                    main.removeCallbacks(expire);
                    main.postDelayed(expire, 8000);
                }
            });
        }

        @Override public void onSignalingChange(PeerConnection.SignalingState s) {}
        @Override public void onIceConnectionChange(PeerConnection.IceConnectionState s) {}
        @Override public void onIceConnectionReceivingChange(boolean b) {}
        @Override public void onIceCandidatesRemoved(IceCandidate[] c) {}
        @Override public void onAddStream(MediaStream s) {}
        @Override public void onRemoveStream(MediaStream s) {}
        @Override public void onDataChannel(DataChannel c) {}
        @Override public void onRenegotiationNeeded() {}

        private class Sdp implements SdpObserver {
            @Override public void onCreateSuccess(SessionDescription d) {}
            @Override public void onSetSuccess() {}
            @Override public void onCreateFailure(String e) { main.post(Link.this::fail); }
            @Override public void onSetFailure(String e) { main.post(Link.this::fail); }
        }
    }
}
