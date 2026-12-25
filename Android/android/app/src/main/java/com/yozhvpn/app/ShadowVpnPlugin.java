package com.yozhvpn.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.media.AudioManager;
import android.net.VpnService;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "ShadowVpn")
public class ShadowVpnPlugin extends Plugin {
    private static volatile ShadowVpnPlugin activeInstance = null;
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private String pendingConfigJson = null;
    private String pendingServerId = "";
    private String pendingServerName = "";
    private long lastRxBytes = -1;
    private long lastTxBytes = -1;
    private long lastTrafficTs = 0;
    private volatile java.net.ServerSocket qrPairSocket = null;
    private volatile boolean qrPairActive = false;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static void notifyStateChanged(boolean connected, boolean starting, long connectedAt, String serverId) {
        ShadowVpnPlugin inst = activeInstance;
        if (inst == null) return;
        try {
            JSObject data = new JSObject();
            data.put("connected", connected);
            data.put("starting", starting);
            data.put("connectedAt", connected ? connectedAt : 0L);
            data.put("serverId", connected && serverId != null ? serverId : "");
            inst.notifyListeners("vpnStateChanged", data, true);
        } catch (Throwable ignored) {}
    }

    @PluginMethod
    public void start(PluginCall call) {
        String configJson = call.getString("configJson", "");
        String serverId = call.getString("serverId", "");
        String serverName = call.getString("serverName", "");
        if (configJson == null || configJson.trim().isEmpty()) {
            call.reject("Empty VPN configuration");
            return;
        }

        if (!ShadowVpnService.isLibboxAvailable()) {
            call.reject("libbox.aar is not installed in Android/android/app/libs/");
            return;
        }

        if (ShadowVpnService.isStarting()) {
            waitForServiceStart(call);
            return;
        }

        ShadowVpnService.saveLastProfile(getContext(), configJson, serverId, serverName);
        if (call.hasOption("perAppMode")) {
            savePerAppFromCall(call);
        }

        Intent prepareIntent = VpnService.prepare(getContext());
        if (prepareIntent != null) {
            pendingConfigJson = configJson;
            pendingServerId = serverId != null ? serverId : "";
            pendingServerName = serverName != null ? serverName : "";
            startActivityForResult(call, prepareIntent, "handleVpnPermission");
            return;
        }

        launchVpnService(call, configJson, serverId, serverName);
    }

