package com.samuiyoru.ghostledger

import android.app.Notification
import android.content.Intent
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
        val rawPkg = sbn.packageName ?: return
        val notification = sbn.notification ?: return
        val extras = notification.extras ?: Bundle.EMPTY
        val isSelfTest = extras.getBoolean(EveningReminderReceiver.EXTRA_SELF_TEST_MARKER, false)

        // Ignore our own non-test notifications (such as the evening reminder!)
        if (rawPkg == packageName && !isSelfTest) return

        // Mark service active whenever notifications are delivered
        CaptureQueueStore.setListenerConnected(applicationContext, true)

        val pkg = if (isSelfTest) "cmb.pb" else rawPkg
        val extracted = extractNotificationText(notification, extras)
        val title = extracted.first
        val body = extracted.second
        val combined = "$title $body".trim()

        val supported = PaymentParser.isSupportedPackage(pkg)
        val likelyFinancial = PaymentParser.isLikelyFinancialText(title, body)
        if (!supported && !likelyFinancial && !isSelfTest) return

        val isGroupSummary = (notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0
        if (isGroupSummary && !combined.any { it.isDigit() }) return

        val tsMs = sbn.postTime.takeIf { it > 0L } ?: System.currentTimeMillis()
        val diag = PaymentParser.parseWithDiagnosis(
            pkg = pkg,
            title = title,
            text = body,
            timestampMs = tsMs,
            isSelfTest = isSelfTest
        )

        val event = diag.event
        if (event == null) {
            if (supported || likelyFinancial) {
                CaptureQueueStore.recordDiagnostic(
                    context = applicationContext,
                    pkg = rawPkg,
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
            pkg = if (isSelfTest) "self_test" else rawPkg,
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
