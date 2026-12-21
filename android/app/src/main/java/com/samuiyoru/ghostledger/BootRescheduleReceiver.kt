package com.samuiyoru.ghostledger

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Re-schedules the local evening claim reminder automatically after device reboot or APK update.
 * Kept separate from EveningReminderReceiver so internal alarm/self-test actions remain non-exported.
 */
class BootRescheduleReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED ||
            action == Intent.ACTION_LOCKED_BOOT_COMPLETED ||
            action == Intent.ACTION_MY_PACKAGE_REPLACED
        ) {
            if (CaptureQueueStore.isEveningReminderEnabled(context)) {
                val hour = CaptureQueueStore.getEveningReminderHour(context)
                EveningReminderReceiver.scheduleEveningReminder(context, true, hour)
            }
        }
    }
}
