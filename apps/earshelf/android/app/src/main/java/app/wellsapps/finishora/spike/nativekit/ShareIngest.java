package app.wellsapps.finishora.spike.nativekit;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Turns ACTION_SEND(_MULTIPLE) share intents into the JSON payloads the web layer
 * already understands, and stages shared streams into app-private storage at once.
 * The spike manifest declares NO storage permission on purpose: intake is copy-in, and
 * the web layer only ever receives copies (never content:// URIs).
 *
 * Classification mirrors packages/core parseShare: text carrying a URL becomes a url
 * share, plain text becomes a text share, streams become staged files.
 */
public final class ShareIngest {

    /** Private staging directory under filesDir; wiped by clearSharedFiles(). */
    static final String SHARE_DIR = "spike-shares";

    private static final Pattern URL = Pattern.compile("https?://[^\\s<>\"']+", Pattern.CASE_INSENSITIVE);

    private ShareIngest() { }

    /**
     * Classifies a share intent, or returns null when the intent is not a share.
     * For stream shares the returned object carries a "streams" array of Uri strings;
     * the caller copies them into private storage and replaces it with a "files" array.
     */
    public static JSONObject classify(Intent intent) throws JSONException {
        if (intent == null) return null;
        String action = intent.getAction();
        boolean send = Intent.ACTION_SEND.equals(action);
        boolean sendMultiple = Intent.ACTION_SEND_MULTIPLE.equals(action);
        if (!send && !sendMultiple) return null;

        List<Uri> streams = new ArrayList<>();
        if (sendMultiple) {
            ArrayList<Uri> many = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (many != null) streams.addAll(many);
        } else {
            Uri one = readStreamExtra(intent);
            if (one != null) streams.add(one);
        }

        JSONObject out = new JSONObject();
        if (!streams.isEmpty()) {
            JSONArray uris = new JSONArray();
            for (Uri uri : streams) uris.put(uri.toString());
            out.put("kind", "files");
            out.put("streams", uris);
            String caption = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (caption != null && !caption.isEmpty()) out.put("text", caption); // kept for the diagnostics panel
            return out;
        }

        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        String title = intent.getStringExtra(Intent.EXTRA_TITLE);
        if (title == null || title.isEmpty()) title = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        String url = text == null ? null : firstUrl(text);
        if (url != null) {
            out.put("kind", "url");
            out.put("url", url);
            return out;
        }
        if (text != null && !text.isEmpty()) {
            out.put("kind", "text");
            out.put("text", text);
            if (title != null && !title.isEmpty()) out.put("title", title);
            return out;
        }
        return null;
    }

    @SuppressWarnings("deprecation")
    private static Uri readStreamExtra(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
        }
        return intent.getParcelableExtra(Intent.EXTRA_STREAM);
    }

    /** Copies share stream URIs into private storage and returns their metadata. */
    public static List<JSONObject> copyStreams(Context ctx, List<Uri> uris) throws IOException, JSONException {
        File dir = shareDir(ctx);
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("Could not create the private share folder.");
        ContentResolver resolver = ctx.getContentResolver();
        List<JSONObject> out = new ArrayList<>();
        for (Uri uri : uris) {
            String name = displayName(resolver, uri);
            String mime = resolver.getType(uri);
            if (mime == null || mime.isEmpty()) mime = "application/octet-stream";
            File dest = new File(dir, UUID.randomUUID().toString());
            long bytes = 0;
            try (InputStream in = resolver.openInputStream(uri); OutputStream copy = new BufferedOutputStream(new FileOutputStream(dest))) {
                if (in == null) throw new IOException("Could not open the shared content: " + uri);
                byte[] chunk = new byte[16384];
                int n;
                while ((n = in.read(chunk)) > 0) {
                    copy.write(chunk, 0, n);
                    bytes += n;
                }
            }
            JSONObject meta = new JSONObject();
            meta.put("name", name);
            meta.put("mime", mime);
            meta.put("path", dest.getName());
            meta.put("bytes", bytes);
            out.add(meta);
        }
        return out;
    }

    /** Reads a staged share file back. The path must be inside the private share folder. */
    public static byte[] readStaged(Context ctx, String path) throws IOException {
        File file = stagedFile(ctx, path);
        if (!file.exists()) throw new IOException("That shared file is no longer staged.");
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (FileInputStream in = new FileInputStream(file)) {
            byte[] chunk = new byte[16384];
            int n;
            while ((n = in.read(chunk)) > 0) bytes.write(chunk, 0, n);
        }
        return bytes.toByteArray();
    }

    /** Deletes one staged copy (intake copies are single-use). */
    static void deleteStaged(Context ctx, String path) {
        try {
            File file = stagedFile(ctx, path);
            if (file.exists()) file.delete();
        } catch (IOException | SecurityException ignored) {
            // A leftover copy is swept by clearSharedFiles(); never crash over cleanup.
        }
    }

    /** Deletes every staged share file (the intake copy is single-use). */
    public static void clearSharedFiles(Context ctx) {
        File dir = shareDir(ctx);
        File[] children = dir.listFiles();
        if (children != null) for (File child : children) child.delete();
        dir.delete();
    }

    static File shareDir(Context ctx) {
        return new File(ctx.getFilesDir(), SHARE_DIR);
    }

    private static File stagedFile(Context ctx, String path) throws IOException {
        if (path == null || path.isEmpty()) throw new SecurityException("A staged file path is required.");
        File dir = shareDir(ctx);
        File file = new File(dir, path);
        if (!file.getCanonicalPath().startsWith(dir.getCanonicalPath() + File.separator)) {
            throw new SecurityException("The staged file path escapes the private share folder.");
        }
        return file;
    }

    private static String displayName(ContentResolver resolver, Uri uri) {
        Cursor cursor = null;
        try {
            cursor = resolver.query(uri, null, null, null, null);
            if (cursor != null) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0 && cursor.moveToFirst() && cursor.getString(idx) != null) return cursor.getString(idx);
            }
        } catch (RuntimeException ignored) {
            // Some providers deny metadata queries; fall through to the last segment.
        } finally {
            if (cursor != null) cursor.close();
        }
        String last = uri.getLastPathSegment();
        return last == null ? "shared-file" : last;
    }

    private static String firstUrl(String text) {
        Matcher m = URL.matcher(text);
        return m.find() ? m.group() : null;
    }
}
