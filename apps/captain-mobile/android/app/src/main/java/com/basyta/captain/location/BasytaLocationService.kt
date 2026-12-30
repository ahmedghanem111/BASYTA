package com.basyta.captain.location

import android.Manifest
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat

enum class TrackingState {
    ACTIVE,
    PAUSED_PERMISSION,
    PAUSED_PROVIDER,
    AUTH_PAUSED,
    RECOVERING,
    TERMINAL,
    ERROR,
}

interface BasytaLocationEventListener {
    fun onTrackingStateChanged(state: TrackingState, reason: String?, sessionId: String?)
    fun onPointBuffered(sessionId: String, sequence: Long)
    fun onTerminalFlushRequested(sessionId: String, orderType: String, orderId: String, timeoutMs: Long)
}

object BasytaLocationEventBus {
    @Volatile
    var listener: BasytaLocationEventListener? = null

    @Volatile
    var testObserver: BasytaLocationEventListener? = null

    fun emitState(state: TrackingState, reason: String?, sessionId: String?) {
        listener?.onTrackingStateChanged(state, reason, sessionId)
        testObserver?.onTrackingStateChanged(state, reason, sessionId)
    }

    fun emitPointBuffered(sessionId: String, sequence: Long) {
        listener?.onPointBuffered(sessionId, sequence)
        testObserver?.onPointBuffered(sessionId, sequence)
    }

    fun emitTerminalFlushRequested(sessionId: String, orderType: String, orderId: String, timeoutMs: Long) {
        listener?.onTerminalFlushRequested(sessionId, orderType, orderId, timeoutMs)
        testObserver?.onTerminalFlushRequested(sessionId, orderType, orderId, timeoutMs)
    }
}

class BasytaLocationService : Service() {

    companion object {
        private const val TAG = "BasytaLocationService"

        const val ACTION_START = "com.basyta.captain.location.ACTION_START"
        const val ACTION_UPDATE_INTERVAL = "com.basyta.captain.location.ACTION_UPDATE_INTERVAL"
        const val ACTION_STOP_PAUSED = "com.basyta.captain.location.ACTION_STOP_PAUSED"
        const val ACTION_STOP_TERMINAL = "com.basyta.captain.location.ACTION_STOP_TERMINAL"
        const val ACTION_TERMINAL_FLUSH_DONE = "com.basyta.captain.location.ACTION_TERMINAL_FLUSH_DONE"
        const val ACTION_RECHECK_PERMISSIONS = "com.basyta.captain.location.ACTION_RECHECK_PERMISSIONS"

        const val EXTRA_TRACKING_SESSION_ID = "trackingSessionId"
        const val EXTRA_ORDER_TYPE = "orderType"
        const val EXTRA_ORDER_ID = "orderId"
        const val EXTRA_CAPTAIN_ID = "captainId"
        const val EXTRA_LOCALE = "locale"
        const val EXTRA_INTERVAL_MS = "intervalMs"
        const val EXTRA_IS_ONLINE = "isOnline"
        const val EXTRA_FLUSH_TIMEOUT_MS = "flushTimeoutMs"

        const val MOVING_INTERVAL_MS = 10_000L
        const val STATIONARY_INTERVAL_MS = 30_000L
        const val TERMINAL_FLUSH_WINDOW_MS = 3_000L

        @Volatile
        var isServiceRunningForTesting: Boolean = false
            private set

        @Volatile
        var activeSessionIdForTesting: String? = null
            private set

        @Volatile
        var currentStateForTesting: TrackingState = TrackingState.TERMINAL
            private set

        @Volatile
        var lastIntervalMsForTesting: Long = MOVING_INTERVAL_MS
            private set
    }

    private lateinit var db: LocationBufferDatabase
    private var locationManager: LocationManager? = null
    private val mainHandler = Handler(Looper.getMainLooper())

    private var activeSession: TrackingSessionRecord? = null
    private var currentIntervalMs: Long = MOVING_INTERVAL_MS
    private var currentLocale: String = "ar"
    private var isSubscribed: Boolean = false
    private var pendingTerminalRunnable: Runnable? = null
    private var pendingTerminalSessionId: String? = null

