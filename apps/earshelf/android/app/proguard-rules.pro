# Finishora Capacitor 9 spike R8 rules.

# Capacitor plugin bridge is reflection-based; keep the bridge surface.
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.annotation.CapacitorPlugin <init>();
    @com.getcapacitor.annotation.PluginMethod <methods>;
}

# The spike's own plugins are registered by name from MainActivity, and Media3
# references the service class from the manifest. Keep the app package whole;
# revisit when this graduates out of spike into packages/native.
-keep class app.wellsapps.finishora.spike.** { *; }

# --- Notes -------------------------------------------------------------------
# Media3 ships consumer rules (media3-session keeps the MediaSessionService
# surface). ExoPlayer's default DataSource factory is kept by its own rules.
# WebView JS interfaces are kept by Capacitor's bundled rules.
# If R8 strips something at runtime, capture the stacktrace and add a targeted
# rule here; never disable minify to make it go away (spec section 7: R8
# stripping is a named spike risk that must be exercised, not avoided).
