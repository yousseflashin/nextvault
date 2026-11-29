package com.nexvault.app;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "MeshDaemon",
    permissions = {
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class MeshDaemonPlugin extends Plugin {
    private BroadcastReceiver daemonReceiver;

    @Override
    public void load() {
        super.load();
        registerDaemonReceiver();
    }

    @Override
    protected void handleOnDestroy() {
        unregisterDaemonReceiver();
        super.handleOnDestroy();
    }

    private void registerDaemonReceiver() {
        if (daemonReceiver != null) return;
        daemonReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent == null || intent.getAction() == null) return;
                if (NexVaultMeshDaemonService.BROADCAST_SYNC_REQUESTED.equals(intent.getAction())) {
                    JSObject payload = new JSObject();
                    payload.put("timestamp", System.currentTimeMillis());
                    notifyListeners("syncRequested", payload);
                } else if (NexVaultMeshDaemonService.BROADCAST_DAEMON_STOPPED.equals(intent.getAction())) {
                    JSObject payload = new JSObject();
                    payload.put("running", false);
                    notifyListeners("daemonStopped", payload);
                }
            }
        };

        IntentFilter filter = new IntentFilter();
        filter.addAction(NexVaultMeshDaemonService.BROADCAST_SYNC_REQUESTED);
        filter.addAction(NexVaultMeshDaemonService.BROADCAST_DAEMON_STOPPED);
        ContextCompat.registerReceiver(
            getContext(),
            daemonReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    private void unregisterDaemonReceiver() {
        if (daemonReceiver != null) {
            try {
                getContext().unregisterReceiver(daemonReceiver);
            } catch (Exception ignored) {}
            daemonReceiver = null;
        }
    }

    private boolean hasNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return true;
        }
        return ContextCompat.checkSelfPermission(
            getContext(),
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || hasNotificationPermission()) {
            JSObject res = new JSObject();
            res.put("granted", true);
            call.resolve(res);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsPermsCallback");
    }

    @PermissionCallback
    private void notificationsPermsCallback(PluginCall call) {
        JSObject res = new JSObject();
        res.put("granted", getPermissionState("notifications") == PermissionState.GRANTED || hasNotificationPermission());
        call.resolve(res);
    }

    @PluginMethod
    public void startDaemon(PluginCall call) {
        int peerCount = call.getInt("peerCount", 0);
        boolean relayConnected = Boolean.TRUE.equals(call.getBoolean("relayConnected", false));
        String statusText = call.getString("statusText", "");

        try {
            Intent intent = new Intent(getContext(), NexVaultMeshDaemonService.class);
            intent.setAction(NexVaultMeshDaemonService.ACTION_START);
            intent.putExtra(NexVaultMeshDaemonService.EXTRA_PEER_COUNT, peerCount);
            intent.putExtra(NexVaultMeshDaemonService.EXTRA_RELAY_CONNECTED, relayConnected);
            intent.putExtra(NexVaultMeshDaemonService.EXTRA_STATUS_TEXT, statusText);
            ContextCompat.startForegroundService(getContext(), intent);

            JSObject res = new JSObject();
            res.put("running", true);
            res.put("notificationPermission", hasNotificationPermission());
            call.resolve(res);
        } catch (Exception err) {
            call.reject("Failed to start mesh daemon: " + err.getMessage());
        }
    }

    @PluginMethod
    public void updateStatus(PluginCall call) {
        if (!NexVaultMeshDaemonService.isRunning()) {
            JSObject res = new JSObject();
            res.put("running", false);
            call.resolve(res);
            return;
        }
        int peerCount = call.getInt("peerCount", 0);
        boolean relayConnected = Boolean.TRUE.equals(call.getBoolean("relayConnected", false));
        String statusText = call.getString("statusText", "");

        try {
            Intent intent = new Intent(getContext(), NexVaultMeshDaemonService.class);
            intent.setAction(NexVaultMeshDaemonService.ACTION_UPDATE);
            intent.putExtra(NexVaultMeshDaemonService.EXTRA_PEER_COUNT, peerCount);
            intent.putExtra(NexVaultMeshDaemonService.EXTRA_RELAY_CONNECTED, relayConnected);
            intent.putExtra(NexVaultMeshDaemonService.EXTRA_STATUS_TEXT, statusText);
            getContext().startService(intent);

            JSObject res = new JSObject();
            res.put("running", true);
            call.resolve(res);
        } catch (Exception err) {
            JSObject res = new JSObject();
            res.put("running", NexVaultMeshDaemonService.isRunning());
            call.resolve(res);
        }
    }

    @PluginMethod
    public void stopDaemon(PluginCall call) {
        try {
            Intent intent = new Intent(getContext(), NexVaultMeshDaemonService.class);
            intent.setAction(NexVaultMeshDaemonService.ACTION_STOP);
            getContext().startService(intent);
        } catch (Exception ignored) {
            try {
                getContext().stopService(new Intent(getContext(), NexVaultMeshDaemonService.class));
            } catch (Exception ignored2) {}
        }
        JSObject res = new JSObject();
        res.put("running", false);
        call.resolve(res);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject res = new JSObject();
        res.put("running", NexVaultMeshDaemonService.isRunning());
        res.put("peerCount", NexVaultMeshDaemonService.getCurrentPeerCount());
        res.put("relayConnected", NexVaultMeshDaemonService.isRelayConnected());
        res.put("notificationPermission", hasNotificationPermission());
        res.put("slogan", NexVaultMeshDaemonService.SLOGAN);
        call.resolve(res);
    }
}
