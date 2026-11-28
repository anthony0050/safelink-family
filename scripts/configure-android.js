const fs = require('fs');
const path = require('path');

const androidMainDir = path.join(__dirname, '..', 'android', 'app', 'src', 'main');
const manifestPath = path.join(androidMainDir, 'AndroidManifest.xml');
const javaPkgDir = path.join(androidMainDir, 'java', 'com', 'safelink', 'family');
const resRawDir = path.join(androidMainDir, 'res', 'raw');
const customVoicesDir = path.join(__dirname, '..', 'assets', 'voices');

if (!fs.existsSync(manifestPath)) {
  console.error('AndroidManifest.xml not found at:', manifestPath);
  process.exit(1);
}

// 0. Generate gentle single soft "beep" WAV (res/raw/soft_beep.wav)
fs.mkdirSync(resRawDir, { recursive: true });
function createSoftBeepWav() {
  const sampleRate = 22050;
  const durationSec = 0.14;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  const freq = 780;
  const maxAmp = 9000;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const progress = i / numSamples;
    const envelope = Math.sin(Math.PI * progress);
    const sample = Math.round(Math.sin(2 * Math.PI * freq * t) * maxAmp * envelope);
    buffer.writeInt16LE(sample, 44 + i * 2);
  }
  fs.writeFileSync(path.join(resRawDir, 'soft_beep.wav'), buffer);
}
createSoftBeepWav();

// 0b. Auto-copy any custom audio files from assets/voices/ into android res/raw/
if (fs.existsSync(customVoicesDir)) {
  const files = fs.readdirSync(customVoicesDir);
  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (['.mp3', '.wav', '.ogg'].includes(ext)) {
      const base = path.basename(file, ext).toLowerCase().replace(/[^a-z0-9_]/g, '_');
      const destFile = path.join(resRawDir, base + ext);
      fs.copyFileSync(path.join(customVoicesDir, file), destFile);
      console.log('Bundled custom voice audio into res/raw:', base + ext);
    }
  }
}

// 1. Update AndroidManifest.xml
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
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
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
            android:foregroundServiceType="location|dataSync" />
    </application>`;
  manifest = manifest.replace('</application>', serviceXml);
}

fs.writeFileSync(manifestPath, manifest, 'utf8');
fs.mkdirSync(javaPkgDir, { recursive: true });

// 1b. Ensure UTF-8 encoding in android/app/build.gradle
const appBuildGradlePath = path.join(__dirname, '..', 'android', 'app', 'build.gradle');
if (fs.existsSync(appBuildGradlePath)) {
  let gradleContent = fs.readFileSync(appBuildGradlePath, 'utf8');
  if (!gradleContent.includes("encoding = 'UTF-8'")) {
    gradleContent += `\nandroid {\n    compileOptions {\n        encoding = 'UTF-8'\n    }\n}\n`;
    fs.writeFileSync(appBuildGradlePath, gradleContent, 'utf8');
  }
}

// 2. Hybrid Voice Helper (Custom MP3 slots + Sweet Anime-Girl TTS)
const sweetVoiceHelperJava = `package com.safelink.family;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import java.util.Set;

public class SweetVoiceHelper {
    private static TextToSpeech tts;
    private static boolean ready = false;
    private static String pendingText = null;
    private static String pendingLang = "zh";
    private static MediaPlayer activePlayer = null;

    public static String resolveEffectiveLang(Context context) {
        try {
            SharedPreferences prefs = context.getSharedPreferences("SafeLinkPrefs", Context.MODE_PRIVATE);
            String savedLang = prefs.getString("lang", "");
            if ("en".equals(savedLang) || "zh".equals(savedLang)) {
                return savedLang;
            }
        } catch (Exception ignored) {}
        String sysLang = Locale.getDefault().getLanguage();
        return (sysLang != null && sysLang.toLowerCase(Locale.US).startsWith("en")) ? "en" : "zh";
    }

