package com.samuiyoru.ghostledger

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.util.Calendar

class EveningReminderReceiver : BroadcastReceiver() {

    companion object {
        const val ACTION_EVENING_REMINDER = "com.samuiyoru.ghostledger.ACTION_EVENING_REMINDER"
        const val ACTION_FIRE_SELF_TEST = "com.samuiyoru.ghostledger.ACTION_FIRE_SELF_TEST"
        const val EXTRA_SELF_TEST_MARKER = "ghost_self_test"
        const val CHANNEL_SELF_TEST = "ghost_self_test_channel"
        const val NOTIF_ID_SELF_TEST = 9212
        private const val CHANNEL_REMINDER = "ghost_evening_claim"
        private const val REQ_REMINDER = 9201
        private const val REQ_SELF_TEST = 9202
        private const val NOTIF_ID_REMINDER = 9211

        fun hasNotificationPermission(context: Context): Boolean {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                    PackageManager.PERMISSION_GRANTED
            } else {
                true
            }
        }

        fun ensureChannels(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (nm.getNotificationChannel(CHANNEL_REMINDER) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(
                        CHANNEL_REMINDER,
                        "晚间消费认领提醒",
                        NotificationManager.IMPORTANCE_DEFAULT
                    ).apply {
                        description = "仅在当天有未标分类的自动抓账消费时轻提醒一次"
                    }
                )
            }
            if (nm.getNotificationChannel(CHANNEL_SELF_TEST) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(
                        CHANNEL_SELF_TEST,
                        "本机抓账链路自测",
                        NotificationManager.IMPORTANCE_HIGH
                    ).apply {
                        description = "不花钱测试系统通知监听与后台保活是否打通"
                    }
                )
            }
        }

        fun scheduleEveningReminder(context: Context, enabled: Boolean, hour: Int) {
            val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            val intent = Intent(context, EveningReminderReceiver::class.java).apply {
                action = ACTION_EVENING_REMINDER
            }
            val pi = PendingIntent.getBroadcast(
                context,
                REQ_REMINDER,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            am.cancel(pi)
            if (!enabled) return

            val cal = Calendar.getInstance().apply {
                set(Calendar.HOUR_OF_DAY, hour.coerceIn(18, 23))
                set(Calendar.MINUTE, 0)
                set(Calendar.SECOND, 0)
                set(Calendar.MILLISECOND, 0)
                if (timeInMillis <= System.currentTimeMillis() + 30_000L) {
                    add(Calendar.DAY_OF_YEAR, 1)
                }
            }
            try {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cal.timeInMillis, pi)
            } catch (_: Exception) {
                try {
                    am.set(AlarmManager.RTC_WAKEUP, cal.timeInMillis, pi)
                } catch (_: Exception) {
                }
            }
        }

        fun scheduleSelfTestNotification(context: Context, delaySeconds: Int = 5) {
            ensureChannels(context)
            val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            val intent = Intent(context, EveningReminderReceiver::class.java).apply {
                action = ACTION_FIRE_SELF_TEST
            }
            val pi = PendingIntent.getBroadcast(
                context,
                REQ_SELF_TEST,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val triggerAt = System.currentTimeMillis() + delaySeconds.coerceIn(1, 30) * 1000L
            try {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi)
            } catch (_: Exception) {
                try {
                    am.set(AlarmManager.RTC_WAKEUP, triggerAt, pi)
                } catch (_: Exception) {
                }
            }
        }

        fun postSelfTestNow(context: Context) {
            if (!hasNotificationPermission(context)) return
            ensureChannels(context)
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val openIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
            val openPi = PendingIntent.getActivity(
                context,
                REQ_SELF_TEST,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val extras = Bundle().apply {
                putBoolean(EXTRA_SELF_TEST_MARKER, true)
            }
            val notif = NotificationCompat.Builder(context, CHANNEL_SELF_TEST)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("招商银行")
                .setContentText("信用卡通知：招商银行信用卡消费1.00元 [测试]")
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(openPi)
                .addExtras(extras)
                .build()
            nm.notify(NOTIF_ID_SELF_TEST, notif)
        }
    }

    override fun onReceive(context: Context, intent: Intent?) {
        when (intent?.action) {
            ACTION_EVENING_REMINDER -> {
                val enabled = CaptureQueueStore.isEveningReminderEnabled(context)
                val hour = CaptureQueueStore.getEveningReminderHour(context)
                if (enabled) {
                    scheduleEveningReminder(context, true, hour)
                    val unclaimed = CaptureQueueStore.getUnclaimedCount(context)
                    if (unclaimed > 0 && hasNotificationPermission(context)) {
                        ensureChannels(context)
                        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
                        val openIntent = Intent(context, MainActivity::class.java).apply {
                            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                        }
                        val openPi = PendingIntent.getActivity(
                            context,
                            REQ_REMINDER,
                            openIntent,
                            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                        )
                        val notif = NotificationCompat.Builder(context, CHANNEL_REMINDER)
                            .setSmallIcon(R.mipmap.ic_launcher)
                            .setContentTitle("幽灵记 · 睡前 5 秒认领")
                            .setContentText("还有 $unclaimed 笔刚抓到的消费未标分类，趁记得点一下？")
                            .setAutoCancel(true)
                            .setContentIntent(openPi)
                            .build()
                        nm.notify(NOTIF_ID_REMINDER, notif)
                    }
                }
            }
            ACTION_FIRE_SELF_TEST -> {
                postSelfTestNow(context)
            }
        }
    }
}
