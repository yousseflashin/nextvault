package com.nexvault.app;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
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
                } else if (NexVaultMeshDaemonService.BROADCAST_DAEMON_STOPPED_BY_USER.equals(intent.getAction())) {
                    JSObject payload = new JSObject();
                    payload.put("running", false);
                    payload.put("stoppedFromNotification", true);
                    notifyListeners("daemonStopped", payload);
                } else if (NexVaultMeshDaemonService.BROADCAST_APP_FOREGROUND.equals(intent.getAction())) {
                    JSObject payload = new JSObject();
                    payload.put("timestamp", System.currentTimeMillis());
                    notifyListeners("foregroundResumed", payload);
                }
            }
        };

        IntentFilter filter = new IntentFilter();
        filter.addAction(NexVaultMeshDaemonService.BROADCAST_SYNC_REQUESTED);
        filter.addAction(NexVaultMeshDaemonService.BROADCAST_DAEMON_STOPPED_BY_USER);
        filter.addAction(NexVaultMeshDaemonService.BROADCAST_APP_FOREGROUND);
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

    private boolean hasPostNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return true;
        }
        return ContextCompat.checkSelfPermission(
            getContext(),
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean areSystemNotificationsEnabled() {
        try {
            return NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
        } catch (Exception e) {
            return hasPostNotificationPermission();
        }
    }

    private boolean isBatteryOptimizationIgnored() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        try {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            return pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            JSObject res = new JSObject();
            res.put("granted", areSystemNotificationsEnabled());
            call.resolve(res);
            return;
        }
        if (hasPostNotificationPermission()) {
            JSObject res = new JSObject();
            res.put("granted", areSystemNotificationsEnabled());
            call.resolve(res);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsPermsCallback");
    }

    @PermissionCallback
    private void notificationsPermsCallback(PluginCall call) {
        boolean permGranted = getPermissionState("notifications") == PermissionState.GRANTED || hasPostNotificationPermission();
        JSObject res = new JSObject();
        res.put("granted", permGranted && areSystemNotificationsEnabled());
        call.resolve(res);
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception err) {
            call.reject("Unable to open notification settings: " + err.getMessage());
        }
    }

    @PluginMethod
    public void requestBatteryOptimizationExemption(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || isBatteryOptimizationIgnored()) {
            JSObject res = new JSObject();
            res.put("ignored", true);
            call.resolve(res);
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject res = new JSObject();
            res.put("ignored", isBatteryOptimizationIgnored());
            res.put("opened", true);
            call.resolve(res);
        } catch (Exception err) {
            try {
                Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                JSObject res = new JSObject();
                res.put("ignored", isBatteryOptimizationIgnored());
                res.put("opened", true);
                call.resolve(res);
            } catch (Exception err2) {
                call.reject("Unable to open battery optimization settings: " + err2.getMessage());
            }
        }
    }

    @PluginMethod
    public void startDaemon(PluginCall call) {
        int peerCount = call.getInt("peerCount", 0);
        boolean relayConnected = Boolean.TRUE.equals(call.getBoolean("relayConnected", false));
        String statusText = call.getString("statusText", "");

        try {
            if (NexVaultMeshDaemonService.isRunning()) {
                NexVaultMeshDaemonService.updateNotificationIfRunning(getContext(), peerCount, relayConnected, statusText);
            } else {
                Intent intent = new Intent(getContext(), NexVaultMeshDaemonService.class);
                intent.setAction(NexVaultMeshDaemonService.ACTION_START);
                intent.putExtra(NexVaultMeshDaemonService.EXTRA_PEER_COUNT, peerCount);
                intent.putExtra(NexVaultMeshDaemonService.EXTRA_RELAY_CONNECTED, relayConnected);
                intent.putExtra(NexVaultMeshDaemonService.EXTRA_STATUS_TEXT, statusText);
                ContextCompat.startForegroundService(getContext(), intent);
            }

            JSObject res = new JSObject();
            res.put("running", true);
            res.put("notificationPermission", hasPostNotificationPermission() && areSystemNotificationsEnabled());
            res.put("batteryOptimizationIgnored", isBatteryOptimizationIgnored());
            call.resolve(res);
        } catch (Exception err) {
            JSObject res = new JSObject();
            res.put("running", NexVaultMeshDaemonService.isRunning());
            res.put("notificationPermission", hasPostNotificationPermission() && areSystemNotificationsEnabled());
            res.put("batteryOptimizationIgnored", isBatteryOptimizationIgnored());
            res.put("error", err.getMessage());
            call.resolve(res);
        }
    }

    @PluginMethod
    public void updateStatus(PluginCall call) {
        int peerCount = call.getInt("peerCount", 0);
        boolean relayConnected = Boolean.TRUE.equals(call.getBoolean("relayConnected", false));
        String statusText = call.getString("statusText", "");

        if (NexVaultMeshDaemonService.isRunning()) {
            NexVaultMeshDaemonService.updateNotificationIfRunning(getContext(), peerCount, relayConnected, statusText);
        }
        JSObject res = new JSObject();
        res.put("running", NexVaultMeshDaemonService.isRunning());
        res.put("notificationPermission", hasPostNotificationPermission() && areSystemNotificationsEnabled());
        res.put("batteryOptimizationIgnored", isBatteryOptimizationIgnored());
        call.resolve(res);
    }

    @PluginMethod
    public void stopDaemon(PluginCall call) {
        NexVaultMeshDaemonService.stopQuietly(getContext());
        JSObject res = new JSObject();
        res.put("running", false);
        call.resolve(res);
    }

    @PluginMethod
    public void configureRelay(PluginCall call) {
        String relayUrl = call.getString("relayUrl", "");
        String tokenJson = call.getString("tokenJson", "");
        String deviceId = call.getString("deviceId", "");
        String publicKey = call.getString("publicKey", "");
        String deviceName = call.getString("deviceName", "NexVault Mobile (Android)");
        NexVaultMeshDaemonService.saveRelayConfig(getContext(), relayUrl, tokenJson, deviceId, publicKey, deviceName);
        JSObject res = new JSObject();
        res.put("saved", true);
        call.resolve(res);
    }

    @PluginMethod
    public void clearRelayConfig(PluginCall call) {
        NexVaultMeshDaemonService.clearRelayConfig(getContext());
        JSObject res = new JSObject();
        res.put("cleared", true);
        call.resolve(res);
    }

    @PluginMethod
    public void claimForegroundSocket(PluginCall call) {
        NexVaultMeshDaemonService.releaseNativeSocketForForeground();
        JSObject res = new JSObject();
        res.put("claimed", true);
        call.resolve(res);
    }

    @PluginMethod
    public void drainPendingSignals(PluginCall call) {
        String signalsJson = NexVaultMeshDaemonService.drainPendingSignalsJson(getContext());
        JSObject res = new JSObject();
        res.put("signalsJson", signalsJson);
        call.resolve(res);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject res = new JSObject();
        res.put("running", NexVaultMeshDaemonService.isRunning());
        res.put("peerCount", NexVaultMeshDaemonService.getCurrentPeerCount());
        res.put("relayConnected", NexVaultMeshDaemonService.isRelayConnected());
        res.put("notificationPermission", hasPostNotificationPermission() && areSystemNotificationsEnabled());
        res.put("batteryOptimizationIgnored", isBatteryOptimizationIgnored());
        res.put("slogan", NexVaultMeshDaemonService.SLOGAN);
        call.resolve(res);
    }
}
