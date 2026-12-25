package kr.klive.meeting;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionConfig;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/** Shows the K-LIVE site and owns everything that needs the phone owner's consent. */
public final class MainActivity extends Activity {
    private static final int CAPTURE = 10;
    private static final int FILES = 11;
    private static final int PERMIT_MEDIA = 20;
    private static final int PERMIT_NOTICE = 21;
    private static final String HOME = "https://" + BuildConfig.HOST + "/";

    private FrameLayout root;
    private WebView web;
    private View fullscreen;
    private WebChromeClient.CustomViewCallback fullscreenDone;
    private ValueCallback<Uri[]> files;
    private PermissionRequest media;
    private AlertDialog dialog;
    private String askId;
    private String askName;
    private boolean visible;
    private boolean meeting;

    private static boolean ours(Uri u) { return u != null && "https".equals(u.getScheme()) && BuildConfig.HOST.equalsIgnoreCase(u.getHost()) && u.getPort() == -1; }

    boolean trusted() { return web != null && web.getUrl() != null && ours(Uri.parse(web.getUrl())); }

    void run(String script) { if (trusted()) web.evaluateJavascript(script, null); }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        Notices.createChannels(this);
        root = new FrameLayout(this);
        setContentView(root);
        openWeb(getIntent());
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void openWeb(Intent intent) {
        web = new WebView(this);
        root.addView(web, 0, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " KLiveApp/" + BuildConfig.VERSION_NAME);
        // Keep the meeting running while the shared screen shows another app.
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        web.addJavascriptInterface(new Bridge(this), "KLiveAndroid");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        Uri link = intent == null ? null : intent.getData();
        web.loadUrl(ours(link) ? link.toString() : HOME);
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (!ours(intent.getData())) return;
        if (meeting) toast("지금 회의에서 나간 뒤 초대 링크를 다시 열어 주세요.");
        else web.loadUrl(intent.getData().toString());
    }

    @Override protected void onResume() {
        super.onResume();
        visible = true;
        Notices.manager(this).cancel(Notices.ASK_ID);
        if (askId != null) showAsk();
    }

    @Override protected void onPause() {
        visible = false;
        super.onPause();
    }