    public static synchronized boolean playCustomRawAudio(Context context, String rawName) {
        try {
            Context appCtx = context.getApplicationContext();
            int resId = appCtx.getResources().getIdentifier(rawName, "raw", appCtx.getPackageName());
            if (resId == 0) return false;

            if (activePlayer != null) {
                try {
                    if (activePlayer.isPlaying()) activePlayer.stop();
                    activePlayer.release();
                } catch (Exception ignored) {}
                activePlayer = null;
            }

            MediaPlayer mp = MediaPlayer.create(appCtx, resId);
            if (mp == null) return false;
            activePlayer = mp;
            mp.setOnCompletionListener(player -> {
                try { player.release(); } catch (Exception ignored) {}
                if (activePlayer == player) activePlayer = null;
            });
            mp.start();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public static void playWelcomeOrFallback(Context context, String fallbackLine, String langCode) {
        try {
            Context appCtx = context.getApplicationContext();
            String[] candidates = new String[] { "welcome_1", "welcome_2", "welcome_3" };
            List<String> available = new ArrayList<>();
            for (String name : candidates) {
                if (appCtx.getResources().getIdentifier(name, "raw", appCtx.getPackageName()) != 0) {
                    available.add(name);
                }
            }
            if (!available.isEmpty()) {
                String chosen = available.get(new Random().nextInt(available.size()));
                if (playCustomRawAudio(appCtx, chosen)) {
                    return;
                }
            }
        } catch (Exception ignored) {}
        speakSweetGirlVoice(context, fallbackLine, langCode);
    }

    public static void playGoodnightOrFallback(Context context, String fallbackLine, String langCode) {
        if (playCustomRawAudio(context, "goodnight")) {
            return;
        }
        speakSweetGirlVoice(context, fallbackLine, langCode);
    }

    public static synchronized void speakSweetGirlVoice(Context context, String text) {
        speakSweetGirlVoice(context, text, resolveEffectiveLang(context));
    }

    public static synchronized void speakSweetGirlVoice(Context context, String text, String langCode) {
        if (text == null || text.isEmpty()) return;
        final String targetLang = "en".equals(langCode) ? "en" : "zh";

        if (tts == null) {
            pendingText = text;
            pendingLang = targetLang;
            tts = new TextToSpeech(context.getApplicationContext(), status -> {
                if (status == TextToSpeech.SUCCESS && tts != null) {
                    applySweetGirlTuning(pendingLang);
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        tts.setAudioAttributes(new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                .build());
                    }
                    ready = true;
                    if (pendingText != null) {
                        String toSpeak = pendingText;
                        String l = pendingLang;
                        pendingText = null;
                        speakNow(toSpeak, l);
                    }
                }
            });
        } else if (ready) {
            speakNow(text, targetLang);
        } else {
            pendingText = text;
            pendingLang = targetLang;
        }
    }

    private static void selectBestFemaleVoice(Locale targetLocale, boolean isEnglish) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP || tts == null) return;
            Set<Voice> voices = tts.getVoices();
            if (voices == null || voices.isEmpty()) return;

            Voice bestVoice = null;
            int bestScore = -1;

            for (Voice v : voices) {
                if (v == null || v.getLocale() == null) continue;
                String vLang = v.getLocale().getLanguage();
                if (!targetLocale.getLanguage().equalsIgnoreCase(vLang)) continue;

                String name = v.getName() != null ? v.getName().toLowerCase(Locale.US) : "";
                int score = v.getQuality();

                if (isEnglish && "us".equalsIgnoreCase(v.getLocale().getCountry())) {
                    score += 80;
                }
                if (name.contains("female") || name.contains("-sfg-") || name.contains("-iob-") || name.contains("-tpf-")) {
                    score += 150;
                }
                if (name.contains("male") && !name.contains("female")) {
                    score -= 120;
                }
                if (!v.isNetworkConnectionRequired()) {
                    score += 40;
                }

                if (score > bestScore) {
                    bestScore = score;
                    bestVoice = v;
                }
            }

            if (bestVoice != null) {
                tts.setVoice(bestVoice);
            }
        } catch (Exception ignored) {}
    }

    private static void applySweetGirlTuning(String langCode) {
        if (tts == null) return;
        if ("en".equals(langCode)) {
            int res = tts.setLanguage(Locale.US);
            if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                tts.setLanguage(Locale.ENGLISH);
            }
            selectBestFemaleVoice(Locale.US, true);
            tts.setPitch(1.36f);
            tts.setSpeechRate(0.95f);
        } else {
            int res = tts.setLanguage(Locale.SIMPLIFIED_CHINESE);
            if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                tts.setLanguage(Locale.CHINESE);
            }
            selectBestFemaleVoice(Locale.SIMPLIFIED_CHINESE, false);
            tts.setPitch(1.38f);
            tts.setSpeechRate(0.95f);
        }
    }

    private static void speakNow(String text, String langCode) {
        try {
            if (tts == null) return;
            applySweetGirlTuning(langCode);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                Bundle params = new Bundle();
                params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 0.95f);
                tts.speak(text, TextToSpeech.QUEUE_FLUSH, params, "safelink_voice_" + System.currentTimeMillis());
            } else {
                tts.speak(text, TextToSpeech.QUEUE_FLUSH, null);
            }
        } catch (Exception ignored) {}
    }
}
`;

fs.writeFileSync(path.join(javaPkgDir, 'SweetVoiceHelper.java'), sweetVoiceHelperJava, 'utf8');

// 3. Foreground Service:
//    - Parent mode: polls Firebase for SOS, pause requests, and geofence logs
//    - Daughter mode: runs native Android LocationManager (GPS + Network) continuously even when screen is locked,
//      evaluates safe-zone arrivals/departures, records route trail, and PATCHes Firebase directly!
const guardServiceJava = `package com.safelink.family;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

