package com.yozhvpn.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.VpnService;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.service.quicksettings.TileService;

import java.io.File;
import java.io.FileWriter;
import java.io.PrintWriter;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;

import io.nekohasekai.libbox.BridgeOptions;
import io.nekohasekai.libbox.BridgeSession;
import io.nekohasekai.libbox.CommandServer;
import io.nekohasekai.libbox.CommandServerHandler;
import io.nekohasekai.libbox.ConnectionOwner;
import io.nekohasekai.libbox.InterfaceUpdateListener;
import io.nekohasekai.libbox.Libbox;
import io.nekohasekai.libbox.LocalDNSTransport;
import io.nekohasekai.libbox.NeighborUpdateListener;
import io.nekohasekai.libbox.NetworkInterface;
import io.nekohasekai.libbox.NetworkInterfaceIterator;
import io.nekohasekai.libbox.OverrideOptions;
import io.nekohasekai.libbox.PlatformInterface;
import io.nekohasekai.libbox.PlatformUser;
import io.nekohasekai.libbox.SetupOptions;
import io.nekohasekai.libbox.ShellSession;
import io.nekohasekai.libbox.StringIterator;
import io.nekohasekai.libbox.SystemProxyStatus;
import io.nekohasekai.libbox.TunOptions;
import io.nekohasekai.libbox.WIFIState;

public class ShadowVpnService extends VpnService {
    public static final String ACTION_START = "com.yozhvpn.app.VPN_START";
    public static final String ACTION_STOP = "com.yozhvpn.app.VPN_STOP";
    public static final String EXTRA_CONFIG = "config_json";
    public static final String EXTRA_SERVER_ID = "server_id";
    public static final String EXTRA_SERVER_NAME = "server_name";
    public static final String EXTRA_ALLOWED_APPS = "allowed_apps";
    public static final String EXTRA_DISALLOWED_APPS = "disallowed_apps";

    public static final String PREFS_NAME = "shadow_vpn_prefs";
    public static final String KEY_LAST_CONFIG = "last_config_json";
    public static final String KEY_LAST_SERVER_ID = "last_server_id";
    public static final String KEY_LAST_SERVER_NAME = "last_server_name";
    public static final String KEY_CONNECTED_AT = "connected_at_ms";
    public static final String KEY_ACTIVE_SERVER_ID = "active_server_id";
    public static final String KEY_PER_APP_MODE = "per_app_mode";
    public static final String KEY_PER_APP_PKGS = "per_app_pkgs";

    private static final String CHANNEL_ID = "shadow_vpn_channel";
    private static final int NOTIFICATION_ID = 1001;

    private static volatile boolean running = false;
    private static volatile boolean starting = false;
    private static volatile String lastError = null;
    private static volatile long connectedAtMs = 0L;
    private static volatile long lastStartAtMs = 0L;
    private static volatile String lastStartConfigHash = "";
    private static volatile String activeServerId = "";
    private static volatile String activeServerName = "";
    private static final AtomicLong sessionSeq = new AtomicLong(0);

    private final ExecutorService vpnExecutor = Executors.newSingleThreadExecutor();
    private ParcelFileDescriptor tunInterface = null;
    private CommandServer commandServer = null;
    private volatile int activeTunFd = -1;
    private volatile InterfaceUpdateListener activeInterfaceListener = null;
    private volatile String lastDefaultIfName = null;
    private volatile int lastDefaultIfIndex = -1;
    private volatile boolean lastDefaultMetered = false;
    private ConnectivityManager.NetworkCallback vpnNetworkCallback = null;
    private ConnectivityManager.NetworkCallback defaultNetworkCallback = null;

    public static void markPendingStart() {
        starting = true;
        running = false;
        lastError = null;
    }

    public static boolean isRunning() {
        return running;
    }

    public static boolean isStarting() {
        return starting;
    }

    public static String getLastError() {
        return lastError;
    }

