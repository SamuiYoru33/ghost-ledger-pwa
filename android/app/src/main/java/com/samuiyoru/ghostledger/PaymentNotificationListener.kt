package com.samuiyoru.ghostledger

import android.app.Notification
import android.content.Intent
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject

class PaymentNotificationListener : NotificationListenerService() {

    companion object {
        const val ACTION_NEW_CAPTURE = "com.samuiyoru.ghostledger.ACTION_NEW_CAPTURE"

        @Volatile
        private var activeInstance: PaymentNotificationListener? = null

        private val SYSTEM_SKIP_PACKAGES = setOf(
            "android",
            "com.android.systemui",
            "com.coloros.systemui",
            "com.oplus.battery",
            "com.oplus.notificationmanager"
        )

        private val REDACTED_PATTERNS = listOf(
            "sensitive notification",
            "content hidden",
            "敏感通知",
            "通知内容已隐藏",
            "内容已隐藏",
            "内容已被隐藏",
            "隐藏了敏感内容",
            "隐藏敏感通知",
            "此通知包含敏感内容"
        )

        fun isServiceLive(): Boolean = activeInstance != null

        fun scanActiveNotificationsNow(tryCapture: Boolean = true): Int {
            val inst = activeInstance ?: return -1
            return inst.scanActiveNotificationsInternal(tryCapture)
        }

        internal fun isRedactedText(title: String, body: String): Boolean {
            val lower = "$title $body".lowercase()
            return REDACTED_PATTERNS.any { lower.contains(it) }
        }
    }

    override fun onListenerConnected() {
        super.onListenerConnected()
        activeInstance = this
        CaptureQueueStore.setListenerConnected(applicationContext, true)
        scanActiveNotificationsInternal(tryCapture = true)
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        if (activeInstance === this) {
            activeInstance = null
        }
        CaptureQueueStore.setListenerConnected(applicationContext, false)
    }

    override fun onDestroy() {
        if (activeInstance === this) {
            activeInstance = null
        }
        super.onDestroy()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        activeInstance = this
        CaptureQueueStore.setListenerConnected(applicationContext, true)
        CaptureQueueStore.incrementRawCallbacks(applicationContext)
        processStatusBarNotification(sbn, fromActiveScan = false)
    }

    private fun scanActiveNotificationsInternal(tryCapture: Boolean): Int {
        val list = try {
            activeNotifications ?: emptyArray()
        } catch (_: Exception) {
            return -1
        }
        val snapshot = JSONArray()
        var capturedAny = false
        for (sbn in list) {
            val rawPkg = sbn?.packageName ?: continue
            val notif = sbn.notification ?: continue
            val extras = notif.extras ?: Bundle.EMPTY
            val extracted = extractNotificationText(notif, extras)
            val title = extracted.first
            val body = extracted.second
            val redacted = isRedactedText(title, body)

            if (rawPkg !in SYSTEM_SKIP_PACKAGES && snapshot.length() < 15) {
                val item = JSONObject().apply {
                    put("pkg", rawPkg.take(64))
                    put("id", sbn.id)
                    put("channelId", (notif.channelId ?: "").take(48))
                    put("title", title.take(50))
                    put("text", body.take(100))
                    put("redacted", redacted)
                    put("ts", sbn.postTime)
                }
                snapshot.put(item)
            }

            val isOwnSelfTest = (rawPkg == packageName) && (
                sbn.id == EveningReminderReceiver.NOTIF_ID_SELF_TEST ||
                    notif.channelId == EveningReminderReceiver.CHANNEL_SELF_TEST ||
                    "$title $body".contains("[测试]")
                )

            if (tryCapture && !isOwnSelfTest) {
                if (processStatusBarNotification(sbn, fromActiveScan = true)) {
                    capturedAny = true
                }
            }
        }
        CaptureQueueStore.saveActiveSnapshot(applicationContext, snapshot)
        if (capturedAny) {
            val intent = Intent(ACTION_NEW_CAPTURE).setPackage(packageName)
            sendBroadcast(intent)
        }
        return list.size
    }