public class SafeLinkGuardService extends Service {
    private static final String CHANNEL_SERVICE = "safelink_bg_service";
    private static final String CHANNEL_SILENT = "safelink_silent_geofence";
    private static final String CHANNEL_SOFT_BEEP = "safelink_soft_beep_v5";
    private static final String CHANNEL_SOS = "safelink_sos_urgent";
    private volatile boolean running = false;
    private Thread workerThread;
    private LocationManager locationManager;
    private LocationListener nativeLocationListener;
    private boolean locationUpdatesActive = false;
    private volatile long lastNativePushMs = 0L;
    private volatile double lastPushedLat = 0.0;
    private volatile double lastPushedLng = 0.0;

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
            String lang = SweetVoiceHelper.resolveEffectiveLang(this);
            boolean isEn = "en".equals(lang);

            String title = "parent".equals(role)
                    ? (isEn ? "SafeLink · Parent Geofence Guard" : "守护星 SafeLink · 家长围栏守护中")
                    : (isEn ? "SafeLink · Daddy's Safety Guard" : "守护星 SafeLink · 爸爸的贴心守护");
            String text = "parent".equals(role)
                    ? (isEn ? "Silent arrival · Soft beep departure · Loud SOS" : "安全点静音 · 离开轻声 Beep · SOS 强铃声警报")
                    : (isEn ? "Live GPS & geofence guard active in background" : "正在后台实时守护你的定位与行程安全");