    public static void saveLastProfile(Context ctx, String configJson, String serverId, String serverName) {
        if (ctx == null) return;
        if (configJson != null && !configJson.trim().isEmpty()) {
            ShadowSecureStore.putString(ctx, KEY_LAST_CONFIG, configJson);
        }
        SharedPreferences.Editor ed = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit();
        ed.remove(KEY_LAST_CONFIG);
        if (serverId != null) {
            ed.putString(KEY_LAST_SERVER_ID, serverId);
        }
        if (serverName != null) {
            ed.putString(KEY_LAST_SERVER_NAME, serverName);
        }
        ed.apply();
    }

    public static String getLastConfig(Context ctx) {
        if (ctx == null) return "";
        String secure = ShadowSecureStore.getString(ctx, KEY_LAST_CONFIG, "");
        if (secure != null && !secure.isEmpty()) {
            return secure;
        }
        SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String legacy = sp.getString(KEY_LAST_CONFIG, "");
        if (legacy != null && !legacy.isEmpty()) {
            ShadowSecureStore.putString(ctx, KEY_LAST_CONFIG, legacy);
            sp.edit().remove(KEY_LAST_CONFIG).apply();
            return legacy;
        }
        return "";
    }

    public static String getLastServerId(Context ctx) {
        if (ctx == null) return "";
        return ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getString(KEY_LAST_SERVER_ID, "");
    }

    public static String getLastServerName(Context ctx) {
        if (ctx == null) return "";
        return ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getString(KEY_LAST_SERVER_NAME, "");
    }

    public static void savePerAppConfig(Context ctx, String mode, java.util.List<String> pkgs) {
        if (ctx == null) return;
        String safeMode = ("on".equals(mode) || "bypass".equals(mode)) ? mode : "off";
        java.util.Set<String> set = new java.util.HashSet<>();
        if (pkgs != null) {
            String selfPkg = ctx.getPackageName();
            for (String p : pkgs) {
                if (p != null && !p.trim().isEmpty() && !p.trim().equals(selfPkg)) {
                    set.add(p.trim());
                }
            }
        }
        ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit()
            .putString(KEY_PER_APP_MODE, safeMode)
            .putStringSet(KEY_PER_APP_PKGS, set)
            .apply();
    }

    public static String[] getPerAppAllowed(Context ctx) {
        if (ctx == null) return null;
        SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        if (!"on".equals(sp.getString(KEY_PER_APP_MODE, "off"))) return null;
        java.util.Set<String> set = sp.getStringSet(KEY_PER_APP_PKGS, null);
        if (set == null || set.isEmpty()) return null;
        return set.toArray(new String[0]);
    }

    public static String[] getPerAppDisallowed(Context ctx) {
        if (ctx == null) return null;
        SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        if (!"bypass".equals(sp.getString(KEY_PER_APP_MODE, "off"))) return null;
        java.util.Set<String> set = sp.getStringSet(KEY_PER_APP_PKGS, null);
        if (set == null || set.isEmpty()) return null;
        return set.toArray(new String[0]);
    }

    public static long getConnectedAt(Context ctx) {
        if (!running) return 0L;
        if (connectedAtMs > 0L) return connectedAtMs;
        if (ctx != null) {
            connectedAtMs = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getLong(KEY_CONNECTED_AT, 0L);
        }
        return connectedAtMs;
    }

    public static String getActiveServerId(Context ctx) {
        if (!running) return "";
        if (activeServerId != null && !activeServerId.isEmpty()) return activeServerId;
        if (ctx != null) {
            activeServerId = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getString(KEY_ACTIVE_SERVER_ID, "");
        }
        return activeServerId != null ? activeServerId : "";
    }

