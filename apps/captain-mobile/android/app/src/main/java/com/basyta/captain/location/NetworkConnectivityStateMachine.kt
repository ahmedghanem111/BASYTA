package com.basyta.captain.location

enum class NetworkConnectionState {
    DISCONNECTED,
    CONNECTING,
    CONNECTED,
}

data class NetworkSnapshot(
    val id: String,
    val hasInternet: Boolean,
    val isValidated: Boolean,
) {
    val isUsable: Boolean
        get() = hasInternet && isValidated
}

data class NetworkTransitionResult(
    val state: NetworkConnectionState,
    val emitConnected: Boolean?,
)

/**
 * Thread-safe, per-network connectivity state machine tracking individual Network identities,
 * internet capability, and validation status. Emits only meaningful transitions between
 * validated connectivity (CONNECTED) and non-validated/offline states (CONNECTING/DISCONNECTED).
 */
class NetworkConnectivityStateMachine {
    private val networks = LinkedHashMap<String, NetworkSnapshot>()
    private var state: NetworkConnectionState = NetworkConnectionState.DISCONNECTED
    private var lastEmittedConnected: Boolean? = null
    private var invalidated: Boolean = false

    private fun computeState(): NetworkConnectionState {
        if (networks.values.any { it.isUsable }) {
            return NetworkConnectionState.CONNECTED
        }
        if (networks.values.any { it.hasInternet }) {
            return NetworkConnectionState.CONNECTING
        }
        return NetworkConnectionState.DISCONNECTED
    }

    @Synchronized
    fun initialize(initialNetworks: List<NetworkSnapshot>): NetworkConnectionState {
        networks.clear()
        for (entry in initialNetworks) {
            networks[entry.id] = entry
        }
        state = computeState()
        lastEmittedConnected = (state == NetworkConnectionState.CONNECTED)
        return state
    }

    @Synchronized
    fun initializeBaseline(initiallyConnected: Boolean): NetworkConnectionState {
        networks.clear()
        state = if (initiallyConnected) NetworkConnectionState.CONNECTED else NetworkConnectionState.DISCONNECTED
        lastEmittedConnected = initiallyConnected
        return state
    }

    @Synchronized
    fun onAvailable(id: String, hasInternet: Boolean, isValidated: Boolean): NetworkTransitionResult {
        if (invalidated) {
            return NetworkTransitionResult(state, null)
        }
        networks[id] = NetworkSnapshot(id, hasInternet, isValidated)
        return evaluateTransition()
    }

    @Synchronized
    fun onCapabilitiesChanged(id: String, hasInternet: Boolean, isValidated: Boolean): NetworkTransitionResult {
        if (invalidated) {
            return NetworkTransitionResult(state, null)
        }
        networks[id] = NetworkSnapshot(id, hasInternet, isValidated)
        return evaluateTransition()
    }

    @Synchronized
    fun onLost(id: String): NetworkTransitionResult {
        if (invalidated) {
            return NetworkTransitionResult(state, null)
        }
        networks.remove(id)
        return evaluateTransition()
    }

    @Synchronized
    fun onUnavailable(): NetworkTransitionResult {
        if (invalidated) {
            return NetworkTransitionResult(state, null)
        }
        return evaluateTransition()
    }

    @Synchronized
    fun reconcileActiveNetworks(liveNetworks: List<NetworkSnapshot>): NetworkTransitionResult {
        if (invalidated) {
            return NetworkTransitionResult(state, null)
        }
        networks.clear()
        for (entry in liveNetworks) {
            networks[entry.id] = entry
        }
        return evaluateTransition()
    }

    @Synchronized
    fun invalidate() {
        invalidated = true
        networks.clear()
    }

    @Synchronized
    fun currentState(): NetworkConnectionState = state

    @Synchronized
    fun isInvalidated(): Boolean = invalidated

    @Synchronized
    fun trackedNetworkCount(): Int = networks.size

    private fun evaluateTransition(): NetworkTransitionResult {
        val nextState = computeState()
        state = nextState
        val isNowConnected = (nextState == NetworkConnectionState.CONNECTED)
        val shouldEmit = if (lastEmittedConnected == null || lastEmittedConnected != isNowConnected) {
            lastEmittedConnected = isNowConnected
            isNowConnected
        } else {
            null
        }
        return NetworkTransitionResult(nextState, shouldEmit)
    }
}
