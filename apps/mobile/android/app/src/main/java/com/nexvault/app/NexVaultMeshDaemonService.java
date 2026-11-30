package com.nexvault.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.os.Build;
import android.os.IBinder;
import android.widget.RemoteViews;
import androidx.core.app.NotificationCompat;

/**
 * Always-on Foreground Service daemon (similar to antivirus/sync protection shields)
 * that keeps NextVault's encrypted P2P mesh sync alive in the notification panel
 * while the user leaves the app normally.
 * Uses START_NOT_STICKY so OS Force-Stop or explicit Quit cleanly terminates it.
 */
public class NexVaultMeshDaemonService extends Service {
    public static final String CHANNEL_ID = "nexvault_mesh_daemon_v2";
    public static final int NOTIFICATION_ID = 46123;

    public static final String ACTION_START = "com.nexvault.app.daemon.START";
    public static final String ACTION_SYNC_NOW = "com.nexvault.app.daemon.SYNC_NOW";
    public static final String ACTION_STOP_FROM_NOTIF = "com.nexvault.app.daemon.STOP_FROM_NOTIF";

    public static final String BROADCAST_SYNC_REQUESTED = "com.nexvault.app.BROADCAST_DAEMON_SYNC";
    public static final String BROADCAST_DAEMON_STOPPED_BY_USER = "com.nexvault.app.BROADCAST_DAEMON_STOPPED_BY_USER";

    public static final String EXTRA_PEER_COUNT = "peerCount";
    public static final String EXTRA_RELAY_CONNECTED = "relayConnected";
    public static final String EXTRA_STATUS_TEXT = "statusText";

    public static final String SLOGAN = "Zero-Knowledge. Always in Sync. Nowhere in the Cloud.";

    private static volatile boolean running = false;
    private static volatile int currentPeerCount = 0;
    private static volatile boolean currentRelayConnected = false;
    private static volatile String currentStatusText = "";
    private static volatile NexVaultMeshDaemonService activeInstance = null;

    public static boolean isRunning() {
        return running;
    }

    public static int getCurrentPeerCount() {
        return currentPeerCount;
    }

    public static boolean isRelayConnected() {
        return currentRelayConnected;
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
            // Fallback to dataSync or plain startForeground if specialUse is restricted on a specific ROM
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

        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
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
                // IMPORTANCE_DEFAULT with sound=null & vibration=false keeps the shield visible
                // in the status bar and main notification panel (like Bitdefender), completely silent.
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
            // Safe fallback to native BigTextStyle if any OEM restricts RemoteViews
            builder.setStyle(new NotificationCompat.BigTextStyle()
                .setBigContentTitle("NextVault Mesh Sync · " + badgeText)
                .bigText("“" + SLOGAN + "”\n" + liveStatus));
        }

        Notification notif = builder.build();
        notif.flags |= Notification.FLAG_ONGOING_EVENT | Notification.FLAG_NO_CLEAR;
        return notif;
    }
}
