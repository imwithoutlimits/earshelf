package app.wellsapps.wellgems.spike.nativekit;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/**
 * Keystore-backed secure store: AES-256-GCM with a key that never leaves
 * AndroidKeyStore, ciphertext in files/secure-store.json. That file is excluded
 * from cloud backup and device transfer in backup_rules.xml /
 * data_extraction_rules.xml, and the key itself is not backupable at all — a
 * restored device must sign in again.
 *
 * The WellGems counterpart of the Finishora spike's SecureStore (same design,
 * its own key alias so the two spike apps can be installed side by side).
 */
public final class SecureStore {

    private static final String KEY_ALIAS = "wellgems-spike-secure-store";
    private static final String FILE_NAME = "secure-store.json";

    private final File file;

    public SecureStore(Context context) {
        this.file = new File(context.getFilesDir(), FILE_NAME);
    }

    public synchronized void put(String key, String value) throws Exception {
        JSONObject root = read();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, secretKey());
        byte[] iv = cipher.getIV();
        byte[] ciphertext = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        JSONObject entry = new JSONObject();
        entry.put("iv", Base64.encodeToString(iv, Base64.NO_WRAP));
        entry.put("ct", Base64.encodeToString(ciphertext, Base64.NO_WRAP));
        root.put(key, entry);
        write(root);
    }

    public synchronized String get(String key) {
        try {
            JSONObject entry = read().optJSONObject(key);
            if (entry == null) return null;
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secretKey(),
                    new GCMParameterSpec(128, Base64.decode(entry.getString("iv"), Base64.NO_WRAP)));
            byte[] plain = cipher.doFinal(Base64.decode(entry.getString("ct"), Base64.NO_WRAP));
            return new String(plain, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null; // key rotated / restored ciphertext: treat as signed out
        }
    }

    public synchronized void remove(String key) {
        try {
            JSONObject root = read();
            root.remove(key);
            write(root);
        } catch (Exception ignored) {
            // Already gone is the desired end state.
        }
    }

    private JSONObject read() throws Exception {
        if (!file.exists()) return new JSONObject();
        String text = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
        return text.trim().isEmpty() ? new JSONObject() : new JSONObject(text);
    }

    private void write(JSONObject root) throws Exception {
        File tmp = new File(file.getParentFile(), FILE_NAME + ".tmp");
        Files.write(tmp.toPath(), root.toString().getBytes(StandardCharsets.UTF_8));
        if (!tmp.renameTo(file)) {
            Files.write(file.toPath(), root.toString().getBytes(StandardCharsets.UTF_8));
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    private SecretKey secretKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            return ((KeyStore.SecretKeyEntry) keyStore.getEntry(KEY_ALIAS, null)).getSecretKey();
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return generator.generateKey();
    }
}
