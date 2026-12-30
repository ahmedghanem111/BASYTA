package com.basyta.captain.location

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.util.concurrent.atomic.AtomicBoolean

@ReactModule(name = BasytaLocationModule.NAME)
class BasytaLocationModule(
    private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext), BasytaLocationEventListener, LifecycleEventListener {

    companion object {
        const val NAME = "BasytaLocationModule"
        const val EVENT_STATE_CHANGED = "BasytaLocation:StateChanged"
        const val EVENT_POINT_BUFFERED = "BasytaLocation:PointBuffered"
        const val EVENT_TERMINAL_FLUSH_REQUESTED = "BasytaLocation:TerminalFlushRequested"
        const val EVENT_NETWORK_CHANGED = "BasytaLocation:NetworkChanged"
        private const val TAG = "BasytaLocationModule"
    }

    private val db = LocationBufferDatabase.getInstance(reactContext.applicationContext)
    private val networkStateMachine = NetworkConnectivityStateMachine()
    private var connectivityManager: ConnectivityManager? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    override fun getName(): String = NAME

    override fun initialize() {
        super.initialize()
        BasytaLocationEventBus.listener = this
        reactContext.addLifecycleEventListener(this)
        registerNetworkCallback()
    }

    override fun invalidate() {
        networkStateMachine.invalidate()
        unregisterNetworkCallback()
        if (BasytaLocationEventBus.listener === this) {
            BasytaLocationEventBus.listener = null
        }
        reactContext.removeLifecycleEventListener(this)
        super.invalidate()
    }

    private fun networkKey(network: Network): String {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            network.networkHandle.toString()
        } else {
            network.toString()
        }
    }

    private fun matchesTrackedNetwork(caps: NetworkCapabilities?): Boolean {
        if (caps == null) return false
        if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) return false
        if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_RESTRICTED)) return false
        if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_TRUSTED)) return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
            !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
        ) {
            return false
        }
        return true
    }

    private fun extractCapabilities(caps: NetworkCapabilities?): Pair<Boolean, Boolean> {
        if (!matchesTrackedNetwork(caps)) return false to false
        val isValidated = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            caps!!.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        } else {
            true
        }
        return true to isValidated
    }

    private fun emitNetworkStateTransition(result: NetworkTransitionResult) {
        val emitVal = result.emitConnected ?: return
        if (networkStateMachine.isInvalidated()) return
        Log.i(TAG, "NetworkState transition -> state=${result.state} emit isConnected=$emitVal")
        val map = Arguments.createMap().apply {
            putBoolean("isConnected", emitVal)
        }
        emitEvent(EVENT_NETWORK_CHANGED, map)
    }

    @Suppress("DEPRECATION")
    private fun collectInitialNetworks(cm: ConnectivityManager): List<NetworkSnapshot> {
        return try {
            val result = mutableListOf<NetworkSnapshot>()
            for (net in cm.allNetworks) {
                val caps = cm.getNetworkCapabilities(net)
                val (hasInternet, isValidated) = extractCapabilities(caps)
                if (hasInternet) {
                    result.add(NetworkSnapshot(networkKey(net), hasInternet, isValidated))
                }
            }
            result
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun registerNetworkCallback() {
        try {
            val cm = reactContext.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return
            connectivityManager = cm
            val initialNetworks = collectInitialNetworks(cm)
            val initiallyConnected = initialNetworks.any { it.isUsable }
            val initialState = networkStateMachine.initializeBaseline(initiallyConnected)

            val callback = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    val key = networkKey(network)
                    val (hasInternet, isValidated) = extractCapabilities(cm.getNetworkCapabilities(network))
                    val res = networkStateMachine.onAvailable(key, hasInternet, isValidated)
                    Log.i(TAG, "NetworkCallback.onAvailable net=$key hasInternet=$hasInternet validated=$isValidated state=${res.state}")
                    emitNetworkStateTransition(res)
                }

                override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                    val key = networkKey(network)
                    val (hasInternet, isValidated) = extractCapabilities(networkCapabilities)
                    val res = networkStateMachine.onCapabilitiesChanged(key, hasInternet, isValidated)
                    if (res.emitConnected != null) {
                        Log.i(TAG, "NetworkCallback.onCapabilitiesChanged net=$key hasInternet=$hasInternet validated=$isValidated state=${res.state}")
                    }
                    emitNetworkStateTransition(res)
                }

                override fun onLost(network: Network) {
                    val key = networkKey(network)
                    var res = networkStateMachine.onLost(key)
                    // Reconcile against live system networks if any tracked network disappeared without an individual callback
                    if (networkStateMachine.trackedNetworkCount() > 0) {
                        val liveIds = collectInitialNetworks(cm).map { it.id }.toSet()
                        if (liveIds.isEmpty()) {
                            res = networkStateMachine.reconcileActiveNetworks(emptyList())
                        }
                    }
                    Log.i(TAG, "NetworkCallback.onLost net=$key state=${res.state} remaining=${networkStateMachine.trackedNetworkCount()}")
                    emitNetworkStateTransition(res)
                }

                override fun onUnavailable() {
                    val res = networkStateMachine.onUnavailable()
                    Log.i(TAG, "NetworkCallback.onUnavailable state=${res.state}")
                    emitNetworkStateTransition(res)
                }
            }
            networkCallback = callback
            val request = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            cm.registerNetworkCallback(request, callback)
            Log.i(TAG, "Registered network callback initialState=$initialState tracked=${initialNetworks.size}")
        } catch (ex: Exception) {
            Log.w(TAG, "Failed registering network callback: ${ex.message}")
        }
    }

    private fun unregisterNetworkCallback() {
        val cm = connectivityManager
        val cb = networkCallback
        connectivityManager = null
        networkCallback = null
        if (cm != null && cb != null) {
            try {
                cm.unregisterNetworkCallback(cb)
            } catch (ex: Exception) {
                Log.w(TAG, "Failed unregistering network callback: ${ex.message}")
            }
        }
    }

    override fun onHostResume() {
        // Recheck permissions/provider when Activity resumes (e.g., returning from Android Settings)
        val active = db.getActiveSession()
        if (active != null) {
            val intent = Intent(reactContext, BasytaLocationService::class.java).apply {
                action = BasytaLocationService.ACTION_RECHECK_PERMISSIONS
            }
            try {
                reactContext.startService(intent)
            } catch (_: Exception) {
                // ignore if backgrounded
            }
        }
    }

    override fun onHostPause() {}

    override fun onHostDestroy() {}

    override fun onTrackingStateChanged(state: TrackingState, reason: String?, sessionId: String?) {
        val map = Arguments.createMap().apply {
            putString("trackingState", state.name)
            if (reason != null) putString("reason", reason) else putNull("reason")
            if (sessionId != null) putString("trackingSessionId", sessionId) else putNull("trackingSessionId")
        }
        emitEvent(EVENT_STATE_CHANGED, map)
    }

    override fun onPointBuffered(sessionId: String, sequence: Long) {
        val map = Arguments.createMap().apply {
            putString("trackingSessionId", sessionId)
            putDouble("locationSequence", sequence.toDouble())
        }
        emitEvent(EVENT_POINT_BUFFERED, map)
    }

    override fun onTerminalFlushRequested(
        sessionId: String,
        orderType: String,
        orderId: String,
        timeoutMs: Long,
    ) {
        val map = Arguments.createMap().apply {
            putString("trackingSessionId", sessionId)
            putString("orderType", orderType)
            putString("orderId", orderId)
            putDouble("timeoutMs", timeoutMs.toDouble())
        }
        emitEvent(EVENT_TERMINAL_FLUSH_REQUESTED, map)
    }

    private fun emitEvent(eventName: String, params: WritableMap) {
        if (networkStateMachine.isInvalidated() || !reactContext.hasActiveReactInstance()) {
            return
        }
        try {
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(eventName, params)
        } catch (ex: Exception) {
            Log.w(TAG, "Failed emitting event $eventName: ${ex.message}")
        }
    }

    private inline fun runSafe(promise: Promise, block: (resolveOnce: (Any?) -> Unit, rejectOnce: (String, String, Throwable?) -> Unit) -> Unit) {
        val settled = AtomicBoolean(false)
        val resolveOnce: (Any?) -> Unit = { value ->
            if (settled.compareAndSet(false, true)) {
                promise.resolve(value)
            }
        }
        val rejectOnce: (String, String, Throwable?) -> Unit = { code, message, err ->
            if (settled.compareAndSet(false, true)) {
                promise.reject(code, message, err)
            }
        }
        try {
            block(resolveOnce, rejectOnce)
        } catch (ex: TerminalOrderException) {
            rejectOnce(ex.code, ex.message ?: ex.code, ex)
        } catch (sec: SecurityException) {
            rejectOnce("SECURITY_EXCEPTION", sec.message ?: "Permission denied", sec)
        } catch (ex: Throwable) {
            rejectOnce("NATIVE_TRACKING_ERROR", ex.message ?: "Unexpected native error", ex)
        }
    }

    @ReactMethod
    fun addListener(eventName: String) {
        // Required by React Native NativeEventEmitter
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Required by React Native NativeEventEmitter
    }

    @ReactMethod
    fun startTracking(params: ReadableMap, promise: Promise) = runSafe(promise) { resolve, reject ->
        val sessionId = params.getString("trackingSessionId")
            ?: return@runSafe reject("INVALID_PARAMS", "trackingSessionId is required", null)
        val orderType = params.getString("orderType")
            ?: return@runSafe reject("INVALID_PARAMS", "orderType is required", null)
        val orderId = params.getString("orderId")
            ?: return@runSafe reject("INVALID_PARAMS", "orderId is required", null)
        val captainId = params.getString("captainId")
            ?: return@runSafe reject("INVALID_PARAMS", "captainId is required", null)
        val locale = if (params.hasKey("locale")) params.getString("locale") ?: "ar" else "ar"

        val perms = buildPermissionSnapshot()
        if (!perms.getBoolean("fineGranted")) {
            val reason = if (perms.getBoolean("coarseGranted")) "APPROXIMATE_ONLY" else "PERMISSION_REVOKED"
            reject(reason, "Precise location permission is required", null)
            return@runSafe
        }

        val session = db.startOrResumeSession(sessionId, orderType, orderId, captainId)

        val intent = Intent(reactContext, BasytaLocationService::class.java).apply {
            action = BasytaLocationService.ACTION_START
            putExtra(BasytaLocationService.EXTRA_TRACKING_SESSION_ID, session.trackingSessionId)
            putExtra(BasytaLocationService.EXTRA_ORDER_TYPE, session.orderType)
            putExtra(BasytaLocationService.EXTRA_ORDER_ID, session.orderId)
            putExtra(BasytaLocationService.EXTRA_CAPTAIN_ID, session.captainId)
            putExtra(BasytaLocationService.EXTRA_LOCALE, locale)
        }
        reactContext.startForegroundService(intent)

        val result = sessionToMap(session).apply {
            putString(
                "trackingState",
                if (perms.getBoolean("providerEnabled")) TrackingState.ACTIVE.name else TrackingState.PAUSED_PROVIDER.name,
            )
        }
        resolve(result)
    }

    @ReactMethod
    fun updateTrackingInterval(intervalMs: Double, promise: Promise) = runSafe(promise) { resolve, _ ->
        val bounded = if (intervalMs.toLong() >= BasytaLocationService.STATIONARY_INTERVAL_MS) {
            BasytaLocationService.STATIONARY_INTERVAL_MS
        } else {
            BasytaLocationService.MOVING_INTERVAL_MS
        }
        db.getActiveSession()?.let { db.updateSessionInterval(it.trackingSessionId, bounded) }
        val intent = Intent(reactContext, BasytaLocationService::class.java).apply {
            action = BasytaLocationService.ACTION_UPDATE_INTERVAL
            putExtra(BasytaLocationService.EXTRA_INTERVAL_MS, bounded)
        }
        try {
            reactContext.startService(intent)
        } catch (_: Exception) {
            // Service may not be running yet; interval persisted in SQLite
        }
        resolve(bounded.toDouble())
    }

    @ReactMethod
    fun stopTracking(trackingSessionId: String, promise: Promise) = runSafe(promise) { resolve, _ ->
        db.markSessionStopped(trackingSessionId)
        val intent = Intent(reactContext, BasytaLocationService::class.java).apply {
            action = BasytaLocationService.ACTION_STOP_PAUSED
            putExtra(BasytaLocationService.EXTRA_TRACKING_SESSION_ID, trackingSessionId)
        }
        try {
            reactContext.startService(intent)
        } catch (_: Exception) {
            // ignore if service is not running
        }
        resolve(true)
    }

    @ReactMethod
    fun stopTerminal(params: ReadableMap, promise: Promise) = runSafe(promise) { resolve, reject ->
        val orderType = params.getString("orderType")
            ?: return@runSafe reject("INVALID_PARAMS", "orderType is required", null)
        val orderId = params.getString("orderId")
            ?: return@runSafe reject("INVALID_PARAMS", "orderId is required", null)
        val trackingSessionId = if (params.hasKey("trackingSessionId")) params.getString("trackingSessionId") else null
        val isOnline = if (params.hasKey("isOnline")) params.getBoolean("isOnline") else true
        val timeoutMs = if (params.hasKey("timeoutMs")) {
            params.getDouble("timeoutMs").toLong().coerceIn(0L, BasytaLocationService.TERMINAL_FLUSH_WINDOW_MS)
        } else {
            BasytaLocationService.TERMINAL_FLUSH_WINDOW_MS
        }

        val affected = db.markOrderTerminalIntent(orderType, orderId, trackingSessionId)
        val targetSid = trackingSessionId ?: affected.firstOrNull()

        val intent = Intent(reactContext, BasytaLocationService::class.java).apply {
            action = BasytaLocationService.ACTION_STOP_TERMINAL
            if (targetSid != null) putExtra(BasytaLocationService.EXTRA_TRACKING_SESSION_ID, targetSid)
            putExtra(BasytaLocationService.EXTRA_ORDER_TYPE, orderType)
            putExtra(BasytaLocationService.EXTRA_ORDER_ID, orderId)
            putExtra(BasytaLocationService.EXTRA_IS_ONLINE, isOnline)
            putExtra(BasytaLocationService.EXTRA_FLUSH_TIMEOUT_MS, timeoutMs)
        }
        try {
            reactContext.startService(intent)
        } catch (_: Exception) {
            // Service not running; purge offline/immediately if requested
            if (!isOnline && targetSid != null) {
                db.purgeTerminalSessionPoints(targetSid, "OFFLINE_TERMINAL_PURGE")
            }
        }

        val ids = Arguments.createArray()
        affected.forEach { ids.pushString(it) }
        resolve(ids)
    }

    @ReactMethod
    fun completeTerminalFlush(trackingSessionId: String, promise: Promise) = runSafe(promise) { resolve, _ ->
        db.purgeTerminalSessionPoints(trackingSessionId, "TERMINAL_FLUSHED_PURGE")
        val intent = Intent(reactContext, BasytaLocationService::class.java).apply {
            action = BasytaLocationService.ACTION_TERMINAL_FLUSH_DONE
            putExtra(BasytaLocationService.EXTRA_TRACKING_SESSION_ID, trackingSessionId)
        }
        try {
            reactContext.startService(intent)
        } catch (_: Exception) {
            // ignore
        }
        resolve(true)
    }

    @ReactMethod
    fun notifyPermissionChanged(promise: Promise) = runSafe(promise) { resolve, _ ->
        val perms = buildPermissionSnapshot()
        val intent = Intent(reactContext, BasytaLocationService::class.java).apply {
            action = BasytaLocationService.ACTION_RECHECK_PERMISSIONS
        }
        try {
            reactContext.startService(intent)
        } catch (_: Exception) {
            // ignore
        }
        val state = computeTrackingState(perms)
        onTrackingStateChanged(state.first, state.second, db.getActiveSession()?.trackingSessionId)
        resolve(perms)
    }

    @ReactMethod
    fun getTrackingStatus(promise: Promise) = runSafe(promise) { resolve, _ ->
        val perms = buildPermissionSnapshot()
        val active = db.getActiveSession()
        val rebootSession = db.getPendingRebootRecoverySession()
        val state = computeTrackingState(perms)

        val result = Arguments.createMap().apply {
            putString("trackingState", state.first.name)
            if (state.second != null) putString("reason", state.second) else putNull("reason")
            putMap("permissions", perms)
            putInt("bufferedCount", db.countBufferedPoints(active?.trackingSessionId))
            if (active != null) putMap("activeSession", sessionToMap(active)) else putNull("activeSession")
            if (rebootSession != null) {
                putMap("pendingRebootRecovery", sessionToMap(rebootSession))
            } else {
                putNull("pendingRebootRecovery")
            }
        }
        resolve(result)
    }

    @ReactMethod
    fun getBufferedPointCount(trackingSessionId: String?, promise: Promise) = runSafe(promise) { resolve, _ ->
        resolve(db.countBufferedPoints(trackingSessionId))
    }

    @ReactMethod
    fun appendPointNative(point: ReadableMap, promise: Promise) = runSafe(promise) { resolve, reject ->
        val sessionId = point.getString("trackingSessionId")
            ?: return@runSafe reject("INVALID_PARAMS", "trackingSessionId is required", null)
        val orderType = point.getString("orderType")
            ?: return@runSafe reject("INVALID_PARAMS", "orderType is required", null)
        val orderId = point.getString("orderId")
            ?: return@runSafe reject("INVALID_PARAMS", "orderId is required", null)
        val captainId = point.getString("captainId")
            ?: return@runSafe reject("INVALID_PARAMS", "captainId is required", null)

        val seq = db.appendPoint(
            trackingSessionId = sessionId,
            orderType = orderType,
            orderId = orderId,
            captainId = captainId,
            latitude = point.getDouble("latitude"),
            longitude = point.getDouble("longitude"),
            accuracyMeters = point.getDouble("accuracyMeters"),
            speedMps = if (point.hasKey("speedMps") && !point.isNull("speedMps")) point.getDouble("speedMps") else null,
            headingDegrees = if (point.hasKey("headingDegrees") && !point.isNull("headingDegrees")) point.getDouble("headingDegrees") else null,
            isBuffered = if (point.hasKey("isBuffered")) point.getBoolean("isBuffered") else false,
            capturedAtMs = point.getDouble("capturedAtMs").toLong(),
        )
        if (seq == null) {
            resolve(null)
        } else {
            onPointBuffered(sessionId, seq)
            resolve(seq.toDouble())
        }
    }

    @ReactMethod
    fun flushPendingPoints(trackingSessionId: String?, promise: Promise) = runSafe(promise) { resolve, _ ->
        val targetSid = trackingSessionId ?: db.getPendingSessionIds().firstOrNull()
        if (targetSid == null) {
            resolve(null)
            return@runSafe
        }
        val points = db.extractBatch(targetSid)
        if (points.isEmpty()) {
            resolve(null)
            return@runSafe
        }
        val first = points.first()
        val arr = Arguments.createArray()
        for (pt in points) {
            val m = Arguments.createMap().apply {
                putDouble("locationSequence", pt.locationSequence.toDouble())
                putDouble("latitude", pt.latitude)
                putDouble("longitude", pt.longitude)
                putDouble("accuracyMeters", pt.accuracyMeters)
                if (pt.speedMps != null) putDouble("speedMps", pt.speedMps)
                if (pt.headingDegrees != null) putDouble("headingDegrees", pt.headingDegrees)
                putBoolean("isBuffered", pt.isBuffered)
                putString("capturedAt", java.time.Instant.ofEpochMilli(pt.capturedAtMs).toString())
            }
            arr.pushMap(m)
        }
        val batch = Arguments.createMap().apply {
            putString("orderType", first.orderType)
            putString("orderId", first.orderId)
            putString("trackingSessionId", first.trackingSessionId)
            putArray("points", arr)
        }
        resolve(batch)
    }

    @ReactMethod
    fun acknowledgeUploadedSequences(trackingSessionId: String, sequences: ReadableArray, promise: Promise) =
        runSafe(promise) { resolve, _ ->
            val seqList = mutableListOf<Long>()
            for (i in 0 until sequences.size()) {
                seqList.add(sequences.getDouble(i).toLong())
            }
            db.deleteSequences(trackingSessionId, seqList)
            resolve(seqList.size)
        }

    @ReactMethod
    fun quarantineRejectedPoints(trackingSessionId: String, rejections: ReadableArray, promise: Promise) =
        runSafe(promise) { resolve, _ ->
            val pairs = mutableListOf<Pair<Long, String>>()
            for (i in 0 until rejections.size()) {
                val item = rejections.getMap(i) ?: continue
                val seq = item.getDouble("locationSequence").toLong()
                val code = item.getString("code") ?: "UNKNOWN_REJECTION"
                pairs.add(seq to code)
            }
            val quarantined = db.quarantineRejectedPoints(trackingSessionId, pairs)
            resolve(quarantined)
        }

    @ReactMethod
    fun getPreviouslySubmittedSequencesNative(trackingSessionId: String, promise: Promise) =
        runSafe(promise) { resolve, _ ->
            val arr = Arguments.createArray()
            db.getSubmittedSequences(trackingSessionId).forEach { arr.pushDouble(it.toDouble()) }
            resolve(arr)
        }

    @ReactMethod
    fun markSequencesSubmittedNative(trackingSessionId: String, sequences: ReadableArray, promise: Promise) =
        runSafe(promise) { resolve, reject ->
            if (trackingSessionId.isBlank()) {
                return@runSafe reject("INVALID_PARAMS", "trackingSessionId is required", null)
            }
            val seqList = mutableListOf<Long>()
            for (i in 0 until sequences.size()) {
                seqList.add(sequences.getDouble(i).toLong())
            }
            val updated = db.markSequencesSubmitted(trackingSessionId, seqList)
            resolve(updated)
        }

    @ReactMethod
    fun getPendingSessionIdsNative(promise: Promise) = runSafe(promise) { resolve, _ ->
        val arr = Arguments.createArray()
        db.getPendingSessionIds().forEach { arr.pushString(it) }
        resolve(arr)
    }

    private fun buildPermissionSnapshot(): WritableMap {
        val fine = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        val background = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContextCompat.checkSelfPermission(reactContext, Manifest.permission.ACCESS_BACKGROUND_LOCATION) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        val notifications = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(reactContext, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        val lm = reactContext.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        val providerEnabled = if (lm == null) {
            false
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            lm.isLocationEnabled
        } else {
            lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
        }

        return Arguments.createMap().apply {
            putBoolean("fineGranted", fine)
            putBoolean("coarseGranted", coarse)
            putBoolean("backgroundGranted", background)
            putBoolean("notificationsGranted", notifications)
            putBoolean("providerEnabled", providerEnabled)
        }
    }

    private fun computeTrackingState(perms: WritableMap): Pair<TrackingState, String?> {
        val active = db.getActiveSession()
        if (db.getPendingRebootRecoverySession() != null) {
            return TrackingState.RECOVERING to "REBOOT_RECOVERY_PENDING"
        }
        if (active == null) {
            return TrackingState.TERMINAL to null
        }
        if (!perms.getBoolean("fineGranted")) {
            val reason = if (perms.getBoolean("coarseGranted")) "APPROXIMATE_ONLY" else "PERMISSION_REVOKED"
            return TrackingState.PAUSED_PERMISSION to reason
        }
        if (!perms.getBoolean("providerEnabled")) {
            return TrackingState.PAUSED_PROVIDER to "GPS_DISABLED"
        }
        if (!BasytaLocationService.isServiceRunningForTesting ||
            BasytaLocationService.activeSessionIdForTesting != active.trackingSessionId
        ) {
            return TrackingState.RECOVERING to "SERVICE_RECOVERY_NEEDED"
        }
        return TrackingState.ACTIVE to null
    }

    private fun sessionToMap(s: TrackingSessionRecord): WritableMap {
        return Arguments.createMap().apply {
            putString("trackingSessionId", s.trackingSessionId)
            putString("orderType", s.orderType)
            putString("orderId", s.orderId)
            putString("captainId", s.captainId)
            putDouble("nextSequence", s.nextSequence.toDouble())
            putString("status", s.status)
            putDouble("intervalMs", s.intervalMs.toDouble())
            putBoolean("pendingRebootRecovery", s.pendingRebootRecovery)
            putDouble("createdAtMs", s.createdAtMs.toDouble())
        }
    }
}