    private val providerRecoveryCoordinator by lazy {
        ProviderRecoveryCoordinator(
            hasFinePermission = { hasFineLocationPermission() },
            hasCoarsePermission = { hasCoarseLocationPermission() },
            isProviderEnabled = { isLocationProviderEnabled() },
            isOrderTerminal = { orderType, orderId -> db.isOrderTerminal(orderType, orderId) },
            isCurrentlySubscribed = { isSubscribed },
            subscribe = { intervalMs -> subscribeToLocationUpdates(intervalMs) },
            unsubscribe = { unsubscribeLocationUpdates() },
            emitState = { state, reason, sessionId -> updateState(state, reason, sessionId) },
            onTerminalCleanup = {
                unregisterProviderReceiver()
                activeSession = null
                activeSessionIdForTesting = null
                stopSelfCleanly()
            },
        )
    }

    private val providerStateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != LocationManager.PROVIDERS_CHANGED_ACTION) {
                return
            }
            val gen = providerRecoveryCoordinator.lifecycleGeneration
            mainHandler.post {
                providerRecoveryCoordinator.onProviderStateChanged(activeSession, currentIntervalMs, gen)
            }
        }
    }

    private val locationListener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            handleLocationFix(location)
        }

        override fun onProviderDisabled(provider: String) {
            Log.w(TAG, "Location provider disabled: $provider")
            providerRecoveryCoordinator.onProviderStateChanged(activeSession, currentIntervalMs)
        }

        override fun onProviderEnabled(provider: String) {
            Log.i(TAG, "Location provider enabled: $provider")
            providerRecoveryCoordinator.onProviderStateChanged(activeSession, currentIntervalMs)
        }

        @Deprecated("Deprecated in Java")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
    }

    override fun onCreate() {
        super.onCreate()
        db = LocationBufferDatabase.getInstance(applicationContext)
        locationManager = getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        isServiceRunningForTesting = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null || intent.action == null) {
            // Process recreated by Android (START_STICKY): restore active non-terminal session from SQLite
            val restored = db.getActiveSession()
            if (restored != null && !db.isOrderTerminal(restored.orderType, restored.orderId)) {
                if (!hasFineLocationPermission()) {
                    val reason = if (hasCoarseLocationPermission()) "APPROXIMATE_ONLY" else "PERMISSION_REVOKED"
                    updateState(TrackingState.PAUSED_PERMISSION, reason, restored.trackingSessionId)
                    stopSelfCleanly()
                    return START_NOT_STICKY
                }
                if (startForegroundWithNotification()) {
                    providerRecoveryCoordinator.beginActiveSessionLifecycle()
                    activeSession = restored
                    activeSessionIdForTesting = restored.trackingSessionId
                    currentIntervalMs = restored.intervalMs
                    lastIntervalMsForTesting = currentIntervalMs
                    registerProviderReceiver()
                    if (!isLocationProviderEnabled()) {
                        updateState(TrackingState.PAUSED_PROVIDER, "GPS_DISABLED", restored.trackingSessionId)
                    } else if (subscribeToLocationUpdates(currentIntervalMs)) {
                        updateState(TrackingState.ACTIVE, null, restored.trackingSessionId)
                    }
                    return START_STICKY
                }
            }
            stopSelfCleanly()
            return START_NOT_STICKY
        }

        when (intent.action) {
            ACTION_START -> {
                val sessionId = intent.getStringExtra(EXTRA_TRACKING_SESSION_ID) ?: return START_NOT_STICKY
                val orderType = intent.getStringExtra(EXTRA_ORDER_TYPE) ?: return START_NOT_STICKY
                val orderId = intent.getStringExtra(EXTRA_ORDER_ID) ?: return START_NOT_STICKY
                val captainId = intent.getStringExtra(EXTRA_CAPTAIN_ID) ?: return START_NOT_STICKY
                currentLocale = intent.getStringExtra(EXTRA_LOCALE) ?: "ar"

                if (!hasFineLocationPermission()) {
                    val reason = if (hasCoarseLocationPermission()) "APPROXIMATE_ONLY" else "PERMISSION_REVOKED"
                    updateState(TrackingState.PAUSED_PERMISSION, reason, sessionId)
                    stopSelfCleanly()
                    return START_NOT_STICKY
                }

                val session = try {
                    db.startOrResumeSession(sessionId, orderType, orderId, captainId)
                } catch (ex: TerminalOrderException) {
                    Log.w(TAG, "Rejected start for terminal session/order: ${ex.code}")
                    updateState(TrackingState.TERMINAL, ex.code, sessionId)
                    stopSelfCleanly()
                    return START_NOT_STICKY
                }

                if (!startForegroundWithNotification()) {
                    updateState(TrackingState.ERROR, "FOREGROUND_NOT_ALLOWED", sessionId)
                    stopSelfCleanly()
                    return START_NOT_STICKY
                }

                if (activeSession?.trackingSessionId == session.trackingSessionId && isSubscribed) {
                    return START_STICKY
                }

                cancelPendingTerminalFlush()
                providerRecoveryCoordinator.beginActiveSessionLifecycle()
                activeSession = session
                activeSessionIdForTesting = session.trackingSessionId
                currentIntervalMs = session.intervalMs
                lastIntervalMsForTesting = currentIntervalMs
                registerProviderReceiver()

                if (!isLocationProviderEnabled()) {
                    updateState(TrackingState.PAUSED_PROVIDER, "GPS_DISABLED", session.trackingSessionId)
                } else if (subscribeToLocationUpdates(currentIntervalMs)) {
                    updateState(TrackingState.ACTIVE, null, session.trackingSessionId)
                }
            }

            ACTION_UPDATE_INTERVAL -> {
                val requested = intent.getLongExtra(EXTRA_INTERVAL_MS, MOVING_INTERVAL_MS)
                val bounded = if (requested >= STATIONARY_INTERVAL_MS) STATIONARY_INTERVAL_MS else MOVING_INTERVAL_MS
                activeSession?.let { db.updateSessionInterval(it.trackingSessionId, bounded) }
                if (bounded != currentIntervalMs) {
                    currentIntervalMs = bounded
                    lastIntervalMsForTesting = bounded
                    if (activeSession != null && hasFineLocationPermission() && isLocationProviderEnabled()) {
                        subscribeToLocationUpdates(currentIntervalMs)
                    }
                }
            }

            ACTION_STOP_PAUSED -> {
                val sessionId = intent.getStringExtra(EXTRA_TRACKING_SESSION_ID) ?: activeSession?.trackingSessionId
                if (sessionId != null) {
                    db.markSessionStopped(sessionId)
                }
                providerRecoveryCoordinator.invalidateLifecycle()
                unregisterProviderReceiver()
                unsubscribeLocationUpdates()
                activeSession = null
                activeSessionIdForTesting = null
                stopSelfCleanly()
                return START_NOT_STICKY
            }

            ACTION_RECHECK_PERMISSIONS -> {
                val session = activeSession
                if (!hasFineLocationPermission()) {
                    unsubscribeLocationUpdates()
                    val reason = if (hasCoarseLocationPermission()) "APPROXIMATE_ONLY" else "PERMISSION_REVOKED"
                    updateState(TrackingState.PAUSED_PERMISSION, reason, session?.trackingSessionId)
                } else if (!isLocationProviderEnabled()) {
                    unsubscribeLocationUpdates()
                    updateState(TrackingState.PAUSED_PROVIDER, "GPS_DISABLED", session?.trackingSessionId)
                } else if (session != null && !db.isOrderTerminal(session.orderType, session.orderId)) {
                    if (!isSubscribed && subscribeToLocationUpdates(currentIntervalMs)) {
                        updateState(TrackingState.ACTIVE, null, session.trackingSessionId)
                    }
                }
            }

            ACTION_STOP_TERMINAL -> {
                val sessionId = intent.getStringExtra(EXTRA_TRACKING_SESSION_ID) ?: activeSession?.trackingSessionId
                val orderType = intent.getStringExtra(EXTRA_ORDER_TYPE) ?: activeSession?.orderType
                val orderId = intent.getStringExtra(EXTRA_ORDER_ID) ?: activeSession?.orderId
                val isOnline = intent.getBooleanExtra(EXTRA_IS_ONLINE, true)
                val requestedTimeout = intent.getLongExtra(EXTRA_FLUSH_TIMEOUT_MS, TERMINAL_FLUSH_WINDOW_MS)
                val boundedTimeout = requestedTimeout.coerceIn(0L, TERMINAL_FLUSH_WINDOW_MS)

                providerRecoveryCoordinator.invalidateLifecycle()
                unregisterProviderReceiver()
                unsubscribeLocationUpdates()
                if (orderType != null && orderId != null) {
                    db.markOrderTerminalIntent(orderType, orderId, sessionId)
                } else if (sessionId != null) {
                    val existing = db.getSession(sessionId)
                    if (existing != null) {
                        db.markOrderTerminalIntent(existing.orderType, existing.orderId, sessionId)
                    }
                }

                activeSession = null
                activeSessionIdForTesting = null
                updateState(TrackingState.TERMINAL, "ORDER_TERMINAL", sessionId)

                val hasBridge = BasytaLocationEventBus.listener != null
                val hasPendingPoints = sessionId != null && db.countBufferedPoints(sessionId) > 0

                if (sessionId == null || !isOnline || !hasBridge || !hasPendingPoints || boundedTimeout == 0L) {
                    if (sessionId != null) {
                        val reason = if (!isOnline) "OFFLINE_TERMINAL_PURGE" else "TERMINAL_SHUTDOWN_PURGE"
                        db.purgeTerminalSessionPoints(sessionId, reason)
                    }
                    stopSelfCleanly()
                    return START_NOT_STICKY
                }

                // Wait up to strict 3000ms window for TypeScript transport to flush eligible points
                cancelPendingTerminalFlush()
                pendingTerminalSessionId = sessionId
                val timeoutRunnable = Runnable {
                    finalizeTerminalShutdown(sessionId, "TERMINAL_TIMEOUT_PURGE")
                }
                pendingTerminalRunnable = timeoutRunnable
                mainHandler.postDelayed(timeoutRunnable, boundedTimeout)

                if (orderType != null && orderId != null) {
                    BasytaLocationEventBus.emitTerminalFlushRequested(sessionId, orderType, orderId, boundedTimeout)
                }
                return START_NOT_STICKY
            }

            ACTION_TERMINAL_FLUSH_DONE -> {
                val sessionId = intent.getStringExtra(EXTRA_TRACKING_SESSION_ID) ?: pendingTerminalSessionId
                if (sessionId != null) {
                    finalizeTerminalShutdown(sessionId, "TERMINAL_FLUSHED_PURGE")
                } else {
                    stopSelfCleanly()
                }
                return START_NOT_STICKY
            }
        }

        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val session = activeSession
        if (session == null || db.isOrderTerminal(session.orderType, session.orderId) || !hasFineLocationPermission()) {
            stopSelfCleanly()
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        providerRecoveryCoordinator.invalidateLifecycle(destroyed = true)
        unregisterProviderReceiver()
        cancelPendingTerminalFlush()
        unsubscribeLocationUpdates()
        isServiceRunningForTesting = false
        activeSessionIdForTesting = null
        mainHandler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun finalizeTerminalShutdown(sessionId: String, reason: String) {
        cancelPendingTerminalFlush()
        db.purgeTerminalSessionPoints(sessionId, reason)
        stopSelfCleanly()
    }

    private fun cancelPendingTerminalFlush() {
        pendingTerminalRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingTerminalRunnable = null
        pendingTerminalSessionId = null
    }

    private fun updateState(state: TrackingState, reason: String?, sessionId: String?) {
        currentStateForTesting = state
        BasytaLocationEventBus.emitState(state, reason, sessionId)
    }

    private fun startForegroundWithNotification(): Boolean {
        if (!hasNotificationPermission()) {
            Log.w(TAG, "POST_NOTIFICATIONS not granted; foreground notification may be suppressed")
        }
        val notification = LocationNotificationHelper.buildTrackingNotification(applicationContext, currentLocale)
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    LocationNotificationHelper.NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
                )
            } else {
                startForeground(LocationNotificationHelper.NOTIFICATION_ID, notification)
            }
            true
        } catch (sec: SecurityException) {
            Log.w(TAG, "SecurityException starting location FGS: ${sec.message}")
            false
        } catch (ex: Exception) {
            Log.w(TAG, "Failed starting location FGS: ${ex.message}")
            false
        }
    }

    private fun hasFineLocationPermission(): Boolean {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
    }

    private fun hasCoarseLocationPermission(): Boolean {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
    }

    private fun hasNotificationPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    private fun isLocationProviderEnabled(): Boolean {
        val lm = locationManager ?: return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            lm.isLocationEnabled
        } else {
            lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
        }
    }

    private fun subscribeToLocationUpdates(intervalMs: Long): Boolean {
        unsubscribeLocationUpdates()
        if (!hasFineLocationPermission()) {
            val reason = if (hasCoarseLocationPermission()) "APPROXIMATE_ONLY" else "PERMISSION_REVOKED"
            updateState(TrackingState.PAUSED_PERMISSION, reason, activeSession?.trackingSessionId)
            return false
        }
        if (!isLocationProviderEnabled()) {
            updateState(TrackingState.PAUSED_PROVIDER, "GPS_DISABLED", activeSession?.trackingSessionId)
            return false
        }
        val lm = locationManager ?: return false
        return try {
            val provider = if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                LocationManager.GPS_PROVIDER
            } else {
                LocationManager.NETWORK_PROVIDER
            }
            lm.requestLocationUpdates(provider, intervalMs, 0f, locationListener, Looper.getMainLooper())
            isSubscribed = true
            Log.i(TAG, "Subscribed to location updates intervalMs=$intervalMs")
            true
        } catch (sec: SecurityException) {
            isSubscribed = false
            updateState(TrackingState.PAUSED_PERMISSION, "SECURITY_EXCEPTION", activeSession?.trackingSessionId)
            Log.w(TAG, "SecurityException subscribing to location updates: ${sec.message}")
            false
        } catch (ex: Exception) {
            isSubscribed = false
            updateState(TrackingState.ERROR, "SUBSCRIBE_FAILED", activeSession?.trackingSessionId)
            Log.w(TAG, "Failed subscribing to location updates: ${ex.message}")
            false
        }
    }

    private fun unsubscribeLocationUpdates() {
        if (isSubscribed) {
            try {
                locationManager?.removeUpdates(locationListener)
            } catch (_: SecurityException) {
                // ignore
            } catch (_: Exception) {
                // ignore
            }
            isSubscribed = false
        }
    }

    private fun handleLocationFix(location: Location) {
        val session = activeSession ?: return
        if (!hasFineLocationPermission()) {
            unsubscribeLocationUpdates()
            val reason = if (hasCoarseLocationPermission()) "APPROXIMATE_ONLY" else "PERMISSION_REVOKED"
            updateState(TrackingState.PAUSED_PERMISSION, reason, session.trackingSessionId)
            return
        }
        if (db.isOrderTerminal(session.orderType, session.orderId)) {
            unsubscribeLocationUpdates()
            stopSelfCleanly()
            return
        }
        if (!location.hasAccuracy() || location.accuracy <= 0f || location.accuracy > 75f) {
            return
        }
        if (!location.latitude.isFinite() || !location.longitude.isFinite() ||
            location.latitude < -90.0 || location.latitude > 90.0 ||
            location.longitude < -180.0 || location.longitude > 180.0 ||
            (location.latitude == 0.0 && location.longitude == 0.0)
        ) {
            return
        }
        val seq = db.appendPoint(
            trackingSessionId = session.trackingSessionId,
            orderType = session.orderType,
            orderId = session.orderId,
            captainId = session.captainId,
            latitude = location.latitude,
            longitude = location.longitude,
            accuracyMeters = location.accuracy.toDouble(),
            speedMps = if (location.hasSpeed()) location.speed.toDouble() else null,
            headingDegrees = if (location.hasBearing()) location.bearing.toDouble() else null,
            isBuffered = false,
            capturedAtMs = location.time,
        )
        if (seq != null) {
            // Never log raw coordinates
            Log.d(TAG, "Persisted fix seq=$seq session=${session.trackingSessionId}")
            BasytaLocationEventBus.emitPointBuffered(session.trackingSessionId, seq)
        }
    }

    private fun registerProviderReceiver() {
        if (providerRecoveryCoordinator.isReceiverRegistered || providerRecoveryCoordinator.isDestroyed) {
            return
        }
        try {
            val filter = IntentFilter(LocationManager.PROVIDERS_CHANGED_ACTION)
            ContextCompat.registerReceiver(
                this,
                providerStateReceiver,
                filter,
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
            providerRecoveryCoordinator.markReceiverRegistered(true)
        } catch (ex: Exception) {
            Log.w(TAG, "Failed registering provider receiver: ${ex.message}")
        }
    }

    private fun unregisterProviderReceiver() {
        if (!providerRecoveryCoordinator.isReceiverRegistered) {
            return
        }
        try {
            unregisterReceiver(providerStateReceiver)
        } catch (_: IllegalArgumentException) {
            // already unregistered
        } catch (_: Exception) {
            // ignore
        }
        providerRecoveryCoordinator.markReceiverRegistered(false)
    }

    private fun stopSelfCleanly() {
        unregisterProviderReceiver()
        unsubscribeLocationUpdates()
        try {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } catch (_: Exception) {
            // ignore
        }
        stopSelf()
    }
}
