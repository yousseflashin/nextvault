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
 * Foreground Service daemon that keeps NextVault's encrypted P2P mesh sync
 * alive while the app is closed normally into the background.
 * Uses START_NOT_STICKY so OS force-stop or system kill cleanly terminates it.
 */
public class NexVaultMeshDaemonService extends Service {
    public static final String CHANNEL_ID = "nexvault_mesh_daemon_v1";
    public static final int NOTIFICATION_ID = 46123;

    public static final String ACTION_START = "com.nexvault.app.daemon.START";
    public static final String ACTION_UPDATE = "com.nexvault.app.daemon.UPDATE";
    public static final String ACTION_SYNC_NOW = "com.nexvault.app.daemon.SYNC_NOW";
    public static final String ACTION_STOP = "com.nexvault.app.daemon.STOP";

    public static final String BROADCAST_SYNC_REQUESTED = "com.nexvault.app.BROADCAST_DAEMON_SYNC";
    public static final String BROADCAST_DAEMON_STOPPED = "com.nexvault.app.BROADCAST_DAEMON_STOPPED";

    public static final String EXTRA_PEER_COUNT = "peerCount";
    public static final String EXTRA_RELAY_CONNECTED = "relayConnected";
    public static final String EXTRA_STATUS_TEXT = "statusText";

    public static final String SLOGAN = "Zero-Knowledge. Always in Sync. Nowhere in the Cloud.";

    private static volatile boolean running = false;
    private static volatile int currentPeerCount = 0;
    private static volatile boolean currentRelayConnected = false;
    private static volatile String currentStatusText = "";

    public static boolean isRunning() {
        return running;
    }

    public static int getCurrentPeerCount() {
        return currentPeerCount;
    }

    public static boolean isRelayConnected() {
        return currentRelayConnected;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;

        if (ACTION_STOP.equals(action)) {
            running = false;
            sendLocalBroadcast(BROADCAST_DAEMON_STOPPED);
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_SYNC_NOW.equals(action)) {
            sendLocalBroadcast(BROADCAST_SYNC_REQUESTED);
            if (running) {
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.notify(NOTIFICATION_ID, buildNotification(
                        currentPeerCount,
                        currentRelayConnected,
                        "Syncing encrypted mesh peers..."
                    ));
                }
            }
            return START_NOT_STICKY;
        }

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

        Notification notification = buildNotification(currentPeerCount, currentRelayConnected, currentStatusText);

        if (!running || ACTION_START.equals(action)) {
            running = true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } else {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(NOTIFICATION_ID, notification);
            }
        }

        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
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

    private void sendLocalBroadcast(String action) {
        Intent broadcast = new Intent(action);
        broadcast.setPackage(getPackageName());
        sendBroadcast(broadcast);
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            NotificationChannel existing = nm.getNotificationChannel(CHANNEL_ID);
            if (existing == null) {
                NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "NextVault Mesh Sync Daemon",
                    NotificationManager.IMPORTANCE_LOW
                );
                channel.setDescription("Keeps encrypted peer-to-peer vault synchronization active in the background.");
                channel.setShowBadge(false);
                channel.enableLights(false);
                channel.enableVibration(false);
                channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification(int peerCount, boolean relayConnected, String customStatus) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT |
            (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent contentIntent = PendingIntent.getActivity(this, 100, openIntent, pendingFlags);

        Intent syncIntent = new Intent(this, NexVaultMeshDaemonService.class);
        syncIntent.setAction(ACTION_SYNC_NOW);
        PendingIntent syncPending = PendingIntent.getService(this, 101, syncIntent, pendingFlags);

        Intent stopIntent = new Intent(this, NexVaultMeshDaemonService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(this, 102, stopIntent, pendingFlags);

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
                : ("● " + peerCount + " peer" + (peerCount == 1 ? "" : "s") + " online · X25519 Encrypted Tunnel");
        } else if (relayConnected) {
            badgeText = "MESH LIVE";
            badgeDrawable = R.drawable.notif_live_badge;
            badgeTextColor = Color.parseColor("#34D399");
            liveStatus = (customStatus != null && !customStatus.isEmpty())
                ? customStatus
                : "● Listening for mesh peers · Ready to sync";
        } else {
            badgeText = "STANDBY";
            badgeDrawable = R.drawable.notif_standby_badge;
            badgeTextColor = Color.parseColor("#94A3B8");
            liveStatus = (customStatus != null && !customStatus.isEmpty())
                ? customStatus
                : "○ Waiting for relay · Local enclave ready";
        }

        RemoteViews compactView = new RemoteViews(getPackageName(), R.layout.notification_mesh_daemon);
        compactView.setTextViewText(R.id.notif_badge, badgeText);
        compactView.setInt(R.id.notif_badge, "setBackgroundResource", badgeDrawable);
        compactView.setTextColor(R.id.notif_badge, badgeTextColor);
        compactView.setTextViewText(R.id.notif_slogan, SLOGAN);
        compactView.setTextViewText(R.id.notif_status, liveStatus);

        RemoteViews expandedView = new RemoteViews(getPackageName(), R.layout.notification_mesh_daemon_expanded);
        expandedView.setTextViewText(R.id.notif_big_badge, badgeText);
        expandedView.setInt(R.id.notif_big_badge, "setBackgroundResource", badgeDrawable);
        expandedView.setTextColor(R.id.notif_big_badge, badgeTextColor);
        expandedView.setTextViewText(R.id.notif_big_slogan, "“" + SLOGAN + "”");
        expandedView.setTextViewText(R.id.notif_big_status, liveStatus);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_nexvault_daemon_notif)
            .setColor(Color.parseColor("#10B981"))
            .setColorized(true)
            .setContentTitle("NextVault Mesh Daemon")
            .setContentText(SLOGAN)
            .setStyle(new NotificationCompat.DecoratedCustomViewStyle())
            .setCustomContentView(compactView)
            .setCustomBigContentView(expandedView)
            .setContentIntent(contentIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(0, "Sync Now", syncPending)
            .addAction(0, "Stop Daemon", stopPending)
            .build();
    }
}
