package kr.klive.meeting;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.app.KeyguardManager;
import android.graphics.Color;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Point;
import android.graphics.drawable.GradientDrawable;
import android.hardware.display.DisplayManager;
import android.os.Bundle;
import android.view.Gravity;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.TextView;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONObject;

/** Performs taps, swipes, system keys and text for an accepted remote-control session. Ignores everything else. */
public final class ControlService extends AccessibilityService implements RemoteHand {
    private TextView badge;

    @Override protected void onServiceConnected() { RemoteHand.Current.hand = this; }
    @Override public void onAccessibilityEvent(AccessibilityEvent event) { /* Screen contents are not collected. */ }
    @Override public void onInterrupt() {}

    @Override public boolean onUnbind(android.content.Intent intent) {
        ControlSession.end(true);
        hideBadge();
        if (RemoteHand.Current.hand == this) RemoteHand.Current.hand = null;
        return super.onUnbind(intent);
    }

    @Override public boolean locked() { return getSystemService(KeyguardManager.class).isKeyguardLocked(); }

    @Override public void perform(JSONObject e) {
        switch (e.optString("k")) {
            case "tap": stroke(point(e.optDouble("x"), e.optDouble("y")), null, 60); break;
            case "long": stroke(point(e.optDouble("x"), e.optDouble("y")), null, 750); break;
            case "path": path(e.optJSONArray("p"), e.optInt("ms", 200)); break;
            case "key": key(e.optString("v")); break;
            case "text": text(e.optString("v")); break;
            default: break;
        }
    }

    private float[] point(double x, double y) {
        Point size = ScreenPublisher.displaySize(getSystemService(DisplayManager.class));
        if (Double.isNaN(x) || Double.isNaN(y)) return null;
        return new float[] {(float) Math.max(0, Math.min(size.x - 1, x * size.x)), (float) Math.max(0, Math.min(size.y - 1, y * size.y))};
    }

    private void path(JSONArray points, int ms) {
        if (points == null || points.length() < 2) return;
        float[] start = null;
        Path path = new Path();
        for (int i = 0; i < points.length(); i++) {
            JSONArray q = points.optJSONArray(i);
            float[] at = q == null ? null : point(q.optDouble(0), q.optDouble(1));
            if (at == null) return;
            if (start == null) { start = at; path.moveTo(at[0], at[1]); } else path.lineTo(at[0], at[1]);
        }
        stroke(start, path, Math.max(40, Math.min(3000, ms)));
    }

    private void stroke(float[] at, Path path, long ms) {
        if (at == null) return;
        if (path == null) { path = new Path(); path.moveTo(at[0], at[1]); path.lineTo(at[0], at[1]); }
        dispatchGesture(new GestureDescription.Builder().addStroke(new GestureDescription.StrokeDescription(path, 0, ms)).build(), null, null);
    }

    private void key(String name) {
        switch (name) {
            case "back": performGlobalAction(GLOBAL_ACTION_BACK); break;
            case "home": performGlobalAction(GLOBAL_ACTION_HOME); break;
            case "recents": performGlobalAction(GLOBAL_ACTION_RECENTS); break;
            default: break;
        }
    }

    private void text(String value) {
        AccessibilityNodeInfo node = findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (node == null || !node.isEditable()) { say("입력할 칸을 먼저 눌러야 합니다."); return; }
        // Passwords stay in the owner's hands.
        if (node.isPassword()) { say("비밀번호는 휴대폰 주인이 직접 입력하세요."); return; }
        String now = node.getText() == null || node.isShowingHintText() ? "" : node.getText().toString();
        int end = node.getTextSelectionEnd();
        if (end < 0 || end > now.length()) end = now.length();
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, now.substring(0, end) + value + now.substring(end));
        if (!node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) { say("이 칸에는 원격으로 입력할 수 없습니다."); return; }
        Bundle cursor = new Bundle();
        cursor.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, end + value.length());
        cursor.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, end + value.length());
        node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, cursor);
    }

    private void say(String message) { Toast.makeText(this, message, Toast.LENGTH_SHORT).show(); }

    /** Always-visible badge while control is on; tapping it ends control. */
    @Override public void showBadge(String name) {
        hideBadge();
        float dp = getResources().getDisplayMetrics().density;
        TextView v = new TextView(this);
        v.setText("● " + (name.length() > 12 ? name.substring(0, 12) + "…" : name) + "님이 제어 중 · 눌러서 중지");
        v.setTextColor(Color.WHITE);
        v.setTextSize(13);
        v.setPadding((int) (14 * dp), (int) (9 * dp), (int) (14 * dp), (int) (9 * dp));
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(0xF0B23D51);
        shape.setCornerRadius(22 * dp);
        v.setBackground(shape);
        v.setOnClickListener(x -> ControlSession.end(true));
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY, WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        lp.y = (int) (6 * dp);
        getSystemService(WindowManager.class).addView(v, lp);
        badge = v;
    }

    @Override public void hideBadge() {
        if (badge != null) getSystemService(WindowManager.class).removeView(badge);
        badge = null;
    }
}
