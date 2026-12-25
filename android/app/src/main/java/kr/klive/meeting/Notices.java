package kr.klive.meeting;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;

/** Notification channels and builders. */
final class Notices {
    static final int SHARE_ID = 1;
    static final int ASK_ID = 2;
    private static final String SHARE = "share";
    private static final String ASK = "ask";

    private Notices() {}

    static NotificationManager manager(Context c) {
        return c.getSystemService(NotificationManager.class);
    }

    static void createChannels(Context c) {
        NotificationManager m = manager(c);
        m.createNotificationChannel(new NotificationChannel(SHARE, "화면 공유 중", NotificationManager.IMPORTANCE_LOW));
        m.createNotificationChannel(new NotificationChannel(ASK, "원격 제어 요청", NotificationManager.IMPORTANCE_HIGH));
    }

    private static PendingIntent open(Context c) {
        return PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static Notification sharing(Context c, String controller) {
        PendingIntent stop = PendingIntent.getService(c, 1, new Intent(c, ShareService.class).setAction(ShareService.STOP), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = new Notification.Builder(c, SHARE)
                .setSmallIcon(R.drawable.ic_notice)
                .setContentTitle(controller == null ? "휴대폰 화면을 공유하고 있습니다" : controller + "님이 이 휴대폰을 제어하고 있습니다")
                .setContentText("화면에 보이는 모든 내용이 회의에 전송됩니다.")
                .setContentIntent(open(c))
                .setOngoing(true)
                .addAction(new Notification.Action.Builder(null, "공유 중지", stop).build());
        if (controller != null) {
            PendingIntent end = PendingIntent.getService(c, 2, new Intent(c, ShareService.class).setAction(ShareService.END_CONTROL), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            b.addAction(new Notification.Action.Builder(null, "제어만 중지", end).build());
        }
        return b.build();
    }

    static void ask(Context c, String name) {
        manager(c).notify(ASK_ID, new Notification.Builder(c, ASK)
                .setSmallIcon(R.drawable.ic_notice)
                .setContentTitle("원격 제어 요청")
                .setContentText(name + "님이 이 휴대폰 제어를 요청했습니다. 눌러서 확인하세요.")
                .setContentIntent(open(c))
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_CALL)
                .build());
    }
}
