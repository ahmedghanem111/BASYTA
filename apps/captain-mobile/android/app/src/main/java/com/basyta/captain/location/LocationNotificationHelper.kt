package com.basyta.captain.location

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import androidx.core.app.NotificationCompat

object LocationNotificationHelper {
    const val CHANNEL_ID = "basyta_active_tracking"
    const val NOTIFICATION_ID = 11340

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val existing = nm.getNotificationChannel(CHANNEL_ID)
            if (existing == null) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    "BASYTA Active Location Tracking",
                    NotificationManager.IMPORTANCE_LOW,
                ).apply {
                    description = "Displayed while captain has an active ride or delivery"
                    setShowBadge(false)
                }
                nm.createNotificationChannel(channel)
            }
        }
    }

    fun buildTrackingNotification(context: Context, locale: String = "ar"): Notification {
        ensureChannel(context)
        val isAr = locale.lowercase().startsWith("ar")
        val title = if (isAr) "بسيطة — تتبع الموقع نشط" else "BASYTA — Live Location Active"
        val body = if (isAr) "جاري تتبع الموقع للطلب النشط" else "Tracking location for active order"

        return NotificationCompat.Builder(context, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(body)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }
}
