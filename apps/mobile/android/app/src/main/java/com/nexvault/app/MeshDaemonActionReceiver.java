package com.nexvault.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Handles notification action taps (Sync Now / Stop Daemon) safely via PendingIntent.getBroadcast
 * so actions work reliably even when the app is in the background on Android 12-16.
 */
public class MeshDaemonActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null || intent.getAction() == null) return;
        String action = intent.getAction();

        if (NexVaultMeshDaemonService.ACTION_SYNC_NOW.equals(action)) {
            NexVaultMeshDaemonService.updateNotificationIfRunning(
                context,
                NexVaultMeshDaemonService.getCurrentPeerCount(),
                NexVaultMeshDaemonService.isRelayConnected(),
                "● Syncing encrypted mesh peers..."
            );
            Intent broadcast = new Intent(NexVaultMeshDaemonService.BROADCAST_SYNC_REQUESTED);
            broadcast.setPackage(context.getPackageName());
            context.sendBroadcast(broadcast);
        } else if (NexVaultMeshDaemonService.ACTION_STOP_FROM_NOTIF.equals(action)) {
            NexVaultMeshDaemonService.stopQuietly(context);
            Intent broadcast = new Intent(NexVaultMeshDaemonService.BROADCAST_DAEMON_STOPPED_BY_USER);
            broadcast.setPackage(context.getPackageName());
            context.sendBroadcast(broadcast);
        } else if (NexVaultMeshDaemonService.ACTION_NOTIFICATION_DISMISSED.equals(action)) {
            // Android 14+ allows swiping ongoing notifications; immediately restore it while daemon is active
            NexVaultMeshDaemonService.repostNotificationIfRunning(context);
        }
    }
}
