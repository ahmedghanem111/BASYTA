package com.basyta.captain.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NetworkConnectivityStateMachineTest {

    @Test
    fun `1 wifi available and validated then lost`() {
        val sm = NetworkConnectivityStateMachine()
        assertEquals(NetworkConnectionState.DISCONNECTED, sm.initialize(emptyList()))

        val avail = sm.onAvailable("wifi-1", hasInternet = true, isValidated = false)
        assertEquals(NetworkConnectionState.CONNECTING, avail.state)
        assertNull(avail.emitConnected)

        val cap = sm.onCapabilitiesChanged("wifi-1", hasInternet = true, isValidated = true)
        assertEquals(NetworkConnectionState.CONNECTED, cap.state)
        assertEquals(true, cap.emitConnected)

        val lost = sm.onLost("wifi-1")
        assertEquals(NetworkConnectionState.DISCONNECTED, lost.state)
        assertEquals(false, lost.emitConnected)
    }

    @Test
    fun `2 mobile data available and validated then lost`() {
        val sm = NetworkConnectivityStateMachine()
        sm.initialize(emptyList())

        val avail = sm.onAvailable("cell-1", hasInternet = true, isValidated = false)
        assertEquals(NetworkConnectionState.CONNECTING, avail.state)
        assertNull(avail.emitConnected)

        val cap = sm.onCapabilitiesChanged("cell-1", hasInternet = true, isValidated = true)
        assertEquals(NetworkConnectionState.CONNECTED, cap.state)
        assertEquals(true, cap.emitConnected)

        val lost = sm.onLost("cell-1")
        assertEquals(NetworkConnectionState.DISCONNECTED, lost.state)
        assertEquals(false, lost.emitConnected)
    }

    @Test
    fun `3 wifi to mobile data handover without connectivity outage`() {
        val sm = NetworkConnectivityStateMachine()
        assertEquals(
            NetworkConnectionState.CONNECTED,
            sm.initialize(listOf(NetworkSnapshot("wifi-1", hasInternet = true, isValidated = true))),
        )

        val cellAvail = sm.onAvailable("cell-1", hasInternet = true, isValidated = true)
        assertEquals(NetworkConnectionState.CONNECTED, cellAvail.state)
        assertNull(cellAvail.emitConnected)

        val wifiLost = sm.onLost("wifi-1")
        assertEquals(NetworkConnectionState.CONNECTED, wifiLost.state)
        assertNull(wifiLost.emitConnected)
    }

    @Test
    fun `4 wifi loss followed by delayed onLost while mobile data already active`() {
        val sm = NetworkConnectivityStateMachine()
        sm.initialize(listOf(NetworkSnapshot("wifi-1", hasInternet = true, isValidated = true)))

        // Mobile data becomes active and validated
        assertNull(sm.onAvailable("cell-1", hasInternet = true, isValidated = true).emitConnected)
        // Delayed onLost for wifi-1 arrives -> cell-1 remains active, no disconnect emitted
        val delayedLost = sm.onLost("wifi-1")
        assertEquals(NetworkConnectionState.CONNECTED, delayedLost.state)
        assertNull(delayedLost.emitConnected)
    }

    @Test
    fun `5 and 6 both transports lost then both transports restored`() {
        val sm = NetworkConnectivityStateMachine()
        sm.initialize(
            listOf(
                NetworkSnapshot("wifi-1", hasInternet = true, isValidated = true),
                NetworkSnapshot("cell-1", hasInternet = true, isValidated = true),
            ),
        )

        // Losing wifi while cell remains does NOT emit false
        val wifiLost = sm.onLost("wifi-1")
        assertEquals(NetworkConnectionState.CONNECTED, wifiLost.state)
        assertNull(wifiLost.emitConnected)

        // Losing cell with no remaining transport DOES emit false
        val cellLost = sm.onLost("cell-1")
        assertEquals(NetworkConnectionState.DISCONNECTED, cellLost.state)
        assertEquals(false, cellLost.emitConnected)

        // Restoring cell (unvalidated -> CONNECTING, no emit)
        val cellAvail = sm.onAvailable("cell-2", hasInternet = true, isValidated = false)
        assertEquals(NetworkConnectionState.CONNECTING, cellAvail.state)
        assertNull(cellAvail.emitConnected)

        // Validating cell -> CONNECTED, emits true once
        val cellValidated = sm.onCapabilitiesChanged("cell-2", hasInternet = true, isValidated = true)
        assertEquals(NetworkConnectionState.CONNECTED, cellValidated.state)
        assertEquals(true, cellValidated.emitConnected)

        // Restoring wifi afterwards -> remains CONNECTED, no duplicate emit
        val wifiRestored = sm.onAvailable("wifi-2", hasInternet = true, isValidated = true)
        assertEquals(NetworkConnectionState.CONNECTED, wifiRestored.state)
        assertNull(wifiRestored.emitConnected)
    }

    @Test
    fun `7 old network callback arriving after replacement network became active`() {
        val sm = NetworkConnectivityStateMachine()
        sm.initialize(emptyList())

        // Replacement network becomes validated first
        assertEquals(true, sm.onAvailable("net-new", hasInternet = true, isValidated = true).emitConnected)
        // Stale capability drop or loss on an older network must not disconnect net-new
        val staleCaps = sm.onCapabilitiesChanged("net-old", hasInternet = false, isValidated = false)
        assertEquals(NetworkConnectionState.CONNECTED, staleCaps.state)
        assertNull(staleCaps.emitConnected)

        val staleLost = sm.onLost("net-old")
        assertEquals(NetworkConnectionState.CONNECTED, staleLost.state)
        assertNull(staleLost.emitConnected)
    }

    @Test
    fun `8 duplicate onAvailable onCapabilitiesChanged and onLost callbacks are idempotent`() {
        val sm = NetworkConnectivityStateMachine()
        sm.initialize(emptyList())

        assertEquals(true, sm.onAvailable("net-1", hasInternet = true, isValidated = true).emitConnected)
        assertNull(sm.onAvailable("net-1", hasInternet = true, isValidated = true).emitConnected)
        assertNull(sm.onCapabilitiesChanged("net-1", hasInternet = true, isValidated = true).emitConnected)

        assertEquals(false, sm.onLost("net-1").emitConnected)
        assertNull(sm.onLost("net-1").emitConnected)
    }

    @Test
    fun `9 module invalidation suppresses pending callbacks`() {
        val sm = NetworkConnectivityStateMachine()
        sm.initialize(emptyList())
        sm.invalidate()
        assertTrue(sm.isInvalidated())

        assertNull(sm.onAvailable("net-1", hasInternet = true, isValidated = true).emitConnected)
        assertNull(sm.onCapabilitiesChanged("net-1", hasInternet = true, isValidated = true).emitConnected)
        assertNull(sm.onLost("net-1").emitConnected)
        assertNull(sm.onUnavailable().emitConnected)
    }

    @Test
    fun `10 initial registration establishes state without false reconnect events`() {
        val sm = NetworkConnectivityStateMachine()
        assertEquals(
            NetworkConnectionState.CONNECTED,
            sm.initialize(listOf(NetworkSnapshot("wifi-init", hasInternet = true, isValidated = true))),
        )
        // Replay of initial network callbacks must not emit a duplicate true event
        assertNull(sm.onAvailable("wifi-init", hasInternet = true, isValidated = true).emitConnected)
        assertNull(sm.onCapabilitiesChanged("wifi-init", hasInternet = true, isValidated = true).emitConnected)
    }
}