    public static void requestTileUpdate(Context ctx) {
        if (ctx == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return;
        try {
            TileService.requestListeningState(ctx.getApplicationContext(), new ComponentName(ctx.getApplicationContext(), ShadowTileService.class));
        } catch (Throwable ignored) {}
    }

    public static void forceMarkRevoked(Context ctx) {
        sessionSeq.incrementAndGet();
        starting = false;
        running = false;
        connectedAtMs = 0L;
        activeServerId = "";
        ShadowVpnPlugin.notifyStateChanged(false, false, 0L, "");
        if (ctx != null) {
            try {
                ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit()
                    .remove(KEY_CONNECTED_AT)
                    .remove(KEY_ACTIVE_SERVER_ID)
                    .apply();
            } catch (Throwable ignored) {}
            try {
                Intent stopIntent = new Intent(ctx, ShadowVpnService.class);
                stopIntent.setAction(ACTION_STOP);
                ctx.startService(stopIntent);
            } catch (Throwable ignored) {}
            requestTileUpdate(ctx);
        }
    }

    public static boolean isLibboxAvailable() {
        try {
            Class.forName("io.nekohasekai.libbox.Libbox");
            return true;
        } catch (ClassNotFoundException e) {
            return false;
        }
    }

    public static String sanitizeSensitiveText(String text) {
        if (text == null || text.isEmpty()) return "";
        return text.replaceAll("(?i)(vless|vmess|trojan|ss|hy2|hysteria2|tuic|https?)://[^\\s\"'<>]+", "$1://[REDACTED]");
    }

    public static void writeCrashLog(android.content.Context ctx, Throwable t) {
        if (ctx == null || t == null) return;
        try {
            File f = new File(ctx.getFilesDir(), "crash.log");
            java.io.StringWriter sw = new java.io.StringWriter();
            try (PrintWriter pw = new PrintWriter(sw)) {
                t.printStackTrace(pw);
            }
            try (PrintWriter pw = new PrintWriter(new FileWriter(f, false))) {
                pw.print(sanitizeSensitiveText(sw.toString()));
            }
        } catch (Throwable ignored) {}
    }

    private void deleteStaleVpnLog() {
        try {
            File f = new File(getFilesDir(), "vpn.log");
            if (f.exists()) f.delete();
        } catch (Throwable ignored) {}
    }

    private void appendVpnLog(String line) {
        // Release builds do not persist verbose VPN logs to disk.
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureNotificationChannel();
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, throwable) -> {
            writeCrashLog(getApplicationContext(), throwable);
            if (prev != null) prev.uncaughtException(thread, throwable);
        });
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Shadow VPN",
                    NotificationManager.IMPORTANCE_LOW
                );
                channel.setDescription("Shadow VPN tunnel status");
                channel.setShowBadge(false);
                NotificationManager nm = getSystemService(NotificationManager.class);
                if (nm != null) {
                    nm.createNotificationChannel(channel);
                }
            } catch (Throwable ignored) {}
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            return START_NOT_STICKY;
        }
        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            final long seq = sessionSeq.incrementAndGet();
            starting = false;
            running = false;
            connectedAtMs = 0L;
            activeServerId = "";
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit().remove(KEY_CONNECTED_AT).remove(KEY_ACTIVE_SERVER_ID).apply();
            ShadowVpnPlugin.notifyStateChanged(false, false, 0L, "");
            requestTileUpdate(this);
            removeForegroundNotification();
            vpnExecutor.execute(() -> stopVpn(seq));
            return START_NOT_STICKY;
        }
        if (ACTION_START.equals(action)) {
            final String configJson = intent.getStringExtra(EXTRA_CONFIG);
            final String cfgHash = configJson != null ? String.valueOf(configJson.hashCode()) : "";
            final long nowMs = System.currentTimeMillis();
            if (starting && (nowMs - lastStartAtMs) < 800 && cfgHash.equals(lastStartConfigHash)) {
                return START_STICKY;
            }
            lastStartAtMs = nowMs;
            lastStartConfigHash = cfgHash;
            final long seq = sessionSeq.incrementAndGet();
            starting = true;
            running = false;
            lastError = null;
            startForegroundNotification();
            final String serverId = intent.getStringExtra(EXTRA_SERVER_ID);
            final String serverName = intent.getStringExtra(EXTRA_SERVER_NAME);
            final String[] rawAllowed = intent.getStringArrayExtra(EXTRA_ALLOWED_APPS);
            final String[] rawDisallowed = intent.getStringArrayExtra(EXTRA_DISALLOWED_APPS);
            final String[] allowedApps = (rawAllowed != null) ? rawAllowed : getPerAppAllowed(this);
            final String[] disallowedApps = (rawDisallowed != null) ? rawDisallowed : getPerAppDisallowed(this);
            if (serverId != null && !serverId.isEmpty()) {
                activeServerId = serverId;
            } else {
                activeServerId = getLastServerId(this);
            }
            if (serverName != null && !serverName.isEmpty()) {
                activeServerName = serverName;
            } else {
                activeServerName = getLastServerName(this);
            }
            saveLastProfile(this, configJson, activeServerId, activeServerName);
            vpnExecutor.execute(() -> startVpn(seq, configJson, allowedApps, disallowedApps));
        }
        return START_STICKY;
    }

    private void startForegroundNotification() {
        try {
            ensureNotificationChannel();

            Intent launchIntent = new Intent(this, MainActivity.class);
            int pendingFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
                : PendingIntent.FLAG_UPDATE_CURRENT;
            PendingIntent contentIntent = PendingIntent.getActivity(this, 0, launchIntent, pendingFlags);

            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);

            Notification notification = builder
                .setContentTitle("Shadow VPN")
                .setContentText("VPN tunnel active")
                .setSmallIcon(R.drawable.ic_qs_shadow)
                .setContentIntent(contentIntent)
                .setOngoing(true)
                .build();

            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Throwable t) {
            lastError = "Notification/Foreground error: " + (t.getMessage() != null ? t.getMessage() : t.toString());
        }
    }

    private synchronized void startVpn(long seq, String configJson, String[] allowedApps, String[] disallowedApps) {
        try {
            // Brief debounce so rapid server switching collapses into the latest session
            try {
                Thread.sleep(60);
            } catch (InterruptedException ignored) {}
            if (sessionSeq.get() != seq || !starting) {
                return;
            }

            unregisterVpnMonitor();
            unregisterDefaultNetworkMonitor();
            deleteStaleVpnLog();
            stopCoreOnly();
            waitForPortFree(9090, 800);
            waitForPortFree(10808, 400);

            if (configJson == null || configJson.trim().isEmpty()) {
                lastError = "Empty sing-box config";
                stopVpn(seq);
                return;
            }

            if (!isLibboxAvailable()) {
                lastError = "libbox.aar is not installed in Android/android/app/libs/";
                stopVpn(seq);
                return;
            }

            Builder builder = new Builder();
            builder.setSession("Shadow VPN");
            builder.setMtu(1420);
            builder.addAddress("172.19.0.1", 30);
            builder.addRoute("0.0.0.0", 0);
            builder.addDnsServer("172.19.0.2");

            try {
                builder.addDisallowedApplication(getPackageName());
            } catch (PackageManager.NameNotFoundException ignored) {}

            if (allowedApps != null && allowedApps.length > 0) {
                for (String pkg : allowedApps) {
                    if (pkg != null && !pkg.isEmpty() && !pkg.equals(getPackageName())) {
                        try {
                            builder.addAllowedApplication(pkg);
                        } catch (PackageManager.NameNotFoundException ignored) {}
                    }
                }
            } else if (disallowedApps != null && disallowedApps.length > 0) {
                for (String pkg : disallowedApps) {
                    if (pkg != null && !pkg.isEmpty()) {
                        try {
                            builder.addDisallowedApplication(pkg);
                        } catch (PackageManager.NameNotFoundException ignored) {}
                    }
                }
            }

            tunInterface = builder.establish();
            if (tunInterface == null) {
                lastError = "Failed to establish VpnService TUN interface";
                stopVpn(seq);
                return;
            }

            final int tunFd = tunInterface.detachFd();
            tunInterface = null;
            activeTunFd = tunFd;

            File workDir = new File(getFilesDir(), "sing-box");
            if (!workDir.exists()) workDir.mkdirs();

            SetupOptions setupOpts = new SetupOptions();
            setupOpts.setBasePath(workDir.getAbsolutePath());
            setupOpts.setWorkingPath(workDir.getAbsolutePath());
            setupOpts.setTempPath(getCacheDir().getAbsolutePath());
            setupOpts.setFixAndroidStack(true);
            Libbox.setup(setupOpts);

            PlatformInterface platform = new PlatformInterface() {
                @Override public void autoDetectInterfaceControl(int fd) {
                    protect(fd);
                }
                @Override public void cancelNotification(String identifier, int id) {}
                @Override public void checkPlatformShell() throws Exception { throw new Exception("not supported"); }
                @Override public void clearDNSCache() {}
                @Override public void closeDefaultInterfaceMonitor(InterfaceUpdateListener listener) {
                    unregisterDefaultNetworkMonitor();
                }
                @Override public void closeNeighborMonitor(NeighborUpdateListener listener) {}
                @Override public BridgeSession createBridge(BridgeOptions options) throws Exception { throw new Exception("not supported"); }
                @Override public ConnectionOwner findConnectionOwner(int ipProtocol, String sourceAddress, int sourcePort, String destinationAddress, int destinationPort) throws Exception {
                    throw new Exception("not supported");
                }
                @Override public NetworkInterfaceIterator getInterfaces() {
                    return new NetworkInterfaceIterator() {
                        @Override public boolean hasNext() { return false; }
                        @Override public NetworkInterface next() { return null; }
                    };
                }
                @Override public boolean includeAllNetworks() { return false; }
                @Override public LocalDNSTransport localDNSTransport() { return null; }
                @Override public String lookupSFTPServer() throws Exception { throw new Exception("not supported"); }
                @Override public PlatformUser lookupUser(String username) throws Exception { throw new Exception("not supported"); }
                @Override public ShellSession openShellSession(PlatformUser user, String command, StringIterator env, String workingDir, int rows, int cols) throws Exception {
                    throw new Exception("not supported");
                }
                @Override public int openTun(TunOptions options) {
                    return tunFd;
                }
                @Override public String readSystemSSHHostKey() throws Exception { throw new Exception("not supported"); }
                @Override public WIFIState readWIFIState() { return null; }
                @Override public void registerMyInterface(String name) {}
                @Override public void sendNotification(io.nekohasekai.libbox.Notification notification) {}
                @Override public void startDefaultInterfaceMonitor(InterfaceUpdateListener listener) {
                    if (listener == null) return;
                    unregisterDefaultNetworkMonitor();
                    activeInterfaceListener = listener;
                    try {
                        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
                        if (cm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                            Network active = cm.getActiveNetwork();
                            updateDefaultInterfaceFromNetwork(cm, active, listener);
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                                ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback() {
                                    @Override
                                    public void onAvailable(Network network) {
                                        if (activeInterfaceListener == listener) {
                                            updateDefaultInterfaceFromNetwork(cm, network, listener);
                                        }
                                    }

                                    @Override
                                    public void onLinkPropertiesChanged(Network network, LinkProperties linkProperties) {
                                        if (activeInterfaceListener == listener) {
                                            updateDefaultInterfaceFromNetwork(cm, network, listener);
                                        }
                                    }

                                    @Override
                                    public void onCapabilitiesChanged(Network network, NetworkCapabilities networkCapabilities) {
                                        if (activeInterfaceListener == listener) {
                                            updateDefaultInterfaceFromNetwork(cm, network, listener);
                                        }
                                    }

                                    @Override
                                    public void onLost(Network network) {
                                        if (activeInterfaceListener == listener) {
                                            Network next = cm.getActiveNetwork();
                                            if (next != null) {
                                                updateDefaultInterfaceFromNetwork(cm, next, listener);
                                            }
                                        }
                                    }
                                };
                                cm.registerDefaultNetworkCallback(cb);
                                defaultNetworkCallback = cb;
                            }
                        }
                    } catch (Throwable ignored) {}
                }
                @Override public void startNeighborMonitor(NeighborUpdateListener listener) {}
                @Override public String tailscaleHostname() { return ""; }
                @Override public boolean underAppStore() { return false; }
                @Override public boolean underNetworkExtension() { return false; }
                @Override public boolean usePlatformAutoDetectInterfaceControl() { return true; }
                @Override public boolean usePlatformBridge() { return false; }
                @Override public boolean usePlatformShell() { return false; }
            };

            CommandServerHandler handler = new CommandServerHandler() {
                @Override public int connectSSHAgent() { return 0; }
                @Override public SystemProxyStatus getSystemProxyStatus() { return new SystemProxyStatus(); }
                @Override public void serviceReload() {}
                @Override public void serviceStop() {
                    final long stopSeq = sessionSeq.get();
                    vpnExecutor.execute(() -> stopVpn(stopSeq));
                }
                @Override public void setSystemProxyEnabled(boolean isEnabled) {}
                @Override public void triggerNativeCrash() {}
                @Override public void writeDebugMessage(String message) {
                    // Disabled in release to avoid per-packet/connection disk I/O and CPU overhead
                }
            };

            appendVpnLog("Starting CommandServer, tunFd=" + tunFd);
            commandServer = Libbox.newCommandServer(handler, platform);
            commandServer.start();
            commandServer.startOrReloadService(configJson, new OverrideOptions());
            appendVpnLog("CommandServer started successfully");

            if (sessionSeq.get() != seq || !starting) {
                stopCoreOnly();
                return;
            }
            running = true;
            starting = false;
            connectedAtMs = System.currentTimeMillis();
            if (activeServerId == null || activeServerId.isEmpty()) {
                activeServerId = getLastServerId(this);
            }
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit()
                .putLong(KEY_CONNECTED_AT, connectedAtMs)
                .putString(KEY_ACTIVE_SERVER_ID, activeServerId != null ? activeServerId : "")
                .apply();
            registerVpnMonitor(seq);
            ShadowVpnPlugin.notifyStateChanged(true, false, connectedAtMs, activeServerId);
            requestTileUpdate(this);
        } catch (Throwable t) {
            if (sessionSeq.get() == seq) {
                Throwable cause = t.getCause() != null ? t.getCause() : t;
                lastError = "sing-box VpnService error: " + (cause.getMessage() != null ? cause.getMessage() : cause.toString());
                stopVpn(seq);
            } else {
                stopCoreOnly();
            }
        }
    }

    private void waitForPortFree(int port, int timeoutMs) {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            try (java.net.Socket s = new java.net.Socket()) {
                s.connect(new java.net.InetSocketAddress("127.0.0.1", port), 40);
                // Port is still accepting connections; wait briefly for old core to release it
                try {
                    Thread.sleep(25);
                } catch (InterruptedException ignored) {
                    return;
                }
            } catch (Throwable free) {
                return;
            }
        }
    }

    private void stopCoreOnly() {
        running = false;
        unregisterDefaultNetworkMonitor();
        if (commandServer != null) {
            try { commandServer.closeService(); } catch (Throwable ignored) {}
            try { commandServer.close(); } catch (Throwable ignored) {}
            commandServer = null;
        }
        if (tunInterface != null) {
            try { tunInterface.close(); } catch (Throwable ignored) {}
            tunInterface = null;
        }
        if (activeTunFd >= 0) {
            try {
                ParcelFileDescriptor pfd = ParcelFileDescriptor.adoptFd(activeTunFd);
                pfd.close();
            } catch (Throwable ignored) {}
            activeTunFd = -1;
        }
    }

    private void removeForegroundNotification() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (Throwable ignored) {}
    }

    private void registerVpnMonitor(final long seq) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return;
        unregisterVpnMonitor();
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (cm == null) return;
            NetworkRequest req = new NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_VPN)
                .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                .build();
            ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onLost(Network network) {
                    if (running && sessionSeq.get() == seq) {
                        try {
                            if (VpnService.prepare(ShadowVpnService.this) != null) {
                                forceMarkRevoked(ShadowVpnService.this);
                            }
                        } catch (Throwable ignored) {}
                    }
                }
            };
            cm.registerNetworkCallback(req, cb);
            vpnNetworkCallback = cb;
        } catch (Throwable ignored) {}
    }

    private void updateDefaultInterfaceFromNetwork(ConnectivityManager cm, Network network, InterfaceUpdateListener listener) {
        if (cm == null || network == null || listener == null) return;
        try {
            NetworkCapabilities caps = cm.getNetworkCapabilities(network);
            if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
                return;
            }
            LinkProperties lp = cm.getLinkProperties(network);
            if (lp != null && lp.getInterfaceName() != null) {
                String ifName = lp.getInterfaceName();
                boolean metered = caps != null && !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
                if (ifName.equals(lastDefaultIfName) && metered == lastDefaultMetered && lastDefaultIfIndex >= 0) {
                    return;
                }
                int ifIndex = 0;
                try {
                    java.net.NetworkInterface ni = java.net.NetworkInterface.getByName(ifName);
                    if (ni != null) ifIndex = ni.getIndex();
                } catch (Throwable ignored) {}
                if (ifName.equals(lastDefaultIfName) && ifIndex == lastDefaultIfIndex && metered == lastDefaultMetered) {
                    return;
                }
                lastDefaultIfName = ifName;
                lastDefaultIfIndex = ifIndex;
                lastDefaultMetered = metered;
                listener.updateDefaultInterface(ifName, ifIndex, metered, false);
            }
        } catch (Throwable ignored) {}
    }

    private void unregisterDefaultNetworkMonitor() {
        activeInterfaceListener = null;
        lastDefaultIfName = null;
        lastDefaultIfIndex = -1;
        lastDefaultMetered = false;
        if (defaultNetworkCallback == null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (cm != null) {
                cm.unregisterNetworkCallback(defaultNetworkCallback);
            }
        } catch (Throwable ignored) {}
        defaultNetworkCallback = null;
    }

    private void unregisterVpnMonitor() {
        if (vpnNetworkCallback == null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (cm != null) {
                cm.unregisterNetworkCallback(vpnNetworkCallback);
            }
        } catch (Throwable ignored) {}
        vpnNetworkCallback = null;
    }

    private synchronized void stopVpn(long seq) {
        unregisterVpnMonitor();
        unregisterDefaultNetworkMonitor();
        deleteStaleVpnLog();
        stopCoreOnly();
        if (seq >= 0 && sessionSeq.get() != seq) {
            // A newer ACTION_START has already been queued; do not clobber starting or stopSelf()
            return;
        }
        starting = false;
        running = false;
        connectedAtMs = 0L;
        activeServerId = "";
        try {
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit()
                .remove(KEY_CONNECTED_AT)
                .remove(KEY_ACTIVE_SERVER_ID)
                .apply();
        } catch (Throwable ignored) {}
        ShadowVpnPlugin.notifyStateChanged(false, false, 0L, "");
        requestTileUpdate(this);
        removeForegroundNotification();
        stopSelf();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Keep VPN tunnel alive when user swipes app away from Recents
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onRevoke() {
        final long seq = sessionSeq.incrementAndGet();
        starting = false;
        running = false;
        connectedAtMs = 0L;
        activeServerId = "";
        try {
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit()
                .remove(KEY_CONNECTED_AT)
                .remove(KEY_ACTIVE_SERVER_ID)
                .apply();
        } catch (Throwable ignored) {}
        ShadowVpnPlugin.notifyStateChanged(false, false, 0L, "");
        requestTileUpdate(this);
        removeForegroundNotification();
        vpnExecutor.execute(() -> stopVpn(seq));
        super.onRevoke();
    }

    @Override
    public void onDestroy() {
        unregisterVpnMonitor();
        unregisterDefaultNetworkMonitor();
        stopCoreOnly();
        running = false;
        starting = false;
        vpnExecutor.shutdownNow();
        super.onDestroy();
    }
}
