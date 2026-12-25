package kr.klive.meeting;

import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import java.lang.ref.WeakReference;
import org.json.JSONException;
import org.json.JSONObject;

/** The page sees this object as window.KLiveAndroid. Calls arrive on a WebView thread and are moved to the main thread. */
final class Bridge {
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static WeakReference<MainActivity> target = new WeakReference<>(null);
    private final MainActivity activity;

    Bridge(MainActivity activity) {
        this.activity = activity;
        target = new WeakReference<>(activity);
    }

    /** Sends an event to KLiveNative.on(). Arguments are name/value pairs. */
    static void emit(String type, Object... pairs) {
        JSONObject o = new JSONObject();
        try {
            o.put("type", type);
            for (int i = 0; i + 1 < pairs.length; i += 2) o.put((String) pairs[i], pairs[i + 1]);
        } catch (JSONException e) {
            throw new IllegalArgumentException(e);
        }
        MAIN.post(() -> {
            MainActivity a = target.get();
            if (a != null) a.run("window.KLiveNative&&window.KLiveNative.on(" + o + ")");
        });
    }

    private void post(Runnable r) { MAIN.post(() -> { if (activity.trusted()) r.run(); }); }

    @JavascriptInterface public void reset() { post(() -> { ShareService.stopQuietly(); activity.cancelAsk(); }); }
    @JavascriptInterface public void shareStart() { post(activity::askCapture); }
    @JavascriptInterface public void shareStop() { post(ShareService::stopQuietly); }
    @JavascriptInterface public void offer(int seq, String servers) { post(() -> { ScreenPublisher p = ShareService.publisher(); if (p != null) p.offer(seq, servers); }); }
    @JavascriptInterface public void answer(int seq, String sdp) { post(() -> { ScreenPublisher p = ShareService.publisher(); if (p != null) p.answer(seq, sdp); }); }
    @JavascriptInterface public void askControl(String id, String name) { post(() -> activity.askControl(id, name)); }
    @JavascriptInterface public void cancelAsk() { post(activity::cancelAsk); }
    @JavascriptInterface public void controlEnd() { post(() -> ControlSession.end(false)); }
    @JavascriptInterface public void setMeeting(boolean on) { post(() -> activity.setMeeting(on)); }
    @JavascriptInterface public void shareText(String text) { post(() -> activity.shareText(text)); }
    @JavascriptInterface public void saveFile(String name, String base64) { post(() -> activity.saveFile(name, base64)); }

    @JavascriptInterface public void input(String json) {
        if (json == null || json.length() > 2048) return;
        post(() -> {
            try { ControlSession.input(new JSONObject(json)); } catch (JSONException ignored) { /* Malformed input is dropped. */ }
        });
    }
}
