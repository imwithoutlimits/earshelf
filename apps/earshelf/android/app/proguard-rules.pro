# Finishora spike - R8 rules.
# The spike keeps its own package whole: plugin classes are looked up by the Capacitor
# bridge through generated registration code, and the spike is sized to not care.
-keep class app.wellsapps.finishora.spike.** { *; }

# JS-callable plugin methods are found through Capacitor annotations; keep annotated members.
# (com.getcapacitor is Capacitor 9's actual annotation namespace; the scaffold's io.capacitor
# reference was a namespace slip and is corrected here.)
-keepclasseswithmembernames class * { @com.getcapacitor.annotation.PluginMethod <methods>; }

# QueueModel payload classes are serialized to the JS bridge by field name.
-keepclassmembers class app.wellsapps.finishora.spike.audio.model.** { <fields>; }

# Media3 and ExoPlayer ship their own consumer rules in their AARs; nothing extra needed.
