package kr.klive.meeting;

import android.os.Handler;
import android.os.Looper;
import org.json.JSONObject;

/**
 * Local gate for remote input. It opens only from the consent dialog on this phone, so neither the web page
 * nor the server can switch control on. Main thread only.
 */
final class ControlSession {
    private static final long IDLE_MS = 10 * 60 * 1000;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final Runnable IDLE = () -> end(true);
    private static String controller;

    private ControlSession() {}

    static boolean active() { return controller != null; }

    static boolean begin(String name) {
        if (ShareService.publisher() == null || ControlService.instance == null) return false;
        controller = name;
        ControlService.instance.showBadge(name);
        ShareService.controllerChanged(name);
        touch();
        return true;
    }

    private static void touch() {
        MAIN.removeCallbacks(IDLE);
        MAIN.postDelayed(IDLE, IDLE_MS);
    }

    static void input(JSONObject event) {
        ControlService service = ControlService.instance;
        if (controller == null) return;
        if (service == null || service.locked()) { end(true); return; }
        touch();
        service.perform(event);
    }

    static void end(boolean tellPage) {
        if (controller == null) return;
        controller = null;
        MAIN.removeCallbacks(IDLE);
        if (ControlService.instance != null) ControlService.instance.hideBadge();
        ShareService.controllerChanged(null);
        if (tellPage) Bridge.emit("controlStopped");
    }
}
