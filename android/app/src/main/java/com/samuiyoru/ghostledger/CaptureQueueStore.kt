package com.samuiyoru.ghostledger

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

object CaptureQueueStore {
    private const val PREF_NAME = "ghost_ledger_capture_queue_v1"
    private const val KEY_EVENTS = "pending_events_json"
    private const val KEY_RECENT_KEYS = "recent_dedup_keys_json"
    private const val KEY_DIAG_ENTRIES = "capture_diag_entries_json"
    private const val KEY_LISTENER_CONNECTED = "listener_connected"
    private const val KEY_LAST_CONNECTED_AT = "listener_last_connected_at"
    private const val KEY_TOTAL_SEEN = "listener_total_seen"
    private const val KEY_RAW_CALLBACKS = "listener_raw_callbacks"
    private const val KEY_ACTIVE_SNAPSHOT = "listener_active_snapshot_json"
    private const val KEY_EVENING_ENABLED = "evening_reminder_enabled"
    private const val KEY_EVENING_HOUR = "evening_reminder_hour"
    private const val KEY_UNCLAIMED_COUNT = "unclaimed_count"
    private const val KEY_AUTO_BACKUP_URI = "auto_backup_tree_uri"
    private const val KEY_AUTO_BACKUP_NAME = "auto_backup_folder_name"
    private const val KEY_AUTO_BACKUP_LAST_AT = "auto_backup_last_at_ms"
    private const val KEY_AUTO_BACKUP_LAST_FILE = "auto_backup_last_file"
    private const val KEY_LAST_THEME_DARK = "last_theme_dark_state"
    private const val MAX_QUEUE_SIZE = 200
    private const val MAX_RECENT_KEYS = 300
    private const val MAX_DIAG_ENTRIES = 25

    private val lock = Any()

