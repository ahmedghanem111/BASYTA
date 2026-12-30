package com.basyta.captain.location

/**
 * Coordinates idempotent, lifecycle-safe GPS provider re-registration when
 * Android Location Services transitions between disabled and enabled states.
 */
internal class ProviderRecoveryCoordinator(
    private val hasFinePermission: () -> Boolean,
    private val hasCoarsePermission: () -> Boolean,
    private val isProviderEnabled: () -> Boolean,
    private val isOrderTerminal: (orderType: String, orderId: String) -> Boolean,
    private val isCurrentlySubscribed: () -> Boolean,
    private val subscribe: (intervalMs: Long) -> Boolean,
    private val unsubscribe: () -> Unit,
    private val emitState: (state: TrackingState, reason: String?, sessionId: String?) -> Unit,
    private val onTerminalCleanup: () -> Unit,
) {
    @Volatile
    var lifecycleGeneration: Long = 0L
        private set

    @Volatile
    var isDestroyed: Boolean = false
        private set

    @Volatile
    var isReceiverRegistered: Boolean = false
        private set

    fun beginActiveSessionLifecycle(): Long {
        if (isDestroyed) return lifecycleGeneration
        lifecycleGeneration += 1L
        return lifecycleGeneration
    }

    fun invalidateLifecycle(destroyed: Boolean = false): Long {
        if (destroyed) {
            isDestroyed = true
        }
        lifecycleGeneration += 1L
        return lifecycleGeneration
    }

    fun markReceiverRegistered(registered: Boolean) {
        isReceiverRegistered = registered
    }

    /**
     * Handles a provider state change (or asynchronous recovery callback) for the given
     * [expectedGeneration]. Stale callbacks or destroyed lifecycles are ignored.
     */
    fun onProviderStateChanged(
        session: TrackingSessionRecord?,
        intervalMs: Long,
        expectedGeneration: Long = lifecycleGeneration,
    ) {
        if (isDestroyed || expectedGeneration != lifecycleGeneration) {
            return
        }
        if (session == null) {
            return
        }
        if (isOrderTerminal(session.orderType, session.orderId)) {
            invalidateLifecycle()
            unsubscribe()
            onTerminalCleanup()
            return
        }
        if (!hasFinePermission()) {
            unsubscribe()
            val reason = if (hasCoarsePermission()) "APPROXIMATE_ONLY" else "PERMISSION_REVOKED"
            emitState(TrackingState.PAUSED_PERMISSION, reason, session.trackingSessionId)
            return
        }
        if (!isProviderEnabled()) {
            unsubscribe()
            emitState(TrackingState.PAUSED_PROVIDER, "GPS_DISABLED", session.trackingSessionId)
            return
        }
        if (isCurrentlySubscribed()) {
            return
        }
        if (subscribe(intervalMs)) {
            emitState(TrackingState.ACTIVE, null, session.trackingSessionId)
        }
    }
}
