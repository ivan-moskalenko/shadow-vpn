package com.yozhvpn.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Hardware-backed Android Keystore (AES-256-GCM) encrypted key-value store.
 * Protects VLESS links, subscription URLs, and sing-box configs at rest.
 */
public final class ShadowSecureStore {
    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String KEY_ALIAS = "shadow_vpn_master_aes_v1";
    private static final String SECURE_PREFS_NAME = "shadow_vpn_secure_prefs";
    private static final String PREFIX_V1 = "v1:";
    private static final int GCM_IV_LEN = 12;
    private static final int GCM_TAG_BITS = 128;

    private ShadowSecureStore() {}

    private static synchronized SecretKey getOrCreateKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
        ks.load(null);
        KeyStore.Entry entry = ks.getEntry(KEY_ALIAS, null);
        if (entry instanceof KeyStore.SecretKeyEntry) {
            return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build();
        kg.init(spec);
        return kg.generateKey();
    }

    public static synchronized void putString(Context ctx, String key, String value) {
        if (ctx == null || key == null) return;
        SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE);
        if (value == null) {
            prefs.edit().remove(key).apply();
            return;
        }
        try {
            SecretKey secretKey = getOrCreateKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, secretKey);
            byte[] iv = cipher.getIV();
            byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            ByteBuffer bb = ByteBuffer.allocate(iv.length + encrypted.length);
            bb.put(iv);
            bb.put(encrypted);
            String encoded = PREFIX_V1 + Base64.encodeToString(bb.array(), Base64.NO_WRAP);
            prefs.edit().putString(key, encoded).apply();
        } catch (Throwable ignored) {}
    }

    public static synchronized String getString(Context ctx, String key, String fallback) {
        if (ctx == null || key == null) return fallback;
        SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(key, null);
        if (raw == null || !raw.startsWith(PREFIX_V1)) {
            return fallback;
        }
        try {
            byte[] payload = Base64.decode(raw.substring(PREFIX_V1.length()), Base64.NO_WRAP);
            if (payload.length <= GCM_IV_LEN) return fallback;
            SecretKey secretKey = getOrCreateKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            GCMParameterSpec spec = new GCMParameterSpec(GCM_TAG_BITS, payload, 0, GCM_IV_LEN);
            cipher.init(Cipher.DECRYPT_MODE, secretKey, spec);
            byte[] decrypted = cipher.doFinal(payload, GCM_IV_LEN, payload.length - GCM_IV_LEN);
            return new String(decrypted, StandardCharsets.UTF_8);
        } catch (Throwable ignored) {
            return fallback;
        }
    }

    public static synchronized void remove(Context ctx, String key) {
        if (ctx == null || key == null) return;
        ctx.getApplicationContext().getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE)
            .edit().remove(key).apply();
    }
}