    @Override protected void onDestroy() {
        ShareService.stopQuietly();
        closeDialog();
        if (web != null) {
            root.removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        if (fullscreen != null) hideFullscreen();
        else if (meeting) moveTaskToBack(true);
        else super.onBackPressed();
    }

    private void toast(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }

    private void closeDialog() {
        if (dialog != null) dialog.dismiss();
        dialog = null;
    }

    void setMeeting(boolean on) {
        meeting = on;
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    // ---------- screen capture ----------
    void askCapture() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                && !getPreferences(MODE_PRIVATE).getBoolean("notice_asked", false)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("notice_asked", true).apply();
            requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, PERMIT_NOTICE);
            return;
        }
        closeDialog();
        dialog = new AlertDialog.Builder(this)
                .setTitle("휴대폰 화면 공유")
                .setMessage("이 휴대폰에 보이는 모든 내용이 회의 참가자에게 전송됩니다. 비밀번호, 인증번호, 메신저 알림, 금융 앱이 보이지 않도록 주의하세요.")
                .setPositiveButton("계속", (d, w) -> capture())
                .setNegativeButton("취소", (d, w) -> Bridge.emit("cancelled"))
                .setOnCancelListener(d -> Bridge.emit("cancelled"))
                .show();
    }

    private void capture() {
        MediaProjectionManager m = getSystemService(MediaProjectionManager.class);
        // Android 14 also offers sharing one app only; positions for remote control need the whole screen.
        Intent i = Build.VERSION.SDK_INT >= 34 ? m.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay()) : m.createScreenCaptureIntent();
        try {
            startActivityForResult(i, CAPTURE);
        } catch (ActivityNotFoundException e) {
            Bridge.emit("cancelled", "message", "이 휴대폰은 화면 캡처를 지원하지 않습니다.");
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == CAPTURE) {
            if (result == RESULT_OK && data != null) ShareService.start(this, result, data);
            else Bridge.emit("cancelled");
        } else if (request == FILES && files != null) {
            files.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            files = null;
        }
    }

    // ---------- remote control consent ----------
    void askControl(String id, String name) {
        if (!BuildConfig.REMOTE_CONTROL) {
            toast((name == null ? "참가자" : name) + "님이 원격 제어를 요청했습니다. 이 앱은 화면 공유 전용이라 제어할 수 없습니다.");
            Bridge.emit("answer", "ask", id, "accept", false, "reason", "unsupported");
            return;
        }
        askId = id;
        askName = name == null || name.trim().isEmpty() ? "참가자" : name.trim();
        if (visible) showAsk();
        else Notices.ask(this, askName);
    }

    void cancelAsk() {
        if (askId == null) return;
        askId = null;
        Notices.manager(this).cancel(Notices.ASK_ID);
        closeDialog();
    }

    private void answer(boolean accept) {
        String id = askId;
        askId = null;
        if (id == null) return;
        boolean started = accept && ControlSession.begin(askName);
        if (accept && !started) toast("원격 제어를 시작할 수 없습니다. 화면 공유 상태를 확인하세요.");
        Bridge.emit("answer", "ask", id, "accept", started);
    }

    private void showAsk() {
        closeDialog();
        AlertDialog.Builder b = new AlertDialog.Builder(this).setCancelable(false);
        if (RemoteHand.Current.hand != null) {
            b.setTitle(askName + "님의 원격 제어 요청")
                    .setMessage("허용하면 상대가 이 휴대폰을 보면서 직접 누르고 글자를 입력할 수 있습니다.\n\n"
                            + "• 아는 사람의 요청인지 확인하세요. 기관이나 은행을 사칭한 요청이면 거절하세요.\n"
                            + "• 제어 중에는 은행·인증 앱을 열지 마세요.\n"
                            + "• 화면 위의 빨간 표시를 누르면 바로 중지됩니다.")
                    .setPositiveButton("허용", (d, w) -> answer(true))
                    .setNegativeButton("거절", (d, w) -> answer(false));
        } else {
            b.setTitle("처음 한 번 설정이 필요합니다")
                    .setMessage(askName + "님이 이 휴대폰의 원격 제어를 요청했습니다.\n\n"
                            + "허용하려면 접근성 설정에서 ‘K-LIVE 원격 제어’를 켜고 돌아오세요. 이 권한은 허용한 상대의 터치와 글자 입력을 실행하는 데에만 쓰며, 화면 내용을 저장하지 않습니다.\n\n"
                            + "‘제한된 설정’이라고 나오면 앱 정보 → 오른쪽 위 ⋮ → ‘제한된 설정 허용’을 먼저 누르세요.")
                    .setPositiveButton("접근성 설정", (d, w) -> open(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)))
                    .setNeutralButton("앱 정보", (d, w) -> open(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null))))
                    .setNegativeButton("거절", (d, w) -> answer(false));
        }
        dialog = b.show();
    }

    private void open(Intent i) {
        try {
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            toast("열 수 있는 앱이 없습니다.");
        }
    }

    // ---------- sharing and files ----------
    void shareText(String text) { open(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "초대문 보내기")); }

    void saveFile(String name, String base64) {
        String safe = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_");
        if (safe.isEmpty() || safe.startsWith(".")) safe = "file" + safe;
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, safe);
                v.put(MediaStore.MediaColumns.MIME_TYPE, "application/octet-stream");
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (uri == null) throw new IOException("no destination");
                try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                    if (out == null) throw new IOException("no stream");
                    out.write(bytes);
                }
                toast("다운로드 폴더에 저장했습니다: " + safe);
            } else {
                File f = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), safe);
                try (OutputStream out = new FileOutputStream(f)) { out.write(bytes); }
                toast("저장했습니다: " + f.getPath());
            }
        } catch (IOException | IllegalArgumentException e) {
            toast("파일을 저장하지 못했습니다.");
        }
    }

    // ---------- permissions requested by the page ----------
    @Override public void onRequestPermissionsResult(int request, String[] names, int[] results) {
        super.onRequestPermissionsResult(request, names, results);
        if (request == PERMIT_NOTICE) askCapture();
        else if (request == PERMIT_MEDIA && media != null) {
            PermissionRequest r = media;
            media = null;
            grant(r);
        }
    }

    private static String permissionFor(String resource) {
        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) return Manifest.permission.CAMERA;
        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) return Manifest.permission.RECORD_AUDIO;
        return null;
    }

    private void grant(PermissionRequest r) {
        List<String> ok = new ArrayList<>();
        for (String resource : r.getResources()) {
            String p = permissionFor(resource);
            if (p != null && checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED) ok.add(resource);
        }
        if (ok.isEmpty()) r.deny();
        else r.grant(ok.toArray(new String[0]));
    }

    private void hideFullscreen() {
        if (fullscreen == null) return;
        root.removeView(fullscreen);
        fullscreen = null;
        web.setVisibility(View.VISIBLE);
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        if (fullscreenDone != null) fullscreenDone.onCustomViewHidden();
        fullscreenDone = null;
    }

    private final class Chrome extends WebChromeClient {
        @Override public void onPermissionRequest(PermissionRequest r) {
            if (!ours(r.getOrigin())) { r.deny(); return; }
            List<String> missing = new ArrayList<>();
            for (String resource : r.getResources()) {
                String p = permissionFor(resource);
                if (p != null && checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) missing.add(p);
            }
            if (missing.isEmpty()) { grant(r); return; }
            if (media != null) media.deny();
            media = r;
            requestPermissions(missing.toArray(new String[0]), PERMIT_MEDIA);
        }

        @Override public void onPermissionRequestCanceled(PermissionRequest r) { if (media == r) media = null; }

        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (files != null) files.onReceiveValue(null);
            files = callback;
            try {
                startActivityForResult(params.createIntent(), FILES);
                return true;
            } catch (ActivityNotFoundException e) {
                files = null;
                toast("파일을 선택할 수 있는 앱이 없습니다.");
                return false;
            }
        }

        @Override public void onShowCustomView(View v, CustomViewCallback callback) {
            if (fullscreen != null) { callback.onCustomViewHidden(); return; }
            fullscreen = v;
            fullscreenDone = callback;
            web.setVisibility(View.INVISIBLE);
            root.addView(v, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        }

        @Override public void onHideCustomView() { hideFullscreen(); }
    }

    private final class Client extends WebViewClient {
        /** Only the meeting site runs inside the app; other links open in their own apps. */
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (ours(u)) return false;
            String scheme = String.valueOf(u.getScheme());
            if (scheme.equals("https") || scheme.equals("http")) open(new Intent(Intent.ACTION_VIEW, u));
            else if (scheme.equals("mailto") || scheme.equals("sms")) open(new Intent(Intent.ACTION_SENDTO, u));
            return true;
        }

        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (!r.isForMainFrame() || isFinishing()) return;
            closeDialog();
            dialog = new AlertDialog.Builder(MainActivity.this)
                    .setTitle("연결할 수 없습니다")
                    .setMessage("인터넷 연결을 확인한 뒤 다시 시도하세요.")
                    .setPositiveButton("다시 시도", (d, w) -> v.loadUrl(HOME))
                    .setNegativeButton("닫기", null)
                    .show();
        }

        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
            ShareService.stopQuietly();
            setMeeting(false);
            root.removeView(v);
            v.destroy();
            if (web == v) openWeb(null);
            return true;
        }
    }
}
