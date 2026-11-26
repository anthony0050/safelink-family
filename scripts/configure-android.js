const fs = require('fs');
const path = require('path');

const androidMainDir = path.join(__dirname, '..', 'android', 'app', 'src', 'main');
const manifestPath = path.join(androidMainDir, 'AndroidManifest.xml');
const javaPkgDir = path.join(androidMainDir, 'java', 'com', 'safelink', 'family');

if (!fs.existsSync(manifestPath)) {
  console.error('AndroidManifest.xml not found at:', manifestPath);
  process.exit(1);
}

let manifest = fs.readFileSync(manifestPath, 'utf8');

const permissions = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
  'android.permission.WAKE_LOCK',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.VIBRATE'
];

let additions = '';
for (const perm of permissions) {
  if (!manifest.includes(perm)) {
    additions += `    <uses-permission android:name="${perm}" />\n`;
  }
}

if (!manifest.includes('android.hardware.location.gps')) {
  additions += `    <uses-feature android:name="android.hardware.location.gps" android:required="false" />\n`;
}

if (additions) {
  manifest = manifest.replace('<application', `${additions}\n    <application`);
}

if (!manifest.includes('SafeLinkGuardService')) {
  const serviceXml = `
        <service
            android:name=".SafeLinkGuardService"
            android:enabled="true"
            android:exported="false"
            android:stopWithTask="false"
            android:foregroundServiceType="dataSync" />
    </application>`;
  manifest = manifest.replace('</application>', serviceXml);
}

fs.writeFileSync(manifestPath, manifest, 'utf8');
fs.mkdirSync(javaPkgDir, { recursive: true });