            Notification notification = buildServiceNotification(title, text);
            boolean hasLocPerm = hasForegroundLocationPermission();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                int fgTypes = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC;
                if ("daughter".equals(role) && hasLocPerm) {
                    fgTypes |= ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
                }
                startForeground(1001, notification, fgTypes);
            } else {
                startForeground(1001, notification);
            }

            if ("daughter".equals(role) && hasLocPerm) {
                startNativeLocationUpdates();
            } else {
                stopNativeLocationUpdates();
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

    private boolean hasForegroundLocationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void startNativeLocationUpdates() {
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                if (locationUpdatesActive || !hasForegroundLocationPermission()) return;
                locationManager = (LocationManager) getSystemService(LOCATION_SERVICE);
                if (locationManager == null) return;

                nativeLocationListener = new LocationListener() {
                    @Override
                    public void onLocationChanged(Location location) {
                        if (location != null) {
                            handleNativeLocationFix(location, false);
                        }
                    }
                    @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
                    @Override public void onProviderEnabled(String provider) {}
                    @Override public void onProviderDisabled(String provider) {}
                };

                try {
                    if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                        locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 10000L, 10f, nativeLocationListener, Looper.getMainLooper());
                    }
                } catch (SecurityException ignored) {}

                try {
                    if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                        locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 12000L, 15f, nativeLocationListener, Looper.getMainLooper());
                    }
                } catch (SecurityException ignored) {}

                locationUpdatesActive = true;

                // Grab immediate last known location if available
                Location bestLast = null;
                try {
                    Location gpsLast = locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                    Location netLast = locationManager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
                    if (gpsLast != null && netLast != null) {
                        bestLast = gpsLast.getTime() >= netLast.getTime() ? gpsLast : netLast;
                    } else {
                        bestLast = gpsLast != null ? gpsLast : netLast;
                    }
                } catch (SecurityException ignored) {}
                if (bestLast != null) {
                    handleNativeLocationFix(bestLast, true);
                }
            } catch (Exception ignored) {}
        });
    }

    private void stopNativeLocationUpdates() {
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                if (locationManager != null && nativeLocationListener != null) {
                    locationManager.removeUpdates(nativeLocationListener);
                }
            } catch (Exception ignored) {}
            locationUpdatesActive = false;
        });
    }

    private void handleNativeLocationFix(Location loc, boolean forceImmediate) {
        final double lat = Math.round(loc.getLatitude() * 1000000.0) / 1000000.0;
        final double lng = Math.round(loc.getLongitude() * 1000000.0) / 1000000.0;
        if (lat == 0.0 && lng == 0.0) return;

        long now = System.currentTimeMillis();
        double moved = haversineMeters(lat, lng, lastPushedLat, lastPushedLng);
        if (!forceImmediate && (now - lastNativePushMs < 10000L) && moved < 12.0) {
            return;
        }
        lastNativePushMs = now;
        lastPushedLat = lat;
        lastPushedLng = lng;

        new Thread(() -> syncDaughterLocationToFirebase(lat, lng)).start();
    }

    private void pollLoop() {
        while (running) {
            try {
                SharedPreferences prefs = getSharedPreferences("SafeLinkPrefs", MODE_PRIVATE);
                String role = prefs.getString("role", "parent");
                String code = prefs.getString("familyCode", "");
                String fbUrl = prefs.getString("firebaseUrl", "");

                if ("parent".equals(role)) {
                    if (!code.isEmpty() && !fbUrl.isEmpty() && !"UNLINKED".equals(code)) {
                        checkFirebaseForAlerts(prefs, fbUrl, code);
                    }
                } else if ("daughter".equals(role)) {
                    if (hasForegroundLocationPermission() && !locationUpdatesActive) {
                        startNativeLocationUpdates();
                    }
                    checkGoodnightSchedule(prefs);
                    // Periodic fallback fix every ~25s even if stationary
                    if (hasForegroundLocationPermission() && locationManager != null
                            && (System.currentTimeMillis() - lastNativePushMs > 25000L)) {
                        try {
                            Location gpsLast = locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                            Location netLast = locationManager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
                            Location best = (gpsLast != null && netLast != null)
                                    ? (gpsLast.getTime() >= netLast.getTime() ? gpsLast : netLast)
                                    : (gpsLast != null ? gpsLast : netLast);
                            if (best != null) {
                                handleNativeLocationFix(best, true);
                            }
                        } catch (SecurityException ignored) {}
                    }
                }
                Thread.sleep(7000);
            } catch (InterruptedException e) {
                break;
            } catch (Exception ignored) {
                try { Thread.sleep(10000); } catch (InterruptedException ie) { break; }
            }
        }
    }

    private synchronized void syncDaughterLocationToFirebase(double lat, double lng) {
        try {
            SharedPreferences prefs = getSharedPreferences("SafeLinkPrefs", MODE_PRIVATE);
            String role = prefs.getString("role", "parent");
            String code = prefs.getString("familyCode", "");
            String fbUrl = prefs.getString("firebaseUrl", "");
            if (!"daughter".equals(role) || code.isEmpty() || fbUrl.isEmpty() || "UNLINKED".equals(code)) {
                return;
            }

            String cleanUrl = fbUrl.replaceAll("/+$", "");
            String endpoint = cleanUrl + "/families/" + URLEncoder.encode(code, "UTF-8") + ".json";

            JSONObject root = new JSONObject();
            HttpURLConnection getConn = (HttpURLConnection) new URL(endpoint).openConnection();
            getConn.setRequestMethod("GET");
            getConn.setConnectTimeout(6000);
            getConn.setReadTimeout(6000);
            if (getConn.getResponseCode() == 200) {
                BufferedReader reader = new BufferedReader(new InputStreamReader(getConn.getInputStream(), "UTF-8"));
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) sb.append(line);
                reader.close();
                String body = sb.toString();
                if (body != null && !body.equals("null") && !body.isEmpty()) {
                    root = new JSONObject(body);
                }
            }

            boolean sharingActive = root.optBoolean("sharingActive", true);
            long pauseUntil = root.optLong("pauseUntil", 0L);
            JSONArray logs = root.optJSONArray("logs");
            if (logs == null) logs = new JSONArray();

            JSONObject patch = new JSONObject();
            boolean logsChanged = false;

            if (!sharingActive && pauseUntil > 0L && System.currentTimeMillis() >= pauseUntil) {
                sharingActive = true;
                pauseUntil = 0L;
                patch.put("sharingActive", true);
                patch.put("pauseUntil", 0L);
                prependLog(logs,
                        "🔔 暂停时间已到，系统自动恢复 GPS 安全守护",
                        "🔔 Pause expired; GPS guard auto-resumed",
                        "system", "silent");
                logsChanged = true;
            }

            if (!sharingActive) {
                if (logsChanged) {
                    patch.put("logs", logs);
                    sendFirebasePatch(endpoint, patch);
                }
                return;
            }

            JSONArray safeZones = root.optJSONArray("safeZones");
            String currentZoneId = root.optString("currentZoneId", "");
            double anchorLat = root.optDouble("anchorLat", lat);
            double anchorLng = root.optDouble("anchorLng", lng);
            boolean isMoving = root.optBoolean("isMoving", false);
            JSONArray routeHistory = root.optJSONArray("routeHistory");
            if (routeHistory == null) routeHistory = new JSONArray();

            JSONObject matchedZone = null;
            if (safeZones != null) {
                for (int i = 0; i < safeZones.length(); i++) {
                    JSONObject z = safeZones.optJSONObject(i);
                    if (z == null) continue;
                    double zLat = z.optDouble("lat", 0.0);
                    double zLng = z.optDouble("lng", 0.0);
                    double radius = z.optDouble("radius", 150.0);
                    if (haversineMeters(lat, lng, zLat, zLng) <= radius) {
                        matchedZone = z;
                        break;
                    }
                }
            }

            String lang = SweetVoiceHelper.resolveEffectiveLang(this);
            if (matchedZone != null && !matchedZone.optString("id", "").equals(currentZoneId)) {
                currentZoneId = matchedZone.optString("id", "");
                String zName = matchedZone.optString("name", "Safe Zone");
                isMoving = false;
                anchorLat = lat;
                anchorLng = lng;
                prependLog(logs,
                        "🟢 已安全到达【" + zName + "】(免打扰静音通知)",
                        "🟢 Arrived safely at [" + zName + "] (Silent DND)",
                        "daughter", "silent");
                logsChanged = true;

                String spokenPlace = formatPlaceForSpeech(zName, lang);
                String voiceLine = "en".equals(lang)
                        ? ("You have arrived safely at " + spokenPlace + ". I have quietly let Daddy know for you")
                        : ("已经安全到达" + spokenPlace + "啦，已经帮你轻轻告诉爸爸咯");
                SweetVoiceHelper.speakSweetGirlVoice(this, voiceLine, lang);
            } else if (matchedZone == null && !currentZoneId.isEmpty()) {
                String leftName = "安全点";
                if (safeZones != null) {
                    for (int i = 0; i < safeZones.length(); i++) {
                        JSONObject z = safeZones.optJSONObject(i);
                        if (z != null && currentZoneId.equals(z.optString("id", ""))) {
                            leftName = z.optString("name", leftName);
                            break;
                        }
                    }
                }
                currentZoneId = "";
                isMoving = true;
                anchorLat = lat;
                anchorLng = lng;
                prependLog(logs,
                        "🚶 已离开【" + leftName + "】，正在移动中（已开启实时轨迹）",
                        "🚶 Departed from [" + leftName + "], moving (Live route active)",
                        "daughter", "alert");
                logsChanged = true;
            } else if (matchedZone == null && currentZoneId.isEmpty()) {
                double movedDist = haversineMeters(lat, lng, anchorLat, anchorLng);
                if (!isMoving && movedDist > 120.0) {
                    isMoving = true;
                    prependLog(logs,
                            "🚶 检测到已离开原停留位置 (" + Math.round(movedDist) + "米)，正在移动中",
                            "🚶 Moved " + Math.round(movedDist) + "m from previous spot, tracking route",
                            "daughter", "alert");
                    logsChanged = true;
                }
            }

            boolean appendPoint = true;
            if (routeHistory.length() > 0) {
                JSONObject lastPt = routeHistory.optJSONObject(routeHistory.length() - 1);
                if (lastPt != null) {
                    double d = haversineMeters(lat, lng, lastPt.optDouble("lat", 0.0), lastPt.optDouble("lng", 0.0));
                    if (d < 20.0) appendPoint = false;
                }
            }
            if (appendPoint) {
                JSONObject pt = new JSONObject();
                pt.put("lat", lat);
                pt.put("lng", lng);
                pt.put("t", new SimpleDateFormat("HH:mm", Locale.US).format(new Date()));
                routeHistory.put(pt);
                if (routeHistory.length() > 200) {
                    JSONArray trimmed = new JSONArray();
                    for (int i = routeHistory.length() - 200; i < routeHistory.length(); i++) {
                        trimmed.put(routeHistory.get(i));
                    }
                    routeHistory = trimmed;
                }
            }

            patch.put("lat", lat);
            patch.put("lng", lng);
            patch.put("updatedAt", new SimpleDateFormat("HH:mm:ss", Locale.US).format(new Date()));
            patch.put("currentZoneId", currentZoneId);
            patch.put("anchorLat", anchorLat);
            patch.put("anchorLng", anchorLng);
            patch.put("isMoving", isMoving);
            patch.put("routeHistory", routeHistory);
            if (logsChanged) {
                patch.put("logs", logs);
            }

            sendFirebasePatch(endpoint, patch);
        } catch (Exception ignored) {}
    }

    private void sendFirebasePatch(String endpoint, JSONObject payload) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(endpoint).openConnection();
        conn.setRequestMethod("PATCH");
        conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
        conn.setConnectTimeout(6000);
        conn.setReadTimeout(6000);
        conn.setDoOutput(true);
        try (OutputStream os = conn.getOutputStream()) {
            os.write(payload.toString().getBytes("UTF-8"));
        }
        conn.getResponseCode();
        conn.disconnect();
    }

    private String getLocalDateOffsetStr(int daysOffset) {
        Calendar cal = Calendar.getInstance();
        cal.add(Calendar.DAY_OF_YEAR, daysOffset);
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(cal.getTime());
    }

    private void pruneLogsKeepTodayAndYesterday(JSONArray logs) {
        try {
            String todayStr = getLocalDateOffsetStr(0);
            String yesterdayStr = getLocalDateOffsetStr(-1);
            JSONArray kept = new JSONArray();
            for (int i = 0; i < logs.length(); i++) {
                JSONObject item = logs.optJSONObject(i);
                if (item == null) continue;
                String itemDate = item.optString("date", "");
                if (itemDate.isEmpty()) {
                    itemDate = todayStr;
                    item.put("date", itemDate);
                }
                if (itemDate.compareTo(yesterdayStr) >= 0) {
                    kept.put(item);
                    if (kept.length() >= 100) break;
                }
            }
            while (logs.length() > 0) logs.remove(0);
            for (int i = 0; i < kept.length(); i++) logs.put(kept.get(i));
        } catch (Exception ignored) {}
    }

    private void prependLog(JSONArray logs, String zh, String en, String sender, String level) {
        try {
            String todayStr = getLocalDateOffsetStr(0);
            JSONObject entry = new JSONObject();
            entry.put("date", todayStr);
            entry.put("ts", System.currentTimeMillis());
            entry.put("time", new SimpleDateFormat("HH:mm", Locale.US).format(new Date()));
            entry.put("zh", zh);
            entry.put("en", en);
            entry.put("sender", sender);
            entry.put("level", level);

            JSONArray updated = new JSONArray();
            updated.put(entry);
            for (int i = 0; i < logs.length(); i++) {
                updated.put(logs.get(i));
            }
            pruneLogsKeepTodayAndYesterday(updated);
            while (logs.length() > 0) logs.remove(0);
            for (int i = 0; i < updated.length(); i++) logs.put(updated.get(i));
        } catch (Exception ignored) {}
    }

    private String formatPlaceForSpeech(String rawName, String lang) {
        String s = String.valueOf(rawName);
        int pipeIdx = s.indexOf('|');
        String picked;
        if (pipeIdx >= 0) {
            picked = "en".equals(lang) ? s.substring(pipeIdx + 1).trim() : s.substring(0, pipeIdx).trim();
        } else {
            picked = s.trim();
        }
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < picked.length(); i++) {
            char c = picked.charAt(i);
            if (Character.isLetterOrDigit(c) || c == ' ' || (int) c == 39 || (int) c == 8217) {
                sb.append(c);
            }
        }
        String cleaned = sb.toString().trim();
        return cleaned.isEmpty() ? ("en".equals(lang) ? "Safe Zone" : "安全点") : cleaned;
    }

    private static double haversineMeters(double lat1, double lng1, double lat2, double lng2) {
        double R = 6371000.0;
        double dLat = Math.toRadians(lat2 - lat1);
        double dLng = Math.toRadians(lng2 - lng1);
        double a = Math.sin(dLat / 2.0) * Math.sin(dLat / 2.0)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
                * Math.sin(dLng / 2.0) * Math.sin(dLng / 2.0);
        return R * 2.0 * Math.atan2(Math.sqrt(a), Math.sqrt(1.0 - a));
    }

    private void checkGoodnightSchedule(SharedPreferences prefs) {
        try {
            Calendar cal = Calendar.getInstance();
            int hour = cal.get(Calendar.HOUR_OF_DAY);
            int minute = cal.get(Calendar.MINUTE);
            if (hour == 23 && minute == 0) {
                String todayStr = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
                String lastGoodnight = prefs.getString("lastGoodnightDate", "");
                if (!todayStr.equals(lastGoodnight)) {
                    prefs.edit().putString("lastGoodnightDate", todayStr).apply();
                    String lang = SweetVoiceHelper.resolveEffectiveLang(this);
                    boolean isEn = "en".equals(lang);
                    String msg = isEn
                            ? "Time to get some rest, goodnight, my sweetheart"
                            : "早点休息哦，晚安，我的宝贝";
                    SweetVoiceHelper.playGoodnightOrFallback(this, msg, lang);
                    sendNotification(
                        2300,
                        CHANNEL_SILENT,
                        isEn ? "🌙 SafeLink Goodnight (23:00)" : "🌙 守护星晚安提醒 (23:00)",
                        msg + " 💕",
                        "silent"
                    );
                }
            }
        } catch (Exception ignored) {}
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
        boolean isEn = "en".equals(SweetVoiceHelper.resolveEffectiveLang(this));

        if (root.has("sosEvent") && !root.isNull("sosEvent")) {
            JSONObject sos = root.getJSONObject("sosEvent");
            boolean active = sos.optBoolean("active", false);
            long sosId = sos.optLong("id", 0L);
            long lastSosId = prefs.getLong("lastNotifiedSosId", 0L);
            if (active && sosId > lastSosId) {
                editor.putLong("lastNotifiedSosId", sosId);
                changed = true;
                String t = sos.optString("time", "");
                sendNotification(
                    2001,
                    CHANNEL_SOS,
                    isEn ? "🚨 EMERGENCY! Daughter triggered SOS!" : "🚨 紧急！女儿触发了 SOS 求助！",
                    isEn ? ("Triggered at " + t + ". Tap to view live route!") : ("触发时间 " + t + "，点击立即查看实时定位与轨迹！"),
                    "sos"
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
                sendNotification(
                    2002,
                    CHANNEL_SOFT_BEEP,
                    isEn ? ("📩 Pause Location Request (" + mins + "m)") : ("📩 女儿申请暂时关闭定位 (" + mins + "分钟)"),
                    reason,
                    "alert"
                );
            }
        }

        if (root.has("logs") && !root.isNull("logs")) {
            JSONArray logs = root.getJSONArray("logs");
            if (logs.length() > 0) {
                JSONObject latest = logs.getJSONObject(0);
                String msgZh = latest.optString("zh", "");
                String msgEn = latest.optString("en", msgZh);
                String msgTime = latest.optString("time", "");
                String sender = latest.optString("sender", "daughter");
                String level = latest.optString("level", "silent");
                String logSig = msgTime + "|" + msgZh;
                String lastLogSig = prefs.getString("lastNotifiedLogSig", "");

                if (!lastLogSig.isEmpty() && !logSig.equals(lastLogSig) && "daughter".equals(sender) && !"sos".equals(level)) {
                    boolean isSilent = "silent".equals(level);
                    String titleStr = isEn
                            ? ((isSilent ? "🟢 Safe Zone Arrival (Silent · " : "🚶 Departure Alert (") + msgTime + ")")
                            : ((isSilent ? "🟢 安全点到达 (静音 · " : "🚶 离开安全点提醒 (") + msgTime + ")");
                    sendNotification(
                        (int) (System.currentTimeMillis() % 100000) + 3000,
                        isSilent ? CHANNEL_SILENT : CHANNEL_SOFT_BEEP,
                        titleStr,
                        isEn ? msgEn : msgZh,
                        isSilent ? "silent" : "alert"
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

    private void sendNotification(int id, String channelId, String title, String body, String mode) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
                this, id, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, channelId)
                : new Notification.Builder(this);

        builder.setContentTitle(title)
               .setContentText(body)
               .setSmallIcon("sos".equals(mode) ? android.R.drawable.ic_dialog_alert : android.R.drawable.ic_menu_mylocation)
               .setContentIntent(pi)
               .setAutoCancel(true);

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            if ("silent".equals(mode)) {
                builder.setPriority(Notification.PRIORITY_LOW);
                builder.setSound(null);
            } else if ("sos".equals(mode)) {
                builder.setPriority(Notification.PRIORITY_MAX);
                builder.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM));
                builder.setVibrate(new long[]{0, 400, 150, 400, 150, 600});
            } else {
                Uri softBeepUri = Uri.parse(ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + getPackageName() + "/" + R.raw.soft_beep);
                builder.setPriority(Notification.PRIORITY_HIGH);
                builder.setSound(softBeepUri);
                builder.setVibrate(new long[]{0, 120});
            }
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

            NotificationChannel silentChannel = new NotificationChannel(
                    CHANNEL_SILENT, "安全点到达通知（免打扰静音）", NotificationManager.IMPORTANCE_LOW);
            silentChannel.setSound(null, null);
            silentChannel.enableVibration(false);
            nm.createNotificationChannel(silentChannel);

            NotificationChannel softBeepChannel = new NotificationChannel(
                    CHANNEL_SOFT_BEEP, "离开安全点提醒（轻声单音 Beep）", NotificationManager.IMPORTANCE_HIGH);
            softBeepChannel.enableVibration(true);
            softBeepChannel.setVibrationPattern(new long[]{0, 120});
            Uri softBeepUri = Uri.parse(ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + getPackageName() + "/" + R.raw.soft_beep);
            AudioAttributes beepAttrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
            softBeepChannel.setSound(softBeepUri, beepAttrs);
            nm.createNotificationChannel(softBeepChannel);

            NotificationChannel sosChannel = new NotificationChannel(
                    CHANNEL_SOS, "紧急 SOS 警报（强铃声）", NotificationManager.IMPORTANCE_HIGH);
            sosChannel.enableVibration(true);
            sosChannel.setVibrationPattern(new long[]{0, 500, 200, 500, 200, 800});
            Uri alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (alarmSound == null) {
                alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            }
            AudioAttributes alarmAttrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
            sosChannel.setSound(alarmSound, alarmAttrs);
            nm.createNotificationChannel(sosChannel);
        }
    }

    @Override
    public void onDestroy() {
        running = false;
        stopNativeLocationUpdates();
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

// 4. MainActivity.java:
//    - Automatic runtime permission request (Location + Background Location + Notifications)
//    - Bridge methods to inspect permission status and open system "Allow all the time" / Battery settings
const mainActivityJava = `package com.safelink.family;

import android.Manifest;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final int REQ_CODE_PERMS = 7021;
    private static final int REQ_CODE_BG_LOC = 7022;
    private static final String[] GREETINGS_ZH = new String[] {
        "爸爸正在守护着你呢",
        "爸爸永远都是你最坚强的后盾"
    };
    private static final String[] GREETINGS_EN = new String[] {
        "Daddy is watching over you safely",
        "Daddy will always be your strongest shield"
    };

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                this.bridge.getWebView().addJavascriptInterface(new SafeLinkBridge(), "SafeLinkNative");
            }
        } catch (Exception ignored) {}
        requestAllNeededPermissions();
        startGuardServiceSafely();
        greetDaughterOnEnter();
    }

    @Override
    public void onResume() {
        super.onResume();
        startGuardServiceSafely();
        greetDaughterOnEnter();
    }

    private void requestAllNeededPermissions() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        SharedPreferences prefs = getSharedPreferences("SafeLinkPrefs", MODE_PRIVATE);
        String role = prefs.getString("role", "parent");

        List<String> needed = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS);
            }
        }
        if ("daughter".equals(role)) {
            if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.ACCESS_FINE_LOCATION);
            }
            if (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.ACCESS_COARSE_LOCATION);
            }
        }

        if (!needed.isEmpty()) {
            requestPermissions(needed.toArray(new String[0]), REQ_CODE_PERMS);
        } else if ("daughter".equals(role) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            if (checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.ACCESS_BACKGROUND_LOCATION}, REQ_CODE_BG_LOC);
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        startGuardServiceSafely();
        if (requestCode == REQ_CODE_PERMS && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            SharedPreferences prefs = getSharedPreferences("SafeLinkPrefs", MODE_PRIVATE);
            String role = prefs.getString("role", "parent");
            if ("daughter".equals(role)
                    && checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                    && checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.ACCESS_BACKGROUND_LOCATION}, REQ_CODE_BG_LOC);
            }
        }
    }

    private long lastGreetTime = 0L;
    private void greetDaughterOnEnter() {
        try {
            SharedPreferences prefs = getSharedPreferences("SafeLinkPrefs", MODE_PRIVATE);
            String role = prefs.getString("role", "parent");
            long now = System.currentTimeMillis();
            if ("daughter".equals(role) && (now - lastGreetTime > 6000)) {
                lastGreetTime = now;
                String lang = SweetVoiceHelper.resolveEffectiveLang(this);
                String[] pool = "en".equals(lang) ? GREETINGS_EN : GREETINGS_ZH;
                String line = pool[new Random().nextInt(pool.length)];
                new Handler(Looper.getMainLooper()).postDelayed(() -> {
                    SweetVoiceHelper.playWelcomeOrFallback(MainActivity.this, line, lang);
                }, 450);
            }
        } catch (Exception ignored) {}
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
        public void syncConfig(String role, String familyCode, String firebaseUrl, String lang) {
            try {
                SharedPreferences prefs = getSharedPreferences("SafeLinkPrefs", MODE_PRIVATE);
                String prevRole = prefs.getString("role", "parent");
                prefs.edit()
                     .putString("role", role)
                     .putString("familyCode", familyCode)
                     .putString("firebaseUrl", firebaseUrl)
                     .putString("lang", lang)
                     .apply();
                if ("daughter".equals(role)) {
                    runOnUiThread(() -> requestAllNeededPermissions());
                }
                startGuardServiceSafely();
                if ("daughter".equals(role) && !"daughter".equals(prevRole)) {
                    greetDaughterOnEnter();
                }
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public String getLocationPermissionStatus() {
            try {
                boolean fg = Build.VERSION.SDK_INT < Build.VERSION_CODES.M
                        || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                        || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
                boolean bg = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                        || checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED;
                boolean batteryOk = true;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                    if (pm != null) {
                        batteryOk = pm.isIgnoringBatteryOptimizations(getPackageName());
                    }
                }
                JSONObject obj = new JSONObject();
                obj.put("fg", fg);
                obj.put("bg", bg);
                obj.put("batteryOk", batteryOk);
                return obj.toString();
            } catch (Exception e) {
                char q = (char) 34; return "{" + q + "fg" + q + ":false," + q + "bg" + q + ":false," + q + "batteryOk" + q + ":false}";
            }
        }

        @JavascriptInterface
        public void requestBackgroundLocation() {
            runOnUiThread(() -> {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                            && checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                        requestAllNeededPermissions();
                        return;
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                            && checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                        requestPermissions(new String[]{Manifest.permission.ACCESS_BACKGROUND_LOCATION}, REQ_CODE_BG_LOC);
                        return;
                    }
                    Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                    intent.setData(Uri.fromParts("package", getPackageName(), null));
                    startActivity(intent);
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void requestIgnoreBatteryOptimization() {
            runOnUiThread(() -> {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                        intent.setData(Uri.parse("package:" + getPackageName()));
                        startActivity(intent);
                    }
                } catch (Exception e) {
                    try {
                        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        intent.setData(Uri.fromParts("package", getPackageName(), null));
                        startActivity(intent);
                    } catch (Exception ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void playWelcomeVoice(String fallbackText, String lang) {
            try {
                SweetVoiceHelper.playWelcomeOrFallback(MainActivity.this, fallbackText, lang);
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void speakSweetVoice(String text, String lang) {
            try {
                SweetVoiceHelper.speakSweetGirlVoice(MainActivity.this, text, lang);
            } catch (Exception ignored) {}
        }
    }
}
`;

fs.writeFileSync(path.join(javaPkgDir, 'MainActivity.java'), mainActivityJava, 'utf8');
console.log('v7.2 native background GPS tracking + PATCH sync + permission helper configured successfully.');
