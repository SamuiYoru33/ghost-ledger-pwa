package com.samuiyoru.ghostledger

import android.app.Notification
import android.content.Intent
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

class PaymentNotificationListener : NotificationListenerService() {

    companion object {
        const val ACTION_NEW_CAPTURE = "com.samuiyoru.ghostledger.ACTION_NEW_CAPTURE"
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val pkg = sbn.packageName ?: return
        if (pkg == packageName) return
        if (!PaymentParser.isSupportedPackage(pkg)) return

        val notification = sbn.notification ?: return
        // Skip grouped summary shells to avoid double-capturing stacked notifications
        if ((notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return

        val extras = notification.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString().orEmpty()
        val normalText = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()
        val text = if (bigText.length >= normalText.length) bigText else normalText

        val event = PaymentParser.parse(
            pkg = pkg,
            title = title,
            text = text,
            timestampMs = sbn.postTime.takeIf { it > 0L } ?: System.currentTimeMillis()
        ) ?: return

        val inserted = CaptureQueueStore.enqueue(applicationContext, event)
        if (inserted) {
            val intent = Intent(ACTION_NEW_CAPTURE).setPackage(packageName)
            sendBroadcast(intent)
        }
    }
}