    fun enqueue(context: Context, event: CapturedPaymentEvent): Boolean {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            val recentKeys = readStringList(prefs.getString(KEY_RECENT_KEYS, null))
            if (!event.isSelfTest && event.captureKey in recentKeys) return false

            val queue = readJsonArray(prefs.getString(KEY_EVENTS, null))
            queue.put(event.toJson())

            val trimmedQueue = JSONArray()
            val startIdx = (queue.length() - MAX_QUEUE_SIZE).coerceAtLeast(0)
            for (i in startIdx until queue.length()) {
                trimmedQueue.put(queue.get(i))
            }

            if (!event.isSelfTest) recentKeys.add(event.captureKey)
            val trimmedKeys = if (recentKeys.size > MAX_RECENT_KEYS) {
                recentKeys.takeLast(MAX_RECENT_KEYS)
            } else {
                recentKeys
            }

            val editor = prefs.edit()
                .putString(KEY_EVENTS, trimmedQueue.toString())
                .putString(KEY_RECENT_KEYS, JSONArray(trimmedKeys).toString())
            if (event.needsClaim && !event.isSelfTest) {
                val curUnclaimed = prefs.getInt(KEY_UNCLAIMED_COUNT, 0)
                editor.putInt(KEY_UNCLAIMED_COUNT, curUnclaimed + 1)
            }
            editor.apply()
            return true
        }
    }

    fun drainAllJson(context: Context): String {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            val raw = prefs.getString(KEY_EVENTS, "[]") ?: "[]"
            if (raw != "[]") {
                prefs.edit().putString(KEY_EVENTS, "[]").apply()
            }
            return raw
        }
    }

    fun setListenerConnected(context: Context, connected: Boolean) {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            val edit = prefs.edit().putBoolean(KEY_LISTENER_CONNECTED, connected)
            if (connected) {
                edit.putLong(KEY_LAST_CONNECTED_AT, System.currentTimeMillis())
            }
            edit.apply()
        }
    }

    fun isListenerConnected(context: Context): Boolean {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            return prefs.getBoolean(KEY_LISTENER_CONNECTED, false)
        }
    }

    fun setEveningReminderConfig(context: Context, enabled: Boolean, hour: Int) {
        synchronized(lock) {
            val safeHour = hour.coerceIn(18, 23)
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            prefs.edit()
                .putBoolean(KEY_EVENING_ENABLED, enabled)
                .putInt(KEY_EVENING_HOUR, safeHour)
                .apply()
        }
    }

    fun isEveningReminderEnabled(context: Context): Boolean {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            return prefs.getBoolean(KEY_EVENING_ENABLED, true)
        }
    }

    fun getEveningReminderHour(context: Context): Int {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            return prefs.getInt(KEY_EVENING_HOUR, 21).coerceIn(18, 23)
        }
    }

    fun setUnclaimedCount(context: Context, count: Int) {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            prefs.edit().putInt(KEY_UNCLAIMED_COUNT, count.coerceAtLeast(0)).apply()
        }
    }

    fun getUnclaimedCount(context: Context): Int {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            return prefs.getInt(KEY_UNCLAIMED_COUNT, 0).coerceAtLeast(0)
        }
    }

    fun recordDiagnostic(
        context: Context,
        pkg: String,
        title: String,
        textPreview: String,
        status: String,
        reason: String,
        timestampMs: Long
    ) {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            val entries = readJsonArray(prefs.getString(KEY_DIAG_ENTRIES, null))
            val item = JSONObject().apply {
                put("pkg", pkg.take(64))
                put("title", title.take(60))
                put("text", textPreview.take(140))
                put("status", status)
                put("reason", reason.take(120))
                put("ts", timestampMs)
            }
            val next = JSONArray()
            next.put(item)
            val keep = entries.length().coerceAtMost(MAX_DIAG_ENTRIES - 1)
            for (i in 0 until keep) {
                next.put(entries.get(i))
            }
            val seen = prefs.getInt(KEY_TOTAL_SEEN, 0) + 1
            prefs.edit()
                .putString(KEY_DIAG_ENTRIES, next.toString())
                .putInt(KEY_TOTAL_SEEN, seen)
                .apply()
        }
    }

    fun incrementRawCallbacks(context: Context) {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            val cur = prefs.getInt(KEY_RAW_CALLBACKS, 0) + 1
            prefs.edit().putInt(KEY_RAW_CALLBACKS, cur).apply()
        }
    }

    fun saveActiveSnapshot(context: Context, snapshot: JSONArray) {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            prefs.edit().putString(KEY_ACTIVE_SNAPSHOT, snapshot.toString()).apply()
        }
    }

    fun getDiagnosticsJson(context: Context): String {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            val out = JSONObject().apply {
                put("connected", prefs.getBoolean(KEY_LISTENER_CONNECTED, false))
                put("lastConnectedAtMs", prefs.getLong(KEY_LAST_CONNECTED_AT, 0L))
                put("totalSeen", prefs.getInt(KEY_TOTAL_SEEN, 0))
                put("rawCallbacks", prefs.getInt(KEY_RAW_CALLBACKS, 0))
                put("activeSnapshot", readJsonArray(prefs.getString(KEY_ACTIVE_SNAPSHOT, null)))
                put("entries", readJsonArray(prefs.getString(KEY_DIAG_ENTRIES, null)))
            }
            return out.toString()
        }
    }

    fun clearDiagnostics(context: Context) {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            prefs.edit()
                .putString(KEY_DIAG_ENTRIES, "[]")
                .putString(KEY_ACTIVE_SNAPSHOT, "[]")
                .putInt(KEY_TOTAL_SEEN, 0)
                .putInt(KEY_RAW_CALLBACKS, 0)
                .apply()
        }
    }

    fun setAutoBackupFolder(context: Context, uriString: String, folderName: String) {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            prefs.edit()
                .putString(KEY_AUTO_BACKUP_URI, uriString)
                .putString(KEY_AUTO_BACKUP_NAME, folderName.take(80))
                .apply()
        }
    }

    fun clearAutoBackupFolder(context: Context) {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            prefs.edit()
                .remove(KEY_AUTO_BACKUP_URI)
                .remove(KEY_AUTO_BACKUP_NAME)
                .remove(KEY_AUTO_BACKUP_LAST_AT)
                .remove(KEY_AUTO_BACKUP_LAST_FILE)
                .apply()
        }
    }

    fun getAutoBackupTreeUri(context: Context): String {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            return prefs.getString(KEY_AUTO_BACKUP_URI, "") ?: ""
        }
    }

    fun recordAutoBackupSuccess(context: Context, fileName: String, tsMs: Long) {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            prefs.edit()
                .putString(KEY_AUTO_BACKUP_LAST_FILE, fileName.take(80))
                .putLong(KEY_AUTO_BACKUP_LAST_AT, tsMs)
                .apply()
        }
    }

    fun getAutoBackupConfigJson(context: Context, hasValidPermission: Boolean): String {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            val uriStr = prefs.getString(KEY_AUTO_BACKUP_URI, "") ?: ""
            val configured = uriStr.isNotBlank() && hasValidPermission
            return JSONObject().apply {
                put("configured", configured)
                put("folderName", if (configured) (prefs.getString(KEY_AUTO_BACKUP_NAME, "") ?: "") else "")
                put("lastBackupAtMs", if (configured) prefs.getLong(KEY_AUTO_BACKUP_LAST_AT, 0L) else 0L)
                put("lastFileName", if (configured) (prefs.getString(KEY_AUTO_BACKUP_LAST_FILE, "") ?: "") else "")
            }.toString()
        }
    }

    fun setLastThemeDark(context: Context, dark: Boolean) {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            prefs.edit().putInt(KEY_LAST_THEME_DARK, if (dark) 1 else 0).apply()
        }
    }

    fun getLastThemeDark(context: Context): Boolean? {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            return when (prefs.getInt(KEY_LAST_THEME_DARK, -1)) {
                1 -> true
                0 -> false
                else -> null
            }
        }
    }

    private fun readJsonArray(raw: String?): JSONArray {
        if (raw.isNullOrBlank()) return JSONArray()
        return try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
    }

    private fun readStringList(raw: String?): MutableList<String> {
        val arr = readJsonArray(raw)
        val out = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val s = arr.optString(i)
            if (s.isNotEmpty()) out.add(s)
        }
        return out
    }
}
