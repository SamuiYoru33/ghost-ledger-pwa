package com.samuiyoru.ghostledger

import android.app.Notification
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

class PaymentNotificationListener : NotificationListenerService() {

    companion object {
        const val ACTION_NEW_CAPTURE = "com.samuiyoru.ghostledger.ACTION_NEW_CAPTURE"
    }

    override fun onListenerConnected() {
        super.onListenerConnected()
        CaptureQueueStore.setListenerConnected(applicationContext, true)
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        CaptureQueueStore.setListenerConnected(applicationContext, false)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val pkg = sbn.packageName ?: return
        if (pkg == packageName) return

        // Mark service active whenever notifications are being delivered
        CaptureQueueStore.setListenerConnected(applicationContext, true)

        val notification = sbn.notification ?: return
        val extras = notification.extras ?: Bundle.EMPTY
        val extracted = extractNotificationText(notification, extras)
        val title = extracted.first
        val body = extracted.second
        val combined = "$title $body".trim()

        val supported = PaymentParser.isSupportedPackage(pkg)
        val likelyFinancial = PaymentParser.isLikelyFinancialText(title, body)
        if (!supported && !likelyFinancial) return

        val isGroupSummary = (notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0
        // Only skip empty summary shells without digits (ColorOS / WeChat sometimes puts real text lines on group summary)
        if (isGroupSummary && !combined.any { it.isDigit() }) return

        val tsMs = sbn.postTime.takeIf { it > 0L } ?: System.currentTimeMillis()
        val diag = PaymentParser.parseWithDiagnosis(
            pkg = pkg,
            title = title,
            text = body,
            timestampMs = tsMs
        )

        val event = diag.event
        if (event == null) {
            // Log local-only diagnosis for supported payment/bank apps or clear financial notices
            if (supported || likelyFinancial) {
                CaptureQueueStore.recordDiagnostic(
                    context = applicationContext,
                    pkg = pkg,
                    title = title,
                    textPreview = body,
                    status = "ignored",
                    reason = diag.reason,
                    timestampMs = tsMs
                )
            }
            return
        }

        val inserted = CaptureQueueStore.enqueue(applicationContext, event)
        CaptureQueueStore.recordDiagnostic(
            context = applicationContext,
            pkg = pkg,
            title = title,
            textPreview = body,
            status = if (inserted) "captured" else "duplicate",
            reason = if (inserted) diag.reason else "同分钟内已抓过该条通知（自动去重）",
            timestampMs = tsMs
        )

        if (inserted) {
            val intent = Intent(ACTION_NEW_CAPTURE).setPackage(packageName)
            sendBroadcast(intent)
        }
    }

    private fun extractNotificationText(notification: Notification, extras: Bundle): Pair<String, String> {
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
        // 1. MessagingStyle messages (Android 11-15 WeChat / SMS / ColorOS)
        try {
            @Suppress("DEPRECATION")
            val msgParcelables = extras.getParcelableArray(Notification.EXTRA_MESSAGES)
            if (msgParcelables != null) {
                // Take latest messages first so newest payment wins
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

        // 2. InboxStyle textLines (stacked WeChat / Alipay / Bank alerts)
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

        // 3. Standard BigText / Text / SubText / Summary / TickerText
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

        // Prefer the richest text candidate containing digits/currency, fallback to joined text
        val bestBody = bodyCandidates.firstOrNull { it.any { ch -> ch.isDigit() } && it.length >= 6 }
            ?: bodyCandidates.maxByOrNull { it.length }
            ?: ""

        // If another candidate has extra info (e.g. subtext or merchant), append briefly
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
