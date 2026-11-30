package com.nexvault.app;

import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebSettings;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppUpdaterPlugin.class);
        registerPlugin(CameraPermissionPlugin.class);
        registerPlugin(AutofillBridgePlugin.class);
        registerPlugin(MeshDaemonPlugin.class);
        super.onCreate(savedInstanceState);
        // Allow ws:// LAN relay connections alongside wss:// while keeping https://localhost origin
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }
        // Block screenshots and hide contents in the recent-apps switcher.
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);

        // When background mesh daemon is active, pressing Back moves the app to background
        // so encrypted sync stays alive instead of tearing down the WebView.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (NexVaultMeshDaemonService.isRunning()) {
                    moveTaskToBack(true);
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                }
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        NexVaultMeshDaemonService.setAppForeground(this, true);
    }

    @Override
    public void onPause() {
        // Immediately hand off relay presence to native foreground daemon BEFORE WebView suspends!
        NexVaultMeshDaemonService.setAppForeground(this, false);
        super.onPause();
    }

    @Override
    public void onDestroy() {
        NexVaultMeshDaemonService.setAppForeground(this, false);
        super.onDestroy();
    }
}
