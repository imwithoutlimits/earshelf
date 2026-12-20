package app.wellsapps.finishora.spike.audio;

import java.util.ArrayList;
import java.util.List;

/**
 * One server audio chunk handed to the session (spike work item 3): an https CDN URL
 * or a copy staged into the app cache from the WebView's IndexedDB, plus its utterance
 * time map ({index, startMs}) used to follow along and to chain the next chunk.
 */
final class NativeChunk {

    static final class ItemRef {
        final int index;
        final long startMs;

        ItemRef(int index, long startMs) {
            this.index = index;
            this.startMs = startMs;
        }
    }

    final String url;
    final String localPath;
    final List<ItemRef> items;
    final long durationMs;
    final int firstIndex;
    final int lastIndex;

    NativeChunk(String url, String localPath, List<ItemRef> items, long durationMs) {
        this.url = url;
        this.localPath = localPath;
        this.items = items == null ? new ArrayList<>() : items;
        this.durationMs = durationMs;
        this.firstIndex = this.items.isEmpty() ? Integer.MAX_VALUE : this.items.get(0).index;
        int last = -1;
        for (ItemRef it : this.items) {
            if (it.index > last) last = it.index;
        }
        this.lastIndex = last;
    }
}