    @ActivityCallback
    private void handleVpnPermission(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK) {
            pendingConfigJson = null;
            pendingServerId = "";
            pendingServerName = "";
            call.reject("VPN permission denied by user");
            return;
        }
        String cfg = pendingConfigJson != null ? pendingConfigJson : call.getString("configJson", "");
        String srvId = pendingServerId;
        String srvName = pendingServerName;
        pendingConfigJson = null;
        pendingServerId = "";
        pendingServerName = "";
        launchVpnService(call, cfg, srvId, srvName);
    }

    private void launchVpnService(PluginCall call, String configJson, String serverId, String serverName) {
        ShadowVpnService.markPendingStart();

        Intent intent = new Intent(getContext(), ShadowVpnService.class);
        intent.setAction(ShadowVpnService.ACTION_START);
        intent.putExtra(ShadowVpnService.EXTRA_CONFIG, configJson);
        intent.putExtra(ShadowVpnService.EXTRA_SERVER_ID, serverId != null ? serverId : "");
        intent.putExtra(ShadowVpnService.EXTRA_SERVER_NAME, serverName != null ? serverName : "");

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                getContext().startForegroundService(intent);
            } else {
                getContext().startService(intent);
            }
        } catch (Throwable t) {
            ShadowVpnService.forceMarkRevoked(getContext());
            call.reject("Failed to start VPN service");
            return;
        }

        waitForServiceStart(call);
    }

    private void waitForServiceStart(PluginCall call) {
        executor.execute(() -> {
            long deadline = System.currentTimeMillis() + 14000;
            while (System.currentTimeMillis() < deadline) {
                if (ShadowVpnService.isRunning()) {
                    JSObject ret = new JSObject();
                    ret.put("status", "connected");
                    ret.put("connectedAt", ShadowVpnService.getConnectedAt(getContext()));
                    ret.put("serverId", ShadowVpnService.getActiveServerId(getContext()));
                    call.resolve(ret);
                    return;
                }
                if (!ShadowVpnService.isStarting()) {
                    break;
                }
                try {
                    Thread.sleep(100);
                } catch (InterruptedException ignored) {
                    break;
                }
            }

            if (ShadowVpnService.isRunning()) {
                JSObject ret = new JSObject();
                ret.put("status", "connected");
                ret.put("connectedAt", ShadowVpnService.getConnectedAt(getContext()));
                ret.put("serverId", ShadowVpnService.getActiveServerId(getContext()));
                call.resolve(ret);
            } else {
                String err = ShadowVpnService.getLastError();
                call.reject(err != null && !err.isEmpty() ? err : "Failed to start sing-box VpnService");
            }
        });
    }

    @PluginMethod
    public void saveLastConfig(PluginCall call) {
        String configJson = call.getString("configJson", "");
        String serverId = call.getString("serverId", "");
        String serverName = call.getString("serverName", "");
        if (ShadowVpnService.isStarting()) {
            waitForServiceStart(call);
            return;
        }

        ShadowVpnService.saveLastProfile(getContext(), configJson, serverId, serverName);
        if (call.hasOption("perAppMode")) {
            savePerAppFromCall(call);
        }
        call.resolve();
    }

    @PluginMethod
    public void consumeTileLaunch(PluginCall call) {
        JSObject ret = new JSObject();
        boolean autoStart = false;
        try {
            Activity act = getActivity();
            if (act != null && act.getIntent() != null) {
                Intent intent = act.getIntent();
                if (intent.getBooleanExtra(ShadowTileService.EXTRA_TILE_AUTO_START, false)) {
                    autoStart = true;
                    intent.removeExtra(ShadowTileService.EXTRA_TILE_AUTO_START);
                }
            }
        } catch (Throwable ignored) {}
        ret.put("autoStart", autoStart);
        call.resolve(ret);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Intent intent = new Intent(getContext(), ShadowVpnService.class);
        intent.setAction(ShadowVpnService.ACTION_STOP);
        getContext().startService(intent);

        JSObject ret = new JSObject();
        ret.put("status", "disconnected");
        call.resolve(ret);
    }

    @PluginMethod
    public void readClipboard(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            android.content.ClipboardManager cm = (android.content.ClipboardManager) getContext().getSystemService(android.content.Context.CLIPBOARD_SERVICE);
            String text = "";
            if (cm != null && cm.hasPrimaryClip() && cm.getPrimaryClip() != null && cm.getPrimaryClip().getItemCount() > 0) {
                CharSequence cs = cm.getPrimaryClip().getItemAt(0).coerceToText(getContext());
                if (cs != null) {
                    text = cs.toString();
                }
            }
            ret.put("text", text);
        } catch (Throwable t) {
            ret.put("text", "");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void getCrashLog(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            java.io.File f = new java.io.File(getContext().getFilesDir(), "crash.log");
            if (f.exists()) {
                java.io.BufferedReader br = new java.io.BufferedReader(new java.io.FileReader(f));
                StringBuilder sb = new StringBuilder();
                String line;
                int lines = 0;
                while ((line = br.readLine()) != null && lines < 12) {
                    sb.append(line).append("\n");
                    lines++;
                }
                br.close();
                f.delete();
                ret.put("log", ShadowVpnService.sanitizeSensitiveText(sb.toString().trim()));
            } else {
                ret.put("log", "");
            }
        } catch (Throwable ignored) {
            ret.put("log", "");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void getTrafficStats(PluginCall call) {
        int uid = android.os.Process.myUid();
        long rx = android.net.TrafficStats.getUidRxBytes(uid);
        long tx = android.net.TrafficStats.getUidTxBytes(uid);
        if (rx < 0 || tx < 0) {
            rx = android.net.TrafficStats.getTotalRxBytes();
            tx = android.net.TrafficStats.getTotalTxBytes();
        }
        long now = System.currentTimeMillis();
        long downPerSec = 0;
        long upPerSec = 0;
        if (lastTrafficTs > 0 && now > lastTrafficTs && lastRxBytes >= 0 && lastTxBytes >= 0) {
            double dt = (now - lastTrafficTs) / 1000.0;
            if (dt > 0.1) {
                downPerSec = Math.max(0, Math.round((rx - lastRxBytes) / dt));
                upPerSec = Math.max(0, Math.round((tx - lastTxBytes) / dt));
            }
        }
        lastRxBytes = rx;
        lastTxBytes = tx;
        lastTrafficTs = now;

        JSObject ret = new JSObject();
        ret.put("down", downPerSec);
        ret.put("up", upPerSec);
        call.resolve(ret);
    }

    @PluginMethod
    public void clashDelay(PluginCall call) {
        String tag = call.getString("tag", "");
        String host = call.getString("host", "");
        int port = call.getInt("port", 443);
        if (tag == null || tag.isEmpty()) {
            call.reject("Missing tag");
            return;
        }
        executor.execute(() -> {
            try {
                String encoded = java.net.URLEncoder.encode(tag, "UTF-8");
                java.net.URL url = new java.net.URL("http://127.0.0.1:9090/proxies/" + encoded + "/delay?timeout=3500&url=http://www.gstatic.com/generate_204");
                java.net.HttpURLConnection conn = (java.net.HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(2000);
                conn.setReadTimeout(4000);
                int code = conn.getResponseCode();
                if (code == 200) {
                    java.io.BufferedReader br = new java.io.BufferedReader(new java.io.InputStreamReader(conn.getInputStream()));
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                    br.close();
                    org.json.JSONObject json = new org.json.JSONObject(sb.toString());
                    int delay = json.optInt("delay", -1);
                    if (delay > 0) {
                        JSObject ret = new JSObject();
                        ret.put("ms", delay);
                        call.resolve(ret);
                        return;
                    }
                }
            } catch (Throwable ignored) {}

            // Fallback: direct TCP connect (excluded from TUN via addDisallowedApplication)
            if (host != null && !host.trim().isEmpty()) {
                long start = System.currentTimeMillis();
                try (Socket socket = new Socket()) {
                    socket.connect(new InetSocketAddress(host.trim(), port), 3000);
                    JSObject ret = new JSObject();
                    ret.put("ms", Math.max(1, System.currentTimeMillis() - start));
                    call.resolve(ret);
                    return;
                } catch (Throwable ignored) {}
            }
            call.reject("Timeout");
        });
    }

    @PluginMethod
    public void switchProxy(PluginCall call) {
        String tag = call.getString("tag", "");
        if (tag == null || tag.isEmpty()) {
            call.reject("Missing tag");
            return;
        }
        executor.execute(() -> {
            try {
                java.net.URL url = new java.net.URL("http://127.0.0.1:9090/proxies/proxy");
                java.net.HttpURLConnection conn = (java.net.HttpURLConnection) url.openConnection();
                conn.setRequestMethod("PUT");
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setDoOutput(true);
                conn.setConnectTimeout(2000);
                conn.setReadTimeout(2000);
                byte[] body = ("{\"name\":\"" + tag.replace("\"", "") + "\"}").getBytes(java.nio.charset.StandardCharsets.UTF_8);
                conn.getOutputStream().write(body);
                int code = conn.getResponseCode();
                if (code >= 200 && code < 300) {
                    call.resolve();
                    return;
                }
            } catch (Throwable ignored) {}
            call.reject("Switch failed");
        });
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject ret = new JSObject();
        boolean connected = ShadowVpnService.isRunning();
        if (connected) {
            try {
                if (VpnService.prepare(getContext()) != null) {
                    ShadowVpnService.forceMarkRevoked(getContext());
                    connected = false;
                }
            } catch (Throwable ignored) {}
        }
        ret.put("connected", connected);
        ret.put("starting", ShadowVpnService.isStarting());
        ret.put("libboxAvailable", ShadowVpnService.isLibboxAvailable());
        ret.put("connectedAt", connected ? ShadowVpnService.getConnectedAt(getContext()) : 0L);
        ret.put("serverId", connected ? ShadowVpnService.getActiveServerId(getContext()) : "");
        call.resolve(ret);
    }

    @PluginMethod
    public void ping(PluginCall call) {
        String host = call.getString("host", "");
        int port = call.getInt("port", 443);
        if (host == null || host.trim().isEmpty()) {
            call.reject("Missing host");
            return;
        }

        executor.execute(() -> {
            long start = System.currentTimeMillis();
            try (Socket socket = new Socket()) {
                socket.connect(new InetSocketAddress(host.trim(), port), 3000);
                long elapsed = System.currentTimeMillis() - start;
                JSObject ret = new JSObject();
                ret.put("ms", elapsed);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Timeout");
            }
        });
    }

    @PluginMethod
    public void hapticConnect(PluginCall call) {
        try {
            Context ctx = getContext();
            if (ctx == null) {
                call.resolve();
                return;
            }
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am != null && am.getRingerMode() == AudioManager.RINGER_MODE_SILENT) {
                call.resolve();
                return;
            }
            try {
                int hapticEnabled = Settings.System.getInt(ctx.getContentResolver(), Settings.System.HAPTIC_FEEDBACK_ENABLED, 1);
                if (hapticEnabled == 0 && (am == null || am.getRingerMode() != AudioManager.RINGER_MODE_VIBRATE)) {
                    call.resolve();
                    return;
                }
            } catch (Throwable ignored) {}

            Vibrator vibrator = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                if (vm != null) vibrator = vm.getDefaultVibrator();
            } else {
                vibrator = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
            }

            if (vibrator != null && vibrator.hasVibrator()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && !vibrator.hasAmplitudeControl()) {
                    vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK));
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(VibrationEffect.createOneShot(18, 70));
                } else {
                    vibrator.vibrate(18);
                }
            }
        } catch (Throwable ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void fetchSubscription(PluginCall call) {
        String urlStr = call.getString("url", "");
        if (urlStr == null || !(urlStr.trim().startsWith("http://") || urlStr.trim().startsWith("https://"))) {
            call.reject("Invalid subscription URL");
            return;
        }
        executor.execute(() -> {
            java.net.HttpURLConnection conn = null;
            try {
                String currentUrl = urlStr.trim();
                int code = 0;
                for (int hop = 0; hop < 6; hop++) {
                    java.net.URL url = new java.net.URL(currentUrl);
                    conn = (java.net.HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("GET");
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(15000);
                    conn.setRequestProperty("User-Agent", "v2rayNG/1.8.5");
                    conn.setRequestProperty("Accept", "*/*");

                    code = conn.getResponseCode();
                    if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (loc == null || loc.trim().isEmpty()) {
                            call.reject("HTTP " + code + " (empty Location)");
                            return;
                        }
                        java.net.URL resolved = new java.net.URL(url, loc.trim());
                        if ("https".equalsIgnoreCase(url.getProtocol()) && !"https".equalsIgnoreCase(resolved.getProtocol())) {
                            call.reject("Blocked insecure redirect from HTTPS to " + resolved.getProtocol());
                            return;
                        }
                        currentUrl = resolved.toString();
                        continue;
                    }
                    break;
                }

                if (conn == null || code < 200 || code >= 300) {
                    call.reject("HTTP " + code);
                    return;
                }

                java.io.InputStream is = conn.getInputStream();
                java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int n;
                while ((n = is.read(buf)) != -1) {
                    baos.write(buf, 0, n);
                    if (baos.size() > 2 * 1024 * 1024) break;
                }
                is.close();

                String body = new String(baos.toByteArray(), java.nio.charset.StandardCharsets.UTF_8);
                JSObject headers = new JSObject();
                String userinfo = conn.getHeaderField("Subscription-Userinfo");
                if (userinfo != null) headers.put("subscription-userinfo", userinfo);
                String profileTitle = conn.getHeaderField("Profile-Title");
                if (profileTitle != null) headers.put("profile-title", profileTitle);
                String contentDisp = conn.getHeaderField("Content-Disposition");
                if (contentDisp != null) headers.put("content-disposition", contentDisp);

                JSObject ret = new JSObject();
                ret.put("status", code);
                ret.put("headers", headers);
                ret.put("body", body);
                call.resolve(ret);
            } catch (java.net.SocketTimeoutException te) {
                call.reject("Timeout (15s)");
            } catch (javax.net.ssl.SSLException se) {
                call.reject("TLS error: " + (se.getMessage() != null ? se.getMessage() : "SSL"));
            } catch (Throwable t) {
                call.reject(t.getMessage() != null ? t.getMessage() : "Subscription fetch failed");
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private static final java.util.concurrent.ConcurrentHashMap<String, String> APP_ICON_CACHE = new java.util.concurrent.ConcurrentHashMap<>();

    private void savePerAppFromCall(PluginCall call) {
        String mode = call.getString("perAppMode", call.getString("mode", "off"));
        com.getcapacitor.JSArray arr = call.getArray("perAppPackages", call.getArray("packages"));
        java.util.List<String> pkgs = new java.util.ArrayList<>();
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                try {
                    String s = arr.getString(i);
                    if (s != null && !s.trim().isEmpty()) pkgs.add(s.trim());
                } catch (Throwable ignored) {}
            }
        }
        ShadowVpnService.savePerAppConfig(getContext(), mode, pkgs);
    }

    @PluginMethod
    public void savePerAppProxy(PluginCall call) {
        savePerAppFromCall(call);
        call.resolve();
    }

    @PluginMethod
    public void getInstalledApps(PluginCall call) {
        executor.execute(() -> {
            try {
                Context ctx = getContext();
                android.content.pm.PackageManager pm = ctx.getPackageManager();
                String selfPkg = ctx.getPackageName();
                java.util.List<android.content.pm.ApplicationInfo> installed =
                    pm.getInstalledApplications(android.content.pm.PackageManager.GET_META_DATA);

                class AppEntry {
                    final String name;
                    final String pkg;
                    final String icon;
                    AppEntry(String n, String p, String i) { name = n; pkg = p; icon = i; }
                }

                java.util.List<AppEntry> entries = new java.util.ArrayList<>();
                for (android.content.pm.ApplicationInfo ai : installed) {
                    if (ai == null || ai.packageName == null || ai.packageName.equals(selfPkg)) continue;
                    boolean isSystem = (ai.flags & android.content.pm.ApplicationInfo.FLAG_SYSTEM) != 0;
                    boolean hasLauncher = pm.getLaunchIntentForPackage(ai.packageName) != null;
                    if (isSystem && !hasLauncher) continue;

                    CharSequence cs = pm.getApplicationLabel(ai);
                    String label = cs != null ? cs.toString().trim() : ai.packageName;
                    if (label.isEmpty()) label = ai.packageName;

                    String iconB64 = APP_ICON_CACHE.get(ai.packageName);
                    if (iconB64 == null) {
                        iconB64 = encodeAppIconBase64(pm, ai);
                        APP_ICON_CACHE.put(ai.packageName, iconB64);
                    }
                    entries.add(new AppEntry(label, ai.packageName, iconB64));
                }

                java.util.Collections.sort(entries, (a, b) -> a.name.compareToIgnoreCase(b.name));
                com.getcapacitor.JSArray out = new com.getcapacitor.JSArray();
                for (AppEntry e : entries) {
                    JSObject obj = new JSObject();
                    obj.put("name", e.name);
                    obj.put("pkg", e.pkg);
                    obj.put("icon", e.icon);
                    out.put(obj);
                }
                JSObject ret = new JSObject();
                ret.put("apps", out);
                call.resolve(ret);
            } catch (Throwable t) {
                call.reject(t.getMessage() != null ? t.getMessage() : "Failed to list apps");
            }
        });
    }

    @PluginMethod
    public void stopQrPairing(PluginCall call) {
        stopQrPairingInternal();
        if (call != null) call.resolve();
    }

    private void stopQrPairingInternal() {
        qrPairActive = false;
        java.net.ServerSocket sock = qrPairSocket;
        qrPairSocket = null;
        if (sock != null) {
            try { sock.close(); } catch (Throwable ignored) {}
        }
    }

    private String detectLocalLanIp() {
        try {
            java.util.Enumeration<java.net.NetworkInterface> ifaces = java.net.NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                java.net.NetworkInterface ni = ifaces.nextElement();
                String ifName = ni.getName() != null ? ni.getName().toLowerCase() : "";
                if (!ni.isUp() || ni.isLoopback() || ni.isVirtual() || ifName.startsWith("tun") || ifName.startsWith("ppp")) continue;
                java.util.Enumeration<java.net.InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    java.net.InetAddress addr = addrs.nextElement();
                    if (addr instanceof java.net.Inet4Address && !addr.isLoopbackAddress() && addr.isSiteLocalAddress()) {
                        String host = addr.getHostAddress();
                        if (host != null && !host.startsWith("172.19.0.")) {
                            return host;
                        }
                    }
                }
            }
        } catch (Throwable ignored) {}
        return null;
    }

    @PluginMethod
    public void startQrPairing(PluginCall call) {
        stopQrPairingInternal();
        executor.execute(() -> {
            try {
                String ip = detectLocalLanIp();
                if (ip == null || ip.isEmpty()) {
                    call.reject("LAN IP not found");
                    return;
                }
                java.net.ServerSocket server = new java.net.ServerSocket(0);
                server.setSoTimeout(1000);
                qrPairSocket = server;
                qrPairActive = true;
                int port = server.getLocalPort();

                byte[] tokBytes = new byte[8];
                new java.security.SecureRandom().nextBytes(tokBytes);
                StringBuilder tokSb = new StringBuilder();
                for (byte b : tokBytes) tokSb.append(String.format("%02x", b));
                final String expectedToken = tokSb.toString();

                JSObject ret = new JSObject();
                ret.put("url", "shadowpair://http://" + ip + ":" + port + "/pair?t=" + expectedToken);
                call.resolve(ret);

                long deadline = System.currentTimeMillis() + 300_000L;
                while (qrPairActive && !server.isClosed() && System.currentTimeMillis() < deadline) {
                    try (java.net.Socket client = server.accept()) {
                        client.setSoTimeout(5000);
                        java.io.InputStream is = client.getInputStream();
                        java.io.ByteArrayOutputStream hdrBuf = new java.io.ByteArrayOutputStream();
                        int prev3 = 0, prev2 = 0, prev1 = 0, cur;
                        int headerBytes = 0;
                        while ((cur = is.read()) != -1 && headerBytes < 16384) {
                            hdrBuf.write(cur);
                            headerBytes++;
                            if (prev3 == '\r' && prev2 == '\n' && prev1 == '\r' && cur == '\n') {
                                break;
                            }
                            prev3 = prev2; prev2 = prev1; prev1 = cur;
                        }
                        String hdrStr = hdrBuf.toString(java.nio.charset.StandardCharsets.UTF_8.name());
                        String firstLine = hdrStr.split("\r\n")[0];
                        int contentLen = 0;
                        for (String line : hdrStr.split("\r\n")) {
                            int idx = line.indexOf(':');
                            if (idx > 0 && line.substring(0, idx).trim().equalsIgnoreCase("Content-Length")) {
                                try { contentLen = Math.min(512 * 1024, Integer.parseInt(line.substring(idx + 1).trim())); } catch (Throwable ignored) {}
                            }
                        }
                        java.io.OutputStream os = client.getOutputStream();
                        if (firstLine.startsWith("OPTIONS ")) {
                            os.write("HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nConnection: close\r\n\r\n".getBytes(java.nio.charset.StandardCharsets.UTF_8));
                            os.flush();
                            continue;
                        }
                        if (firstLine.startsWith("POST ") && firstLine.contains("t=" + expectedToken) && contentLen > 0) {
                            byte[] bodyBytes = new byte[contentLen];
                            int off = 0;
                            while (off < contentLen) {
                                int n = is.read(bodyBytes, off, contentLen - off);
                                if (n == -1) break;
                                off += n;
                            }
                            String bodyJson = new String(bodyBytes, 0, off, java.nio.charset.StandardCharsets.UTF_8);
                            JSObject ev = new JSObject();
                            ev.put("payloadJson", bodyJson);
                            notifyListeners("qrPairReceived", ev, false);
                            os.write("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{\"ok\":true}".getBytes(java.nio.charset.StandardCharsets.UTF_8));
                            os.flush();
                            stopQrPairingInternal();
                            break;
                        }
                        os.write("HTTP/1.1 400 Bad Request\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{\"ok\":false}".getBytes(java.nio.charset.StandardCharsets.UTF_8));
                        os.flush();
                    } catch (java.net.SocketTimeoutException ignored) {
                    } catch (Throwable ignored) {
                        break;
                    }
                }
            } catch (Throwable t) {
                call.reject(t.getMessage() != null ? t.getMessage() : "Failed to start QR pairing");
            }
        });
    }

    private boolean isPrivateLanHost(String host) {
        if (host == null) return false;
        if ("127.0.0.1".equals(host) || "localhost".equalsIgnoreCase(host)) return true;
        String[] parts = host.split("\\.");
        if (parts.length != 4) return false;
        try {
            int a = Integer.parseInt(parts[0]);
            int b = Integer.parseInt(parts[1]);
            int c = Integer.parseInt(parts[2]);
            int d = Integer.parseInt(parts[3]);
            if (a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255) return false;
            if (a == 10) return true;
            if (a == 192 && b == 168) return true;
            if (a == 172 && b >= 16 && b <= 31) return true;
        } catch (NumberFormatException ignored) {}
        return false;
    }

    @PluginMethod
    public void sendQrPairing(PluginCall call) {
        String targetUrl = call.getString("targetUrl", "");
        String payloadJson = call.getString("payloadJson", "");
        if (targetUrl == null || !(targetUrl.startsWith("http://") || targetUrl.startsWith("https://")) || payloadJson == null || payloadJson.isEmpty()) {
            call.reject("Invalid pairing parameters");
            return;
        }
        executor.execute(() -> {
            try {
                java.net.URL url = new java.net.URL(targetUrl);
                String host = url.getHost();
                int port = url.getPort() > 0 ? url.getPort() : 80;
                if (!isPrivateLanHost(host)) {
                    call.reject("Only private LAN addresses are allowed for QR pairing");
                    return;
                }
                String path = url.getFile();
                if (path == null || path.isEmpty()) path = "/";
                byte[] bodyBytes = payloadJson.getBytes(java.nio.charset.StandardCharsets.UTF_8);

                try (java.net.Socket sock = new java.net.Socket()) {
                    sock.connect(new java.net.InetSocketAddress(host, port), 8000);
                    sock.setSoTimeout(8000);
                    StringBuilder req = new StringBuilder();
                    req.append("POST ").append(path).append(" HTTP/1.1\r\n");
                    req.append("Host: ").append(host).append(":").append(port).append("\r\n");
                    req.append("Content-Type: application/json; charset=UTF-8\r\n");
                    req.append("Content-Length: ").append(bodyBytes.length).append("\r\n");
                    req.append("Connection: close\r\n\r\n");
                    java.io.OutputStream os = sock.getOutputStream();
                    os.write(req.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
                    os.write(bodyBytes);
                    os.flush();

                    java.io.BufferedReader br = new java.io.BufferedReader(
                        new java.io.InputStreamReader(sock.getInputStream(), java.nio.charset.StandardCharsets.UTF_8)
                    );
                    String statusLine = br.readLine();
                    int code = 0;
                    if (statusLine != null) {
                        String[] tok = statusLine.trim().split("\\s+");
                        if (tok.length >= 2) {
                            try { code = Integer.parseInt(tok[1]); } catch (NumberFormatException ignored) {}
                        }
                    }
                    if (code >= 200 && code < 300) {
                        JSObject ret = new JSObject();
                        ret.put("ok", true);
                        call.resolve(ret);
                    } else {
                        call.reject("HTTP " + code);
                    }
                }
            } catch (java.net.SocketTimeoutException te) {
                call.reject("TIMEOUT: " + (te.getMessage() != null ? te.getMessage() : "Connection timed out"));
            } catch (java.net.ConnectException ce) {
                call.reject("CONNECT_FAILED: " + (ce.getMessage() != null ? ce.getMessage() : "Connection refused"));
            } catch (Throwable t) {
                call.reject("NETWORK_ERROR: " + (t.getMessage() != null ? t.getMessage() : t.toString()));
            }
        });
    }

    private static final String KEY_WEB_STATE = "web_state_json_v1";

    @PluginMethod
    public void saveSecureState(PluginCall call) {
        String stateJson = call.getString("stateJson", "");
        try {
            if (stateJson == null || stateJson.isEmpty()) {
                ShadowSecureStore.remove(getContext(), KEY_WEB_STATE);
            } else {
                ShadowSecureStore.putString(getContext(), KEY_WEB_STATE, stateJson);
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Throwable t) {
            call.reject("Failed to save secure state");
        }
    }

    @PluginMethod
    public void loadSecureState(PluginCall call) {
        try {
            String stateJson = ShadowSecureStore.getString(getContext(), KEY_WEB_STATE, "");
            JSObject ret = new JSObject();
            ret.put("stateJson", stateJson != null ? stateJson : "");
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("stateJson", "");
            call.resolve(ret);
        }
    }

    private String encodeAppIconBase64(android.content.pm.PackageManager pm, android.content.pm.ApplicationInfo ai) {
        try {
            android.graphics.drawable.Drawable d = pm.getApplicationIcon(ai);
            int size = 64;
            android.graphics.Bitmap bmp = android.graphics.Bitmap.createBitmap(size, size, android.graphics.Bitmap.Config.ARGB_8888);
            android.graphics.Canvas canvas = new android.graphics.Canvas(bmp);
            d.setBounds(0, 0, size, size);
            d.draw(canvas);
            java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
            bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 85, baos);
            bmp.recycle();
            return "data:image/png;base64," + android.util.Base64.encodeToString(baos.toByteArray(), android.util.Base64.NO_WRAP);
        } catch (Throwable ignored) {
            return "";
        }
    }
}
