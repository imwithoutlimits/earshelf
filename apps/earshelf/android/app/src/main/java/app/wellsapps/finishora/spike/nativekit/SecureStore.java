package app.wellsapps.finishora.spike.nativekit;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.util.Base64;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Spike credential store for the Finishora shell (spike work item 2).
 *
 * Values are encrypted with AES-256-GCM; the wrapping key is generated inside
 * AndroidKeyStore and never leaves it. Ciphertext lives in one JSON file inside the
 * app-private files directory, which Auto Backup excludes (backup_rules.xml). This is
 * the spike's proof that Better Auth session tokens can be held safely in a Capacitor
 * shell (docs/android-spike/AUTH-MAP.md); it is deliberately NOT a general Keychain
 * API, and it holds nothing but what the spike's JS layer writes into it.
 */
public final class SecureStore {

    static final String KEY_ALIAS = "finishora-spike-aes";
    private static final String FILE_NAME = "secure-store.json";
    private static final int IV_BYTES = 12;
    private static final int GCM_TAG_BITS = 128;

    private SecureStore() { }

    public static void put(Context ctx, String key, String value) throws GeneralSecurityException, IOException, JSONException {
        if (key == null || key.isEmpty()) throw new IllegalArgumentException("A key is required.");
        if (value == null) throw new IllegalArgumentException("A value is required.");
        byte[] iv = new byte[IV_BYTES];
        new SecureRandom().nextBytes(iv);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, loadOrCreateKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
        byte[] ciphertext = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        JSONObject store = readStore(ctx);
        JSONObject entry = new JSONObject();
        entry.put("iv", Base64.encodeToString(iv, Base64.NO_WRAP));
        entry.put("ct", Base64.encodeToString(ciphertext, Base64.NO_WRAP));
        store.put(key, entry);
        writeStore(ctx, store);
    }

    /** Returns the decrypted value, or null when the key is unknown. */
    public static String get(Context ctx, String key) throws GeneralSecurityException, IOException, JSONException {
        JSONObject entry = readStore(ctx).optJSONObject(key);
        if (entry == null) return null;
        byte[] iv = Base64.decode(entry.getString("iv"), Base64.NO_WRAP);
        byte[] ciphertext = Base64.decode(entry.getString("ct"), Base64.NO_WRAP);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, loadOrCreateKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
        return new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8);
    }

    public static void remove(Context ctx, String key) throws IOException, JSONException {
        JSONObject store = readStore(ctx);
        if (!store.has(key)) return;
        store.remove(key);
        writeStore(ctx, store);
    }

    public static List<String> keys(Context ctx) throws IOException, JSONException {
        List<String> out = new ArrayList<>();
        Iterator<String> it = readStore(ctx).keys();
        while (it.hasNext()) out.add(it.next());
        Collections.sort(out);
        return out;
    }

    /** Drops the ciphertext file AND the Keystore key, so a wipe is provably complete. */
    public static void clear(Context ctx) throws GeneralSecurityException, IOException {
        File file = storeFile(ctx);
        if (file.exists() && !file.delete()) throw new IOException("Could not delete the secure store.");
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) ks.deleteEntry(KEY_ALIAS);
    }

    private static SecretKey loadOrCreateKey() throws GeneralSecurityException {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        }
        KeyGenerator generator = KeyGenerator.getInstance("AES");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyGenParameterSpec.PURPOSE_ENCRYPT | KeyGenParameterSpec.PURPOSE_DECRYPT)
                .setBlockModes(KeyGenParameterSpec.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyGenParameterSpec.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return generator.generateKey();
    }

    private static File storeFile(Context ctx) {
        return new File(ctx.getFilesDir(), FILE_NAME);
    }

    private static JSONObject readStore(Context ctx) throws IOException, JSONException {
        File file = storeFile(ctx);
        if (!file.exists()) return new JSONObject();
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (FileInputStream in = new FileInputStream(file)) {
            byte[] chunk = new byte[8192];
            int n;
            while ((n = in.read(chunk)) > 0) bytes.write(chunk, 0, n);
        }
        String json = new String(bytes.toByteArray(), StandardCharsets.UTF_8).trim();
        return json.isEmpty() ? new JSONObject() : new JSONObject(json);
    }

    private static void writeStore(Context ctx, JSONObject store) throws IOException {
        File file = storeFile(ctx);
        File tmp = new File(ctx.getFilesDir(), FILE_NAME + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(store.toString().getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        }
        if (!tmp.renameTo(file)) {
            // renameTo over an existing target can fail on some file systems: replace explicitly.
            if (file.exists() && !file.delete()) throw new IOException("Could not replace the secure store.");
            if (!tmp.renameTo(file)) throw new IOException("Could not persist the secure store.");
        }
    }
}
