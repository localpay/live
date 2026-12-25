package kr.klive.meeting;

import android.Manifest;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;

/** Keeps the capture and the meeting alive while another app is on screen, with a permanent notification. */
public final class ShareService extends Service implements ScreenPublisher.Listener {
    static final String STOP = "stop";
    static final String END_CONTROL = "end_control";
    private static final String START = "start";
    private static ShareService instance;

    private MediaProjection projection;
    private ScreenPublisher publisher;

    static void start(Context c, int code, Intent data) {
        c.startForegroundService(new Intent(c, ShareService.class).setAction(START).putExtra("code", code).putExtra("data", data));
    }

    static ScreenPublisher publisher() { return instance == null ? null : instance.publisher; }

    /** Stops without telling the page (the page asked for it). */
    static void stopQuietly() { if (instance != null) instance.finish(false); }

    static void controllerChanged(String name) {
        if (instance != null && instance.publisher != null) Notices.manager(instance).notify(Notices.SHARE_ID, Notices.sharing(instance, name));
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        String action = intent == null ? null : intent.getAction();
        if (START.equals(action) && publisher == null) {
            instance = this;
            begin(intent);
        } else if (STOP.equals(action)) {
            finish(true);
        } else if (END_CONTROL.equals(action)) {
            ControlSession.end(true);
        } else if (publisher == null) {
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @SuppressWarnings("deprecation")
    private void begin(Intent intent) {
        try {
            foreground();
            Intent data = Build.VERSION.SDK_INT >= 33 ? intent.getParcelableExtra("data", Intent.class) : intent.getParcelableExtra("data");
            projection = getSystemService(MediaProjectionManager.class).getMediaProjection(intent.getIntExtra("code", 0), data);
            if (projection == null) throw new IllegalStateException("no projection");
            projection.registerCallback(new MediaProjection.Callback() {
                @Override public void onStop() { finish(true); }
            }, new Handler(Looper.getMainLooper()));
            publisher = new ScreenPublisher(this, projection, this);
            Bridge.emit("captured");
        } catch (RuntimeException e) {
            Log.e("KLive", "screen capture failed", e);
            finish(false);
            Bridge.emit("cancelled", "message", "이 휴대폰에서 화면 캡처를 시작하지 못했습니다.");
        }
    }

    private boolean granted(String permission) { return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED; }

    private void foreground() {
        if (Build.VERSION.SDK_INT < 29) {
            startForeground(Notices.SHARE_ID, Notices.sharing(this, null));
            return;
        }
        int types = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
        if (Build.VERSION.SDK_INT >= 30) {
            // Without these the meeting's microphone and camera go silent when another app is opened.
            if (granted(Manifest.permission.RECORD_AUDIO)) types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            if (granted(Manifest.permission.CAMERA)) types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
        }
        try {
            startForeground(Notices.SHARE_ID, Notices.sharing(this, null), types);
        } catch (SecurityException e) {
            startForeground(Notices.SHARE_ID, Notices.sharing(this, null), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        }
    }

    private void finish(boolean tellPage) {
        boolean was = publisher != null || projection != null;
        ControlSession.end(false);
        ScreenPublisher p = publisher;
        MediaProjection m = projection;
        publisher = null;
        projection = null;
        if (p != null) p.close();
        if (m != null) m.stop();
        if (tellPage && was) Bridge.emit("stopped");
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override public void onTaskRemoved(Intent root) { finish(true); }

    @Override public void onDestroy() {
        finish(false);
        if (instance == this) instance = null;
        super.onDestroy();
    }

    @Override public void onOffer(int seq, String mid, String sdp) { Bridge.emit("offer", "seq", seq, "mid", mid, "sdp", sdp); }
    @Override public void onConnected(int seq) { Bridge.emit("connected", "seq", seq); }
    @Override public void onFailed(int seq) { Bridge.emit("failed", "seq", seq); }
}
