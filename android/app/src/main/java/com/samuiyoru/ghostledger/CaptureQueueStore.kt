package com.samuiyoru.ghostledger

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

object CaptureQueueStore {
    private const val PREF_NAME = "ghost_ledger_capture_queue_v1"
    private const val KEY_EVENTS = "pending_events_json"
    private const val KEY_RECENT_KEYS = "recent_dedup_keys_json"
    private const val MAX_QUEUE_SIZE = 200
    private const val MAX_RECENT_KEYS = 300

    private val lock = Any()

    fun enqueue(context: Context, event: CapturedPaymentEvent): Boolean {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            val recentKeys = readStringList(prefs.getString(KEY_RECENT_KEYS, null))
            if (event.captureKey in recentKeys) return false

            val queue = readJsonArray(prefs.getString(KEY_EVENTS, null))
            queue.put(event.toJson())

            val trimmedQueue = JSONArray()
            val startIdx = (queue.length() - MAX_QUEUE_SIZE).coerceAtLeast(0)
            for (i in startIdx until queue.length()) {
                trimmedQueue.put(queue.get(i))
            }

            recentKeys.add(event.captureKey)
            val trimmedKeys = if (recentKeys.size > MAX_RECENT_KEYS) {
                recentKeys.takeLast(MAX_RECENT_KEYS)
            } else {
                recentKeys
            }

            prefs.edit()
                .putString(KEY_EVENTS, trimmedQueue.toString())
                .putString(KEY_RECENT_KEYS, JSONArray(trimmedKeys).toString())
                .apply()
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
