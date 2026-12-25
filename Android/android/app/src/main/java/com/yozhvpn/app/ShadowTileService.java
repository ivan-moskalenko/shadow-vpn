package com.yozhvpn.app;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.VpnService;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;
import androidx.annotation.RequiresApi;

@RequiresApi(api = Build.VERSION_CODES.N)
public class ShadowTileService extends TileService {
    public static final String EXTRA_TILE_AUTO_START = "shadow_tile_auto_start";

    @Override
    public void onTileAdded() {
        super.onTileAdded();
        updateTileState();
    }

    @Override
    public void onStartListening() {
        super.onStartListening();
        updateTileState();
    }

    private boolean hasSystemVpnNetwork() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return true;
            for (Network net : cm.getAllNetworks()) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
                    return true;
                }
            }
            return false;
        } catch (Throwable ignored) {
            return true;
        }
    }

    private boolean isActuallyActive() {
        boolean active = ShadowVpnService.isRunning() || ShadowVpnService.isStarting();
        if (active) {
            try {
                if (VpnService.prepare(this) != null) {
                    ShadowVpnService.forceMarkRevoked(this);
                    return false;
                }
            } catch (Throwable ignored) {}
            if (ShadowVpnService.isRunning() && !hasSystemVpnNetwork()) {
                ShadowVpnService.forceMarkRevoked(this);
                return false;
            }
        }
        return active;
    }

    @Override
    public void onClick() {
        super.onClick();
        if (ShadowVpnService.isStarting()) {
            return;
        }
        if (isActuallyActive()) {
            Intent stopIntent = new Intent(this, ShadowVpnService.class);
            stopIntent.setAction(ShadowVpnService.ACTION_STOP);
            startService(stopIntent);
            updateTileState(false);
            return;
        }

        Intent prepareIntent = null;
        try {
            prepareIntent = VpnService.prepare(this);
        } catch (Throwable ignored) {}

        String lastConfig = ShadowVpnService.getLastConfig(this);
        if (prepareIntent != null || lastConfig == null || lastConfig.trim().isEmpty()) {
            Intent launchIntent = new Intent(this, MainActivity.class);
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            if (prepareIntent != null && lastConfig != null && !lastConfig.trim().isEmpty()) {
                launchIntent.putExtra(EXTRA_TILE_AUTO_START, true);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startActivityAndCollapse(PendingIntent.getActivity(
                    this,
                    101,
                    launchIntent,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
                ));
            } else {
                startActivityAndCollapse(launchIntent);
            }
            return;
        }

        ShadowVpnService.markPendingStart();
        Intent startIntent = new Intent(this, ShadowVpnService.class);
        startIntent.setAction(ShadowVpnService.ACTION_START);
        startIntent.putExtra(ShadowVpnService.EXTRA_CONFIG, lastConfig);
        startIntent.putExtra(ShadowVpnService.EXTRA_SERVER_ID, ShadowVpnService.getLastServerId(this));
        startIntent.putExtra(ShadowVpnService.EXTRA_SERVER_NAME, ShadowVpnService.getLastServerName(this));

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(startIntent);
            } else {
                startService(startIntent);
            }
            updateTileState(true);
        } catch (Throwable ignored) {
            updateTileState(false);
        }
    }

    private void updateTileState() {
        updateTileState(isActuallyActive());
    }

    private void updateTileState(boolean active) {
        Tile tile = getQsTile();
        if (tile == null) return;
        tile.setIcon(Icon.createWithResource(this, R.drawable.ic_qs_shadow));
        tile.setLabel("Shadow VPN");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            String serverName = ShadowVpnService.getLastServerName(this);
            tile.setSubtitle(active && serverName != null && !serverName.isEmpty() ? serverName : null);
        }
        tile.setState(active ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        tile.updateTile();
    }
}