const guardServiceJava = `package com.safelink.family;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import org.json.JSONArray;
import org.json.JSONObject;

public class SafeLinkGuardService extends Service {
    private static final String CHANNEL_SERVICE = "safelink_bg_service";
    private static final String CHANNEL_ALERT = "safelink_family_alerts";
    private static final String CHANNEL_SOS = "safelink_sos_urgent";
    private volatile boolean running = false;
    private Thread workerThread;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            SharedPreferences prefs = getSharedPreferences("SafeLinkPrefs", MODE_PRIVATE);
            String role = prefs.getString("role", "parent");
            String title = "parent".equals(role)
                    ? "守护星 SafeLink · 家长后台守护中"
                    : "守护星 SafeLink · 安全位置守护中";
            String text = "parent".equals(role)
                    ? "锁屏或退出界面后仍可实时接收女儿报平安与 SOS 警报"
                    : "正在后台保持家庭安全连接";

            Notification notification = buildServiceNotification(title, text);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(1001, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(1001, notification);
            }

            if (!running) {
                running = true;
                workerThread = new Thread(this::pollLoop);
                workerThread.start();
            }
            return START_STICKY;
        } catch (Exception e) {
            stopSelf();
            return START_NOT_STICKY;
        }
    }

    private void pollLoop() {
        while (running) {
            try {
                SharedPreferences prefs = getSharedPreferences("SafeLinkPrefs", MODE_PRIVATE);
                String role = prefs.getString("role", "parent");
                String code = prefs.getString("familyCode", "");
                String fbUrl = prefs.getString("firebaseUrl", "");

                if ("parent".equals(role) && !code.isEmpty() && !fbUrl.isEmpty() && !"UNLINKED".equals(code)) {
                    checkFirebaseForAlerts(prefs, fbUrl, code);
                }
                Thread.sleep(8000);
            } catch (InterruptedException e) {
                break;
            } catch (Exception ignored) {
                try { Thread.sleep(10000); } catch (InterruptedException ie) { break; }
            }
        }
    }

    private void checkFirebaseForAlerts(SharedPreferences prefs, String fbUrl, String code) throws Exception {
        String cleanUrl = fbUrl.replaceAll("/+$", "");
        String endpoint = cleanUrl + "/families/" + URLEncoder.encode(code, "UTF-8") + ".json";
        HttpURLConnection conn = (HttpURLConnection) new URL(endpoint).openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(6000);
        conn.setReadTimeout(6000);

        if (conn.getResponseCode() != 200) return;

        BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = reader.readLine()) != null) {
            sb.append(line);
        }
        reader.close();

        String body = sb.toString();
        if (body == null || body.equals("null") || body.isEmpty()) return;

        JSONObject root = new JSONObject(body);
        SharedPreferences.Editor editor = prefs.edit();
        boolean changed = false;

        if (root.has("sosEvent") && !root.isNull("sosEvent")) {
            JSONObject sos = root.getJSONObject("sosEvent");
            boolean active = sos.optBoolean("active", false);
            long sosId = sos.optLong("id", 0L);
            long lastSosId = prefs.getLong("lastNotifiedSosId", 0L);
            if (active && sosId > lastSosId) {
                editor.putLong("lastNotifiedSosId", sosId);
                changed = true;
                String t = sos.optString("time", "");
                sendHeadsUpAlert(
                    2001,
                    CHANNEL_SOS,
                    "🚨 紧急！女儿触发了 SOS 求助！",
                    "触发时间 " + t + "，点击立即查看实时定位并导航！",
                    true
                );
            }
        }

        if (root.has("pendingRequest") && !root.isNull("pendingRequest")) {
            JSONObject req = root.getJSONObject("pendingRequest");
            String reqKey = req.optString("requestedAt", "") + "_" + req.optInt("mins", 0);
            String lastReqKey = prefs.getString("lastNotifiedReqKey", "");
            if (!reqKey.isEmpty() && !reqKey.equals(lastReqKey)) {
                editor.putString("lastNotifiedReqKey", reqKey);
                changed = true;
                String reason = req.optString("reason", "");
                int mins = req.optInt("mins", 60);
                sendHeadsUpAlert(
                    2002,
                    CHANNEL_ALERT,
                    "📩 女儿申请暂时关闭定位 (" + mins + "分钟)",
                    reason + " - 点击进入 App 审批",
                    false
                );
            }
        }

        if (root.has("logs") && !root.isNull("logs")) {
            JSONArray logs = root.getJSONArray("logs");
            if (logs.length() > 0) {
                JSONObject latest = logs.getJSONObject(0);
                String msgZh = latest.optString("zh", "");
                String msgTime = latest.optString("time", "");
                String sender = latest.optString("sender", "daughter");
                String logSig = msgTime + "|" + msgZh;
                String lastLogSig = prefs.getString("lastNotifiedLogSig", "");
                if (!lastLogSig.isEmpty() && !logSig.equals(lastLogSig) && "daughter".equals(sender)) {
                    sendHeadsUpAlert(
                        (int) (System.currentTimeMillis() % 100000) + 3000,
                        CHANNEL_ALERT,
                        "💌 女儿发来新动态 (" + msgTime + ")",
                        msgZh,
                        false
                    );
                }
                if (!logSig.equals(lastLogSig)) {
                    editor.putString("lastNotifiedLogSig", logSig);
                    changed = true;
                }
            }
        }

        if (changed) {
            editor.apply();
        }
    }

    private Notification buildServiceNotification(String title, String content) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
                this, 0, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_SERVICE)
                : new Notification.Builder(this);

        return builder
                .setContentTitle(title)
                .setContentText(content)
                .setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setContentIntent(pi)
                .setOngoing(true)
                .build();
    }

    private void sendHeadsUpAlert(int id, String channelId, String title, String body, boolean isUrgent) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
                this, id, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, channelId)
                : new Notification.Builder(this);

        builder.setContentTitle(title)
               .setContentText(body)
               .setSmallIcon(android.R.drawable.ic_dialog_alert)
               .setContentIntent(pi)
               .setAutoCancel(true);

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            builder.setPriority(isUrgent ? Notification.PRIORITY_MAX : Notification.PRIORITY_HIGH);
            Uri sound = RingtoneManager.getDefaultUri(isUrgent ? RingtoneManager.TYPE_ALARM : RingtoneManager.TYPE_NOTIFICATION);
            builder.setSound(sound);
            builder.setVibrate(new long[]{0, 400, 150, 400, 150, 600});
        }

        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(id, builder.build());
        }
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm == null) return;

            NotificationChannel svcChannel = new NotificationChannel(
                    CHANNEL_SERVICE, "守护星后台守护服务", NotificationManager.IMPORTANCE_LOW);
            nm.createNotificationChannel(svcChannel);

            NotificationChannel alertChannel = new NotificationChannel(
                    CHANNEL_ALERT, "女儿报平安与申请提醒", NotificationManager.IMPORTANCE_HIGH);
            alertChannel.enableVibration(true);
            alertChannel.setVibrationPattern(new long[]{0, 300, 150, 300});
            nm.createNotificationChannel(alertChannel);

            NotificationChannel sosChannel = new NotificationChannel(
                    CHANNEL_SOS, "紧急 SOS 警报", NotificationManager.IMPORTANCE_HIGH);
            sosChannel.enableVibration(true);
            sosChannel.setVibrationPattern(new long[]{0, 500, 200, 500, 200, 800});
            Uri alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (alarmSound == null) {
                alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            }
            AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
            sosChannel.setSound(alarmSound, attrs);
            nm.createNotificationChannel(sosChannel);
        }
    }

    @Override
    public void onDestroy() {
        running = false;
        if (workerThread != null) {
            workerThread.interrupt();
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
`;

fs.writeFileSync(path.join(javaPkgDir, 'SafeLinkGuardService.java'), guardServiceJava, 'utf8');

const mainActivityJava = `package com.safelink.family;

import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                this.bridge.getWebView().addJavascriptInterface(new SafeLinkBridge(), "SafeLinkNative");
            }
        } catch (Exception ignored) {}
        startGuardServiceSafely();
    }

    private void startGuardServiceSafely() {
        try {
            Intent serviceIntent = new Intent(this, SafeLinkGuardService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(serviceIntent);
            } else {
                startService(serviceIntent);
            }
        } catch (Exception ignored) {}
    }

    public class SafeLinkBridge {
        @JavascriptInterface
        public void syncConfig(String role, String familyCode, String firebaseUrl) {
            try {
                SharedPreferences prefs = getSharedPreferences("SafeLinkPrefs", MODE_PRIVATE);
                prefs.edit()
                     .putString("role", role)
                     .putString("familyCode", familyCode)
                     .putString("firebaseUrl", firebaseUrl)
                     .apply();
                startGuardServiceSafely();
            } catch (Exception ignored) {}
        }
    }
}
`;

fs.writeFileSync(path.join(javaPkgDir, 'MainActivity.java'), mainActivityJava, 'utf8');
