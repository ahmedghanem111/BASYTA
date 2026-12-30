package com.basyta.captain.location

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * Android 14+/15+ compliant reboot handler:
 * Never starts a location ForegroundService directly from BOOT_COMPLETED (which can fail with
 * ForegroundServiceStartNotAllowedException and would trust stale local assignment state).
 * Instead, marks any surviving non-terminal session as pending_reboot_recovery=1 in SQLite
 * so the authenticated app revalidates order/captain assignment with the backend before resuming.
 */
class BasytaBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            val db = LocationBufferDatabase.getInstance(context.applicationContext)
            val marked = db.markPendingRebootRecovery()
            if (marked != null) {
                Log.i(
                    "BasytaBootReceiver",
                    "Marked session ${marked.trackingSessionId} for authenticated recovery after $action",
                )
            }
        }
    }
}
