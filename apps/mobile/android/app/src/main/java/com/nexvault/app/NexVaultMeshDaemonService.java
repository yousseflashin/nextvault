package com.nexvault.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.widget.RemoteViews;
import androidx.core.app.NotificationCompat;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Always-on Foreground Service daemon (similar to Bitdefender's protection shield)
 * that keeps NextVault's encrypted P2P mesh sync & relay presence alive in the background
 * even when MainActivity / WebView is backgrounded or swiped closed from Recents.
 *
 * Uses START_NOT_STICKY so OS Force-Stop or explicit Stop Daemon / Lock Vault cleanly terminates it.
 */
public class NexVaultMeshDaemonService extends Service {
    public static final String CHANNEL_ID = "nexvault_mesh_daemon_v2";
    public static final int NOTIFICATION_ID = 46123;

    public static final String PREFS_NAME = "nexvault_mesh_daemon_prefs";
    private static final String KEY_RELAY_URL = "relay_url";
    private static final String KEY_TOKEN_JSON = "token_json";
    private static final String KEY_DEVICE_ID = "device_id";
    private static final String KEY_PUBLIC_KEY = "public_key";
    private static final String KEY_DEVICE_NAME = "device_name";
    private static final String KEY_PENDING_SIGNALS = "pending_signals";

    public static final String ACTION_START = "com.nexvault.app.daemon.START";
    public static final String ACTION_SYNC_NOW = "com.nexvault.app.daemon.SYNC_NOW";
    public static final String ACTION_STOP_FROM_NOTIF = "com.nexvault.app.daemon.STOP_FROM_NOTIF";
    public static final String ACTION_NOTIFICATION_DISMISSED = "com.nexvault.app.daemon.NOTIFICATION_DISMISSED";

    public static final String BROADCAST_SYNC_REQUESTED = "com.nexvault.app.BROADCAST_DAEMON_SYNC";
    public static final String BROADCAST_DAEMON_STOPPED_BY_USER = "com.nexvault.app.BROADCAST_DAEMON_STOPPED_BY_USER";
    public static final String BROADCAST_APP_FOREGROUND = "com.nexvault.app.BROADCAST_DAEMON_FOREGROUND";

    public static final String EXTRA_PEER_COUNT = "peerCount";
    public static final String EXTRA_RELAY_CONNECTED = "relayConnected";
    public static final String EXTRA_STATUS_TEXT = "statusText";

    public static final String SLOGAN = "Zero-Knowledge. Always in Sync. Nowhere in the Cloud.";

    private static final Object QUEUE_LOCK = new Object();

    private static volatile boolean running = false;
    private static volatile boolean appInForeground = false;
    private static volatile int currentPeerCount = 0;
    private static volatile boolean currentRelayConnected = false;
    private static volatile String currentStatusText = "";
    private static volatile NexVaultMeshDaemonService activeInstance = null;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Set<String> nativeOnlinePeers = new HashSet<>();
    private volatile NativeRelayWebSocket nativeSocket = null;
    private volatile boolean nativeRelayWanted = false;
    private int reconnectAttempt = 0;

    private final Runnable reconnectRunnable = new Runnable() {
        @Override
        public void run() {
            if (running && nativeRelayWanted && !appInForeground) {
                connectNativeRelayNow();
            }
        }
    };

    private final Runnable parkAfterForegroundRunnable = new Runnable() {
        @Override
        public void run() {
            if (appInForeground) {
                disconnectNativeRelay(false);
            }
        }
    };

    public static boolean isRunning() {
        return running;
    }

    public static boolean isAppInForeground() {
        return appInForeground;
    }

    public static int getCurrentPeerCount() {
        return currentPeerCount;
    }

    public static boolean isRelayConnected() {
        return currentRelayConnected;
    }

    public static void saveRelayConfig(Context context, String relayUrl, String tokenJson, String deviceId, String publicKey, String deviceName) {
        if (context == null) return;
        SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        prefs.edit()
            .putString(KEY_RELAY_URL, relayUrl != null ? relayUrl.trim() : "")
            .putString(KEY_TOKEN_JSON, tokenJson != null ? tokenJson : "")
            .putString(KEY_DEVICE_ID, deviceId != null ? deviceId : "")
            .putString(KEY_PUBLIC_KEY, publicKey != null ? publicKey : "")
            .putString(KEY_DEVICE_NAME, (deviceName != null && !deviceName.isEmpty()) ? deviceName : "NexVault Mobile (Android)")
            .apply();
    }

    public static void clearRelayConfig(Context context) {
        if (context == null) return;
        SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        prefs.edit()
            .remove(KEY_RELAY_URL)
            .remove(KEY_TOKEN_JSON)
            .remove(KEY_DEVICE_ID)
            .remove(KEY_PUBLIC_KEY)
            .remove(KEY_DEVICE_NAME)
            .remove(KEY_PENDING_SIGNALS)
            .apply();
        NexVaultMeshDaemonService svc = activeInstance;
        if (svc != null) {
            svc.disconnectNativeRelay(true);
        }
    }

    public static void enqueuePendingSignal(Context context, String from, JSONObject payload) {
        if (context == null || payload == null) return;
        synchronized (QUEUE_LOCK) {
            try {
                SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                String raw = prefs.getString(KEY_PENDING_SIGNALS, "[]");
                JSONArray arr = new JSONArray(raw);
                JSONObject item = new JSONObject();
                item.put("from", from != null ? from : "");
                item.put("payload", payload);
                item.put("receivedAt", System.currentTimeMillis());
                arr.put(item);
                // Keep most recent 40 encrypted signals to cap storage
                while (arr.length() > 40) {
                    arr.remove(0);
                }
                prefs.edit().putString(KEY_PENDING_SIGNALS, arr.toString()).apply();
            } catch (Exception ignored) {}
        }
    }

    public static String drainPendingSignalsJson(Context context) {
        if (context == null) return "[]";
        synchronized (QUEUE_LOCK) {
            try {
                SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                String raw = prefs.getString(KEY_PENDING_SIGNALS, "[]");
                prefs.edit().putString(KEY_PENDING_SIGNALS, "[]").apply();
                return (raw != null && !raw.isEmpty()) ? raw : "[]";
            } catch (Exception ignored) {
                return "[]";
            }
        }
    }

    public static void setAppForeground(Context context, boolean inForeground) {
        appInForeground = inForeground;
        NexVaultMeshDaemonService svc = activeInstance;
        if (inForeground) {
            if (svc != null) {
                svc.onForegroundEntered();
            }
            if (context != null) {
                Intent broadcast = new Intent(BROADCAST_APP_FOREGROUND);
                broadcast.setPackage(context.getPackageName());
                context.sendBroadcast(broadcast);
            }
        } else {
            if (svc != null && running) {
                svc.onBackgroundEntered();
            }
        }
    }

    public static void releaseNativeSocketForForeground() {
        NexVaultMeshDaemonService svc = activeInstance;
        if (svc != null) {
            svc.disconnectNativeRelay(false);
        }
    }

    public static void repostNotificationIfRunning(Context context) {
        if (!running || context == null) return;
        updateNotificationIfRunning(context, currentPeerCount, currentRelayConnected, currentStatusText);
    }

    public static void updateNotificationIfRunning(Context context, int peerCount, boolean relayConnected, String statusText) {
        currentPeerCount = Math.max(0, peerCount);
        currentRelayConnected = relayConnected;
        currentStatusText = statusText != null ? statusText : "";
        if (!running || context == null) return;
        try {
            ensureNotificationChannel(context);
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(NOTIFICATION_ID, buildNotification(context, currentPeerCount, currentRelayConnected, currentStatusText));
            }
        } catch (Exception ignored) {}
    }

    public static void stopQuietly(Context context) {
        running = false;
        NexVaultMeshDaemonService svc = activeInstance;
        if (svc != null) {
            try {
                svc.disconnectNativeRelay(true);
                svc.stopForegroundCompat();
                svc.stopSelf();
            } catch (Exception ignored) {}
        }
        if (context != null) {
            try {
                context.stopService(new Intent(context, NexVaultMeshDaemonService.class));
            } catch (Exception ignored) {}
            try {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.cancel(NOTIFICATION_ID);
            } catch (Exception ignored) {}
        }
    }

    private void onBackgroundEntered() {
        mainHandler.removeCallbacks(parkAfterForegroundRunnable);
        nativeRelayWanted = true;
        reconnectAttempt = 0;
        connectNativeRelayNow();
    }

    private void onForegroundEntered() {
        // Keep the native socket alive until WebView actually unlocks & calls claimForegroundSocket()
        // (or the relay hands the deviceId slot over via "Device connected elsewhere"),
        // so there is zero disconnect blink while the user is unlocking the app.
        nativeRelayWanted = false;
        mainHandler.removeCallbacks(reconnectRunnable);
        mainHandler.removeCallbacks(parkAfterForegroundRunnable);
    }

    private void disconnectNativeRelay(boolean clearWanted) {
        if (clearWanted) {
            nativeRelayWanted = false;
        }
        mainHandler.removeCallbacks(reconnectRunnable);
        mainHandler.removeCallbacks(parkAfterForegroundRunnable);
        NativeRelayWebSocket ws = nativeSocket;
        nativeSocket = null;
        if (ws != null) {
            try { ws.close(); } catch (Exception ignored) {}
        }
    }

    private void connectNativeRelayNow() {
        if (!running || appInForeground || !nativeRelayWanted) return;
        if (nativeSocket != null && nativeSocket.isOpen()) return;

        SharedPreferences prefs = getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        final String relayUrl = prefs.getString(KEY_RELAY_URL, "");
        final String tokenJson = prefs.getString(KEY_TOKEN_JSON, "");
        final String deviceId = prefs.getString(KEY_DEVICE_ID, "");
        final String publicKey = prefs.getString(KEY_PUBLIC_KEY, "");
        final String deviceName = prefs.getString(KEY_DEVICE_NAME, "NexVault Mobile (Android)");

        if (relayUrl == null || relayUrl.isEmpty() || tokenJson == null || tokenJson.isEmpty() || deviceId == null || deviceId.isEmpty()) {
            return;
        }

        NativeRelayWebSocket ws = new NativeRelayWebSocket(relayUrl, new NativeRelayWebSocket.Listener() {
            @Override
            public void onOpen() {
                reconnectAttempt = 0;
                try {
                    JSONObject auth = new JSONObject();
                    auth.put("type", "device-auth");
                    auth.put("token", new JSONObject(tokenJson));
                    auth.put("deviceId", deviceId);
                    auth.put("publicKey", publicKey);
                    auth.put("deviceName", deviceName);
                    NativeRelayWebSocket cur = nativeSocket;
                    if (cur != null) {
                        cur.sendText(auth.toString());
                    }
                    currentRelayConnected = true;
                    updateNotificationIfRunning(
                        NexVaultMeshDaemonService.this,
                        nativeOnlinePeers.size(),
                        true,
                        ""
                    );
                } catch (Exception ignored) {}
            }

            @Override
            public void onMessage(String text) {
                handleNativeRelayMessage(text, deviceId, deviceName);
            }

            @Override
            public void onClosed(int code, String reason) {
                if (nativeSocket != null && !nativeSocket.isOpen()) {
                    nativeSocket = null;
                }
                // If WebView took over in foreground ("Device connected elsewhere"), do not reconnect!
                if (appInForeground || !running || !nativeRelayWanted) {
                    return;
                }
                if (code == 1008 && reason != null && reason.contains("connected elsewhere")) {
                    return;
                }
                nativeOnlinePeers.clear();
                currentRelayConnected = false;
                updateNotificationIfRunning(
                    NexVaultMeshDaemonService.this,
                    0,
                    false,
                    "● Reconnecting to encrypted mesh..."
                );
                scheduleNativeReconnect();
            }

            @Override
            public void onError(String message) {
                // onClosed will schedule reconnect cleanly
            }
        });

        nativeSocket = ws;
        ws.connect();
    }

    private void scheduleNativeReconnect() {
        if (!running || appInForeground || !nativeRelayWanted) return;
        mainHandler.removeCallbacks(reconnectRunnable);
        long delayMs = Math.min(10000L, 2500L + (long) reconnectAttempt * 2000L);
        reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
        mainHandler.postDelayed(reconnectRunnable, delayMs);
    }

    private void handleNativeRelayMessage(String rawText, String myDeviceId, String myDeviceName) {
        try {
            JSONObject msg = new JSONObject(rawText);
            String type = msg.optString("type", "");

            if ("peer-list".equals(type)) {
                nativeOnlinePeers.clear();
                JSONArray peers = msg.optJSONArray("peers");
                if (peers != null) {
                    for (int i = 0; i < peers.length(); i++) {
                        JSONObject p = peers.optJSONObject(i);
                        if (p != null) {
                            String pid = p.optString("deviceId", "");
                            if (!pid.isEmpty() && !pid.equals(myDeviceId)) {
                                nativeOnlinePeers.add(pid);
                            }
                        }
                    }
                }
                currentRelayConnected = true;
                updateNotificationIfRunning(this, nativeOnlinePeers.size(), true, "");
            } else if ("peer-joined".equals(type)) {
                JSONObject peer = msg.optJSONObject("peer");
                if (peer != null) {
                    String pid = peer.optString("deviceId", "");
                    if (!pid.isEmpty() && !pid.equals(myDeviceId)) {
                        nativeOnlinePeers.add(pid);
                    }
                }
                currentRelayConnected = true;
                updateNotificationIfRunning(this, nativeOnlinePeers.size(), true, "");
            } else if ("peer-left".equals(type)) {
                String leftId = msg.optString("deviceId", "");
                if (!leftId.isEmpty()) {
                    nativeOnlinePeers.remove(leftId);
                }
                updateNotificationIfRunning(this, nativeOnlinePeers.size(), currentRelayConnected, "");
            } else if ("signal".equals(type)) {
                String from = msg.optString("from", "");
                JSONObject payload = msg.optJSONObject("payload");
                if (payload == null || from.isEmpty()) return;

                String payloadType = payload.optString("type", "");
                if ("mesh-ping".equals(payloadType)) {
                    // Respond immediately with real mesh-pong so Desktop sees live RTT even while Mobile UI is closed!
                    JSONObject pongPayload = new JSONObject();
                    pongPayload.put("type", "mesh-pong");
                    pongPayload.put("pingId", payload.optString("pingId", ""));
                    pongPayload.put("fromDeviceId", myDeviceId);
                    pongPayload.put("deviceName", myDeviceName);
                    pongPayload.put("timestamp", System.currentTimeMillis());

                    JSONObject envelope = new JSONObject();
                    envelope.put("type", "signal");
                    envelope.put("to", from);
                    envelope.put("payload", pongPayload);

                    NativeRelayWebSocket cur = nativeSocket;
                    if (cur != null) {
                        cur.sendText(envelope.toString());
                    }
                } else if ("encrypted".equals(payloadType)) {
                    // Persist end-to-end encrypted sync payload safely until app UI opens & decrypts it
                    enqueuePendingSignal(this, from, payload);
                    updateNotificationIfRunning(
                        this,
                        Math.max(1, nativeOnlinePeers.size()),
                        true,
                        "● Encrypted vault update queued · Open to apply"
                    );
                }
            }
        } catch (Exception ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
        ensureNotificationChannel(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        activeInstance = this;
        ensureNotificationChannel(this);

        if (intent != null) {
            if (intent.hasExtra(EXTRA_PEER_COUNT)) {
                currentPeerCount = Math.max(0, intent.getIntExtra(EXTRA_PEER_COUNT, 0));
            }
            if (intent.hasExtra(EXTRA_RELAY_CONNECTED)) {
                currentRelayConnected = intent.getBooleanExtra(EXTRA_RELAY_CONNECTED, false);
            }
            if (intent.hasExtra(EXTRA_STATUS_TEXT)) {
                String txt = intent.getStringExtra(EXTRA_STATUS_TEXT);
                currentStatusText = txt != null ? txt : "";
            }
        }

        Notification notification = buildNotification(this, currentPeerCount, currentRelayConnected, currentStatusText);

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
            running = true;
        } catch (Exception primaryErr) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
                } else {
                    startForeground(NOTIFICATION_ID, notification);
                }
                running = true;
            } catch (Exception fallbackErr) {
                running = false;
                stopSelf();
            }
        }

        if (running && !appInForeground) {
            onBackgroundEntered();
        }

        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // User swiped NextVault away from Recents (normal close): keep daemon & native relay alive!
        if (running) {
            appInForeground = false;
            onBackgroundEntered();
        }
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        disconnectNativeRelay(true);
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
    }

    public static void ensureNotificationChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            NotificationChannel existing = nm.getNotificationChannel(CHANNEL_ID);
            if (existing == null) {
                NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "NextVault Mesh Sync Daemon",
                    NotificationManager.IMPORTANCE_DEFAULT
                );
                channel.setDescription("Keeps encrypted peer-to-peer vault synchronization active in the background.");
                channel.setSound(null, null);
                channel.enableLights(false);
                channel.enableVibration(false);
                channel.setShowBadge(false);
                channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(channel);
            }
        }
    }

    public static Notification buildNotification(Context context, int peerCount, boolean relayConnected, String customStatus) {
        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT |
            (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent contentIntent = PendingIntent.getActivity(context, 100, openIntent, pendingFlags);

        Intent syncIntent = new Intent(context, MeshDaemonActionReceiver.class);
        syncIntent.setAction(ACTION_SYNC_NOW);
        PendingIntent syncPending = PendingIntent.getBroadcast(context, 101, syncIntent, pendingFlags);

        Intent stopIntent = new Intent(context, MeshDaemonActionReceiver.class);
        stopIntent.setAction(ACTION_STOP_FROM_NOTIF);
        PendingIntent stopPending = PendingIntent.getBroadcast(context, 102, stopIntent, pendingFlags);

        Intent dismissIntent = new Intent(context, MeshDaemonActionReceiver.class);
        dismissIntent.setAction(ACTION_NOTIFICATION_DISMISSED);
        PendingIntent dismissPending = PendingIntent.getBroadcast(context, 103, dismissIntent, pendingFlags);

        String badgeText;
        int badgeDrawable;
        int badgeTextColor;
        String liveStatus;

        if (relayConnected && peerCount > 0) {
            badgeText = "LIVE · " + peerCount + " PEER" + (peerCount == 1 ? "" : "S");
            badgeDrawable = R.drawable.notif_live_badge;
            badgeTextColor = Color.parseColor("#34D399");
            liveStatus = (customStatus != null && !customStatus.isEmpty())
                ? customStatus
                : ("● Watching your mesh · " + peerCount + " peer" + (peerCount == 1 ? "" : "s") + " synced live");
        } else if (relayConnected) {
            badgeText = "ACTIVE";
            badgeDrawable = R.drawable.notif_live_badge;
            badgeTextColor = Color.parseColor("#34D399");
            liveStatus = (customStatus != null && !customStatus.isEmpty())
                ? customStatus
                : "● Always-on sync active · Listening for your devices";
        } else {
            badgeText = "SHIELD ON";
            badgeDrawable = R.drawable.notif_standby_badge;
            badgeTextColor = Color.parseColor("#34D399");
            liveStatus = (customStatus != null && !customStatus.isEmpty())
                ? customStatus
                : "● Sync daemon active · Waiting to reconnect to mesh";
        }

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_nexvault_daemon_notif)
            .setColor(Color.parseColor("#10B981"))
            .setContentTitle("NextVault Mesh Sync · " + badgeText)
            .setContentText("“" + SLOGAN + "” — " + liveStatus)
            .setContentIntent(contentIntent)
            .setDeleteIntent(dismissPending)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(0, "Sync Now", syncPending)
            .addAction(0, "Stop Daemon", stopPending);

        try {
            RemoteViews compactView = new RemoteViews(context.getPackageName(), R.layout.notification_mesh_daemon);
            compactView.setTextViewText(R.id.notif_badge, badgeText);
            compactView.setInt(R.id.notif_badge, "setBackgroundResource", badgeDrawable);
            compactView.setTextColor(R.id.notif_badge, badgeTextColor);
            compactView.setTextViewText(R.id.notif_slogan, SLOGAN);
            compactView.setTextViewText(R.id.notif_status, liveStatus);

            RemoteViews expandedView = new RemoteViews(context.getPackageName(), R.layout.notification_mesh_daemon_expanded);
            expandedView.setTextViewText(R.id.notif_big_badge, badgeText);
            expandedView.setInt(R.id.notif_big_badge, "setBackgroundResource", badgeDrawable);
            expandedView.setTextColor(R.id.notif_big_badge, badgeTextColor);
            expandedView.setTextViewText(R.id.notif_big_slogan, "“" + SLOGAN + "”");
            expandedView.setTextViewText(R.id.notif_big_status, liveStatus);

            builder
                .setStyle(new NotificationCompat.DecoratedCustomViewStyle())
                .setCustomContentView(compactView)
                .setCustomBigContentView(expandedView);
        } catch (Exception ignored) {
            builder.setStyle(new NotificationCompat.BigTextStyle()
                .setBigContentTitle("NextVault Mesh Sync · " + badgeText)
                .bigText("“" + SLOGAN + "”\n" + liveStatus));
        }

        Notification notif = builder.build();
        notif.flags |= Notification.FLAG_ONGOING_EVENT | Notification.FLAG_NO_CLEAR;
        return notif;
    }
}