    private fun processStatusBarNotification(sbn: StatusBarNotification, fromActiveScan: Boolean): Boolean {
        val rawPkg = sbn.packageName ?: return false
        val notification = sbn.notification ?: return false
        val extras = notification.extras ?: Bundle.EMPTY
        val extracted = extractNotificationText(notification, extras)
        val title = extracted.first
        val body = extracted.second
        val combined = "$title $body".trim()

        // Match self-test via OS-level fields that Android 15 / ColorOS cannot strip
        val isSelfTest = (rawPkg == packageName) && (
            sbn.id == EveningReminderReceiver.NOTIF_ID_SELF_TEST ||
                notification.channelId == EveningReminderReceiver.CHANNEL_SELF_TEST ||
                extras.getBoolean(EveningReminderReceiver.EXTRA_SELF_TEST_MARKER, false) ||
                combined.contains("[测试]")
            )

        // Ignore our own non-test notifications (such as the evening reminder)
        if (rawPkg == packageName && !isSelfTest) return false

        val pkg = if (isSelfTest) "cmb.pb" else rawPkg
        val supported = PaymentParser.isSupportedPackage(pkg)
        val likelyFinancial = PaymentParser.isLikelyFinancialText(title, body)
        val redacted = isRedactedText(title, body)
        val tsMs = sbn.postTime.takeIf { it > 0L } ?: System.currentTimeMillis()

        if (redacted && (supported || isSelfTest)) {
            if (!fromActiveScan) {
                CaptureQueueStore.recordDiagnostic(
                    context = applicationContext,
                    pkg = if (isSelfTest) "self_test" else rawPkg,
                    title = title,
                    textPreview = body,
                    status = "ignored",
                    reason = "安卓 15 / ColorOS 将该通知判为「敏感通知」并隐藏了正文（含 4 位卡号或银行提醒）",
                    timestampMs = tsMs
                )
            }
            return false
        }

        if (!supported && !likelyFinancial && !isSelfTest) return false

        val isGroupSummary = (notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0
        if (isGroupSummary && !combined.any { it.isDigit() }) return false

        val diag = PaymentParser.parseWithDiagnosis(
            pkg = pkg,
            title = title,
            text = body,
            timestampMs = tsMs,
            isSelfTest = isSelfTest
        )

        val event = diag.event
        if (event == null) {
            if (!fromActiveScan && (supported || likelyFinancial || isSelfTest)) {
                CaptureQueueStore.recordDiagnostic(
                    context = applicationContext,
                    pkg = if (isSelfTest) "self_test" else rawPkg,
                    title = title,
                    textPreview = body,
                    status = "ignored",
                    reason = diag.reason,
                    timestampMs = tsMs
                )
            }
            return false
        }

        val inserted = CaptureQueueStore.enqueue(applicationContext, event)
        if (!fromActiveScan || inserted) {
            val prefix = if (fromActiveScan && inserted) "从状态栏补抓 · " else ""
            CaptureQueueStore.recordDiagnostic(
                context = applicationContext,
                pkg = if (isSelfTest) "self_test" else rawPkg,
                title = title,
                textPreview = body,
                status = if (inserted) "captured" else "duplicate",
                reason = if (inserted) "$prefix${diag.reason}" else "同分钟内已抓过该条通知（自动去重）",
                timestampMs = tsMs
            )
        }

        if (inserted && !fromActiveScan) {
            val intent = Intent(ACTION_NEW_CAPTURE).setPackage(packageName)
            sendBroadcast(intent)
        }
        return inserted
    }

    private fun extractNotificationText(notification: Notification, extras: Bundle): Pair<String, String> {
        val primary = extractFromBundle(notification, extras)
        if (primary.first.isNotEmpty() || primary.second.isNotEmpty()) {
            return primary
        }
        val pub = notification.publicVersion
        if (pub != null && pub.extras != null) {
            return extractFromBundle(pub, pub.extras)
        }
        return primary
    }

    private fun extractFromBundle(notification: Notification, extras: Bundle): Pair<String, String> {
        val titleParts = linkedSetOf<String>()
        listOf(
            extras.getCharSequence(Notification.EXTRA_TITLE)?.toString(),
            extras.getCharSequence(Notification.EXTRA_TITLE_BIG)?.toString()
        ).forEach { part ->
            val clean = part?.trim().orEmpty()
            if (clean.isNotEmpty()) titleParts.add(clean)
        }
        val title = titleParts.joinToString(" ")

        val bodyCandidates = linkedSetOf<String>()
        try {
            @Suppress("DEPRECATION")
            val msgParcelables = extras.getParcelableArray(Notification.EXTRA_MESSAGES)
            if (msgParcelables != null) {
                for (i in msgParcelables.indices.reversed()) {
                    val b = msgParcelables[i] as? Bundle ?: continue
                    val sender = b.getCharSequence("sender")?.toString()?.trim().orEmpty()
                    val msgText = b.getCharSequence("text")?.toString()?.trim().orEmpty()
                    val line = if (sender.isNotEmpty() && msgText.isNotEmpty() && !msgText.startsWith(sender)) {
                        "$sender: $msgText"
                    } else {
                        msgText
                    }
                    if (line.isNotEmpty()) bodyCandidates.add(line)
                }
            }
        } catch (_: Exception) {
        }

        try {
            val lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
            if (lines != null) {
                for (i in lines.indices.reversed()) {
                    val line = lines[i]?.toString()?.trim().orEmpty()
                    if (line.isNotEmpty()) bodyCandidates.add(line)
                }
            }
        } catch (_: Exception) {
        }

        listOf(
            extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString(),
            extras.getCharSequence(Notification.EXTRA_TEXT)?.toString(),
            extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString(),
            extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT)?.toString(),
            notification.tickerText?.toString()
        ).forEach { part ->
            val clean = part?.trim().orEmpty()
            if (clean.isNotEmpty()) bodyCandidates.add(clean)
        }

        val bestBody = bodyCandidates.firstOrNull { it.any { ch -> ch.isDigit() } && it.length >= 6 }
            ?: bodyCandidates.maxByOrNull { it.length }
            ?: ""

        val combinedBody = if (bodyCandidates.size > 1) {
            val extra = bodyCandidates.filter { it != bestBody && !bestBody.contains(it) && !it.contains(bestBody) }
                .take(2)
                .joinToString(" | ")
            if (extra.isNotEmpty()) "$bestBody | $extra" else bestBody
        } else {
            bestBody
        }

        return Pair(title, combinedBody)
    }
}
