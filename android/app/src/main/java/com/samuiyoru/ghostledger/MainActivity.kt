package com.samuiyoru.ghostledger

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.DocumentsContract
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var rootLayout: LinearLayout
    private lateinit var topInsetSpacer: View
    private lateinit var bottomInsetSpacer: View
    private var lastImeVisible: Boolean = false
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingBackupContent: String? = null
    private var isDarkTheme: Boolean = false
    private var pendingSelfTestDelaySec: Int = 0
    private val mainHandler = Handler(Looper.getMainLooper())

    private val notifPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            if (pendingSelfTestDelaySec > 0) {
                val delay = pendingSelfTestDelaySec
                pendingSelfTestDelaySec = 0
                triggerSelfTestDelayed(delay)
            }
            val enabled = CaptureQueueStore.isEveningReminderEnabled(applicationContext)
            val hour = CaptureQueueStore.getEveningReminderHour(applicationContext)
            if (enabled) {
                EveningReminderReceiver.scheduleEveningReminder(applicationContext, true, hour)
            }
        } else {
            pendingSelfTestDelaySec = 0
        }
        webView.post {
            webView.evaluateJavascript("if (window.renderAndroidCaptureUI) { window.renderAndroidCaptureUI(); }", null)
        }
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = filePathCallback
        filePathCallback = null
        if (cb == null) return@registerForActivityResult

        val data = result.data
        if (result.resultCode != RESULT_OK || data == null) {
            cb.onReceiveValue(null)
            return@registerForActivityResult
        }

        val uris = mutableListOf<Uri>()
        val clip = data.clipData
        if (clip != null) {
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i)?.uri?.let { uris.add(it) }
            }
        } else {
            data.data?.let { uris.add(it) }
        }
        cb.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
    }

    private val createBackupLauncher = registerForActivityResult(
        ActivityResultContracts.CreateDocument("application/json")
    ) { uri ->
        val content = pendingBackupContent
        pendingBackupContent = null
        if (uri != null && content != null) {
            try {
                contentResolver.openOutputStream(uri, "wt")?.use { out ->
                    out.write(content.toByteArray(Charsets.UTF_8))
                    out.flush()
                }
            } catch (_: Exception) {
            }
        }
    }

    private val openBackupLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri == null) return@registerForActivityResult
        try {
            val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() }
            if (bytes == null || bytes.isEmpty()) {
                webView.post {
                    webView.evaluateJavascript(
                        "if (window.__ghostOnAndroidBackupRead) { window.__ghostOnAndroidBackupRead('', '', '备份文件为空'); }",
                        null
                    )
                }
                return@registerForActivityResult
            }
            val b64 = android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
            val safeName = (uri.lastPathSegment ?: "backup.json").substringAfterLast('/').take(80)
                .replace("\\", "\\\\").replace("'", "\\'")
            webView.post {
                webView.evaluateJavascript(
                    "if (window.__ghostOnAndroidBackupRead) { window.__ghostOnAndroidBackupRead('$safeName', '$b64', ''); }",
                    null
                )
            }
        } catch (e: Exception) {
            val err = (e.message ?: "读取文件失败").take(80).replace("\\", "\\\\").replace("'", "\\'")
            webView.post {
                webView.evaluateJavascript(
                    "if (window.__ghostOnAndroidBackupRead) { window.__ghostOnAndroidBackupRead('', '', '$err'); }",
                    null
                )
            }
        }
    }

    private val autoBackupFolderLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocumentTree()
    ) { treeUri ->
        if (treeUri != null) {
            try {
                val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                contentResolver.takePersistableUriPermission(treeUri, flags)
                val label = formatTreeFolderLabel(treeUri)
                CaptureQueueStore.setAutoBackupFolder(applicationContext, treeUri.toString(), label)
                webView.post {
                    webView.evaluateJavascript(
                        "if (window.__ghostOnAutoBackupFolderPicked) { window.__ghostOnAutoBackupFolderPicked(true); }",
                        null
                    )
                }
            } catch (_: Exception) {
                webView.post {
                    webView.evaluateJavascript(
                        "if (window.__ghostOnAutoBackupFolderPicked) { window.__ghostOnAutoBackupFolderPicked(false); }",
                        null
                    )
                }
            }
        }
    }

    private val captureReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            notifyWebQueueUpdated(silentWhenEmpty = true)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        val systemDark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val initialDark = CaptureQueueStore.getLastThemeDark(applicationContext) ?: systemDark
        applySystemBarsTheme(initialDark)

        EveningReminderReceiver.ensureChannels(applicationContext)
        if (CaptureQueueStore.isEveningReminderEnabled(applicationContext)) {
            EveningReminderReceiver.scheduleEveningReminder(
                applicationContext,
                true,
                CaptureQueueStore.getEveningReminderHour(applicationContext)
            )
        }

        val bgColor = if (initialDark) Color.parseColor("#15141B") else Color.parseColor("#EFEBF5")
        val navBarBg = if (initialDark) Color.parseColor("#1E1C27") else Color.parseColor("#FCFAF8")

        rootLayout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(bgColor)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }
        topInsetSpacer = View(this).apply {
            setBackgroundColor(bgColor)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0)
        }
        webView = WebView(this).apply {
            setBackgroundColor(bgColor)
            setPadding(0, 0, 0, 0)
            overScrollMode = View.OVER_SCROLL_NEVER
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        }
        bottomInsetSpacer = View(this).apply {
            setBackgroundColor(navBarBg)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0)
        }

        rootLayout.addView(topInsetSpacer)
        rootLayout.addView(webView)
        rootLayout.addView(bottomInsetSpacer)
        setContentView(rootLayout)

        ViewCompat.setOnApplyWindowInsetsListener(rootLayout) { container, windowInsets ->
            val sysBars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
            val topH = sysBars.top
            val bottomH = maxOf(sysBars.bottom, ime.bottom)
            lastImeVisible = ime.bottom > sysBars.bottom

            container.setPadding(sysBars.left, 0, sysBars.right, 0)
            val topLp = topInsetSpacer.layoutParams
            if (topLp.height != topH) {
                topLp.height = topH
                topInsetSpacer.layoutParams = topLp
            }
            val botLp = bottomInsetSpacer.layoutParams
            if (botLp.height != bottomH) {
                botLp.height = bottomH
                bottomInsetSpacer.layoutParams = botLp
            }
            updateSpacerColors()
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(rootLayout)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            textZoom = 100
            cacheMode = WebSettings.LOAD_NO_CACHE
            mediaPlaybackRequiresUserGesture = true
        }
        webView.setInitialScale(0)
        // Clear HTTP resource cache only (never touches localStorage / IndexedDB) so APK updates never serve stale CSS/JS
        webView.clearCache(true)

        webView.addJavascriptInterface(GhostJsBridge(), "GhostAndroid")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                val res = assetLoader.shouldInterceptRequest(request.url) ?: return null
                val path = request.url.path.orEmpty()
                if (path.endsWith(".mjs", ignoreCase = true) || path.endsWith(".js", ignoreCase = true)) {
                    res.mimeType = "application/javascript"
                }
                val headers = HashMap<String, String>()
                res.responseHeaders?.let { headers.putAll(it) }
                headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
                res.responseHeaders = headers
                return res
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback

                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                }
                return try {
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    this@MainActivity.filePathCallback = null
                    false
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(function(){ return window.__ghostHandleBack ? window.__ghostHandleBack() : false; })()"
                ) { result ->
                    if (result != "true") {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            }
        })

        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
    }

    override fun onResume() {
        super.onResume()
        val filter = IntentFilter(PaymentNotificationListener.ACTION_NEW_CAPTURE)
        ContextCompat.registerReceiver(
            this,
            captureReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
        if (isListenerEnabled()) {
            if (PaymentNotificationListener.isServiceLive()) {
                PaymentNotificationListener.scanActiveNotificationsNow(tryCapture = true)
            } else {
                requestServiceRebind(forceToggle = false)
            }
        }
        notifyWebQueueUpdated(silentWhenEmpty = true)
    }

    override fun onPause() {
        super.onPause()
        try {
            unregisterReceiver(captureReceiver)
        } catch (_: Exception) {
        }
    }

    private fun triggerSelfTestDelayed(delaySeconds: Int) {
        val safeSec = delaySeconds.coerceIn(1, 20)
        // Schedule via BOTH AlarmManager (works even if user switches to home screen) and Handler fallback
        EveningReminderReceiver.scheduleSelfTestNotification(applicationContext, safeSec)
        mainHandler.postDelayed({
            // Only fires if alarm didn't already run or app is foregrounded; notification ID deduplicates cleanly
            EveningReminderReceiver.postSelfTestNow(applicationContext)
        }, (safeSec * 1000L) + 400L)
    }

    private fun updateSpacerColors() {
        val bgColor = if (isDarkTheme) Color.parseColor("#15141B") else Color.parseColor("#EFEBF5")
        val navBarBg = if (isDarkTheme) Color.parseColor("#1E1C27") else Color.parseColor("#FCFAF8")
        if (::rootLayout.isInitialized) rootLayout.setBackgroundColor(bgColor)
        if (::topInsetSpacer.isInitialized) topInsetSpacer.setBackgroundColor(bgColor)
        if (::bottomInsetSpacer.isInitialized) {
            bottomInsetSpacer.setBackgroundColor(if (lastImeVisible) bgColor else navBarBg)
        }
    }

    private fun applySystemBarsTheme(dark: Boolean) {
        isDarkTheme = dark
        val bgColor = if (dark) Color.parseColor("#15141B") else Color.parseColor("#EFEBF5")
        val navBarBg = if (dark) Color.parseColor("#1E1C27") else Color.parseColor("#FCFAF8")
        @Suppress("DEPRECATION")
        window.statusBarColor = bgColor
        @Suppress("DEPRECATION")
        window.navigationBarColor = navBarBg
        window.decorView.setBackgroundColor(bgColor)
        if (::webView.isInitialized) {
            webView.setBackgroundColor(bgColor)
        }
        updateSpacerColors()
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = !dark
        controller.isAppearanceLightNavigationBars = !dark
    }

    private fun hasPersistedAutoBackupPermission(uriStr: String): Boolean {
        if (uriStr.isBlank()) return false
        return try {
            val target = Uri.parse(uriStr)
            contentResolver.persistedUriPermissions.any { perm ->
                perm.uri == target && perm.isWritePermission
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun formatTreeFolderLabel(treeUri: Uri): String {
        val raw = try {
            DocumentsContract.getTreeDocumentId(treeUri)
        } catch (_: Exception) {
            treeUri.lastPathSegment ?: "已选文件夹"
        }
        val cleaned = raw.substringAfter("primary:", raw).trim('/').ifBlank { "手机内部存储" }
        return cleaned.take(64)
    }

    private fun writeTextToTreeFolder(treeUri: Uri, fileName: String, content: String): Boolean {
        val treeDocId = DocumentsContract.getTreeDocumentId(treeUri)
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, treeDocId)
        var existingDocUri: Uri? = null
        contentResolver.query(
            childrenUri,
            arrayOf(
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME
            ),
            null,
            null,
            null
        )?.use { cursor ->
            while (cursor.moveToNext()) {
                val docId = cursor.getString(0) ?: continue
                val name = cursor.getString(1) ?: continue
                if (name == fileName) {
                    existingDocUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
                    break
                }
            }
        }
        val targetUri = existingDocUri ?: run {
            val parentDocUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, treeDocId)
            DocumentsContract.createDocument(contentResolver, parentDocUri, "application/json", fileName)
        } ?: return false

        contentResolver.openOutputStream(targetUri, "wt")?.use { out ->
            out.write(content.toByteArray(Charsets.UTF_8))
            out.flush()
        } ?: return false
        return true
    }

    private fun performAutoBackupToFolder(content: String, periodTag: String): String {
        val uriStr = CaptureQueueStore.getAutoBackupTreeUri(applicationContext)
        if (uriStr.isBlank() || !hasPersistedAutoBackupPermission(uriStr)) {
            return JSONObject().apply {
                put("ok", false)
                put("error", "未授权自动备份文件夹")
            }.toString()
        }
        return try {
            val treeUri = Uri.parse(uriStr)
            val latestName = "ghost-ledger-auto-latest.json"
            val okLatest = writeTextToTreeFolder(treeUri, latestName, content)
            val safeTag = periodTag.replace(Regex("[^0-9A-Za-z_-]"), "").take(16)
            if (okLatest && safeTag.isNotEmpty()) {
                try {
                    writeTextToTreeFolder(treeUri, "ghost-ledger-auto-$safeTag.json", content)
                } catch (_: Exception) {
                }
            }
            val nowMs = System.currentTimeMillis()
            if (okLatest) {
                CaptureQueueStore.recordAutoBackupSuccess(applicationContext, latestName, nowMs)
            }
            JSONObject().apply {
                put("ok", okLatest)
                put("fileName", latestName)
                put("updatedAtMs", nowMs)
                if (!okLatest) put("error", "写入文件夹失败，请重新选择备份文件夹")
            }.toString()
        } catch (e: Exception) {
            JSONObject().apply {
                put("ok", false)
                put("error", e.message?.take(80) ?: "写入失败")
            }.toString()
        }
    }

    private fun requestServiceRebind(forceToggle: Boolean = false): Boolean {
        return try {
            val cn = ComponentName(this, PaymentNotificationListener::class.java)
            if (forceToggle) {
                packageManager.setComponentEnabledSetting(
                    cn,
                    PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    PackageManager.DONT_KILL_APP
                )
                packageManager.setComponentEnabledSetting(
                    cn,
                    PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                    PackageManager.DONT_KILL_APP
                )
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                NotificationListenerService.requestRebind(cn)
                true
            } else {
                forceToggle
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun notifyWebQueueUpdated(silentWhenEmpty: Boolean = true) {
        val flag = if (silentWhenEmpty) "true" else "false"
        webView.post {
            webView.evaluateJavascript(
                "if (window.__ghostOnAndroidCaptured) { window.__ghostOnAndroidCaptured($flag); }",
                null
            )
        }
    }

    private fun isListenerEnabled(): Boolean {
        val flat = Settings.Secure.getString(contentResolver, "enabled_notification_listeners") ?: return false
        val target = ComponentName(this, PaymentNotificationListener::class.java).flattenToString()
        val shortTarget = "$packageName/.PaymentNotificationListener"
        return flat.split(":").any { it.equals(target, ignoreCase = true) || it.equals(shortTarget, ignoreCase = true) }
    }

    inner class GhostJsBridge {
        @JavascriptInterface
        fun isNotificationListenerEnabled(): Boolean = isListenerEnabled()

        @JavascriptInterface
        fun isListenerConnected(): Boolean = PaymentNotificationListener.isServiceLive()

        @JavascriptInterface
        fun requestListenerRebind(): Boolean = requestServiceRebind(forceToggle = true)

        @JavascriptInterface
        fun scanActiveStatusBarNow(): Int = PaymentNotificationListener.scanActiveNotificationsNow(tryCapture = true)

        @JavascriptInterface
        fun drainCapturedEvents(): String = CaptureQueueStore.drainAllJson(applicationContext)

        @JavascriptInterface
        fun getCaptureDiagnosticsJson(): String {
            return try {
                val obj = JSONObject(CaptureQueueStore.getDiagnosticsJson(applicationContext))
                obj.put("liveBound", PaymentNotificationListener.isServiceLive())
                obj.toString()
            } catch (_: Exception) {
                CaptureQueueStore.getDiagnosticsJson(applicationContext)
            }
        }

        @JavascriptInterface
        fun clearCaptureDiagnostics(): Boolean {
            CaptureQueueStore.clearDiagnostics(applicationContext)
            return true
        }

        @JavascriptInterface
        fun syncUnclaimedCount(count: Int) {
            CaptureQueueStore.setUnclaimedCount(applicationContext, count)
        }

        @JavascriptInterface
        fun getEveningReminderConfigJson(): String {
            return JSONObject().apply {
                put("enabled", CaptureQueueStore.isEveningReminderEnabled(applicationContext))
                put("hour", CaptureQueueStore.getEveningReminderHour(applicationContext))
                put("hasNotifPermission", EveningReminderReceiver.hasNotificationPermission(applicationContext))
            }.toString()
        }

        @JavascriptInterface
        fun setEveningReminderConfig(enabled: Boolean, hour: Int): Boolean {
            CaptureQueueStore.setEveningReminderConfig(applicationContext, enabled, hour)
            EveningReminderReceiver.scheduleEveningReminder(applicationContext, enabled, hour)
            if (enabled && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                !EveningReminderReceiver.hasNotificationPermission(applicationContext)
            ) {
                runOnUiThread {
                    notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
            }
            return true
        }

        @JavascriptInterface
        fun scheduleSelfTestNotification(delaySeconds: Int): Boolean {
            val safeSec = delaySeconds.coerceIn(1, 20)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                !EveningReminderReceiver.hasNotificationPermission(applicationContext)
            ) {
                pendingSelfTestDelaySec = safeSec
                runOnUiThread {
                    notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
                return false
            }
            runOnUiThread {
                triggerSelfTestDelayed(safeSec)
            }
            return true
        }

        @JavascriptInterface
        fun setStatusBarTheme(dark: Boolean) {
            CaptureQueueStore.setLastThemeDark(applicationContext, dark)
            runOnUiThread {
                applySystemBarsTheme(dark)
            }
        }

        @JavascriptInterface
        fun openNotificationListenerSettings() {
            runOnUiThread {
                try {
                    startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
                } catch (_: Exception) {
                    startActivity(Intent(Settings.ACTION_SETTINGS))
                }
            }
        }

        @JavascriptInterface
        fun openAppDetailsSettings() {
            runOnUiThread {
                try {
                    startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
                } catch (_: Exception) {
                    startActivity(Intent(Settings.ACTION_SETTINGS))
                }
            }
        }

        @JavascriptInterface
        fun openBatteryOptimizationSettings() {
            runOnUiThread {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                            data = Uri.parse("package:$packageName")
                        }
                        startActivity(intent)
                    } else {
                        startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                    }
                } catch (_: Exception) {
                    try {
                        startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                    } catch (_: Exception) {
                        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
                    }
                }
            }
        }

        @JavascriptInterface
        fun saveBackupFile(fileName: String, content: String): Boolean {
            runOnUiThread {
                pendingBackupContent = content
                createBackupLauncher.launch(fileName.ifBlank { "ghost-ledger-backup.json" })
            }
            return true
        }

        @JavascriptInterface
        fun pickAndReadBackupFile(): Boolean {
            runOnUiThread {
                try {
                    openBackupLauncher.launch(arrayOf("*/*"))
                } catch (_: Exception) {
                }
            }
            return true
        }

        @JavascriptInterface
        fun pickAutoBackupFolder(): Boolean {
            runOnUiThread {
                try {
                    autoBackupFolderLauncher.launch(null)
                } catch (_: Exception) {
                }
            }
            return true
        }

        @JavascriptInterface
        fun getAutoBackupConfigJson(): String {
            val uriStr = CaptureQueueStore.getAutoBackupTreeUri(applicationContext)
            val valid = hasPersistedAutoBackupPermission(uriStr)
            return CaptureQueueStore.getAutoBackupConfigJson(applicationContext, valid)
        }

        @JavascriptInterface
        fun writeAutoBackupToFolder(content: String, periodTag: String): String {
            return performAutoBackupToFolder(content, periodTag)
        }

        @JavascriptInterface
        fun clearAutoBackupFolder(): Boolean {
            val uriStr = CaptureQueueStore.getAutoBackupTreeUri(applicationContext)
            if (uriStr.isNotBlank()) {
                try {
                    val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    contentResolver.releasePersistableUriPermission(Uri.parse(uriStr), flags)
                } catch (_: Exception) {
                }
            }
            CaptureQueueStore.clearAutoBackupFolder(applicationContext)
            return true
        }

        @JavascriptInterface
        fun getBundledPersonalPresetJson(): String {
            return try {
                assets.open("personal_preset.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
            } catch (_: Exception) {
                ""
            }
        }

        @JavascriptInterface
        fun getAppVersion(): String = "v9.4.3-android"
    }
}
