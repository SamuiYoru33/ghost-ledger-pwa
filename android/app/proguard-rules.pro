# Keep JavascriptInterface methods intact
-keepclassmembers class com.samuiyoru.ghostledger.MainActivity$GhostJsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
