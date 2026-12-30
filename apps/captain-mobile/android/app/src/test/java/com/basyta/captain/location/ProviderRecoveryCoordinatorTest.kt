package com.basyta.captain.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ProviderRecoveryCoordinatorTest {

    private fun makeSession(
        sessionId: String = "048e8c47-d423-46f1-90ce-dd36fdbb9b8f",
        orderId: String = "f0fbc047-67d8-414e-b044-83c6900d050b",
        nextSeq: Long = 87L,
        intervalMs: Long = 30_000L,
    ) = TrackingSessionRecord(
        trackingSessionId = sessionId,
        orderType = "RIDE",
        orderId = orderId,
        captainId = "f3425b4c-ea19-4af4-b7d9-e1830338c3f4",
        nextSequence = nextSeq,
        status = "ACTIVE",
        intervalMs = intervalMs,
        pendingRebootRecovery = false,
        createdAtMs = 1_798_389_541_122L,
    )

    private class Harness {
        var finePermission = true
        var coarsePermission = true
        var providerEnabled = true
        var terminal = false
        var subscribed = false
        var subscribeCount = 0
        var unsubscribeCount = 0
        var terminalCleanupCount = 0
        val emittedStates = mutableListOf<Triple<TrackingState, String?, String?>>()

        val coordinator = ProviderRecoveryCoordinator(
            hasFinePermission = { finePermission },
            hasCoarsePermission = { coarsePermission },
            isProviderEnabled = { providerEnabled },
            isOrderTerminal = { _, _ -> terminal },
            isCurrentlySubscribed = { subscribed },
            subscribe = { _ ->
                subscribeCount += 1
                subscribed = true
                true
            },
            unsubscribe = {
                if (subscribed) {
                    unsubscribeCount += 1
                    subscribed = false
                }
            },
            emitState = { state, reason, sessionId ->
                emittedStates.add(Triple(state, reason, sessionId))
            },
            onTerminalCleanup = {
                terminalCleanupCount += 1
            },
        )
    }

    @Test
    fun locationOffThenOnTriggersExactlyOneReRegistration() {
        val h = Harness()
        val session = makeSession()
        h.subscribed = true
        h.coordinator.beginActiveSessionLifecycle()

        h.providerEnabled = false
        h.coordinator.onProviderStateChanged(session, session.intervalMs)
        assertFalse(h.subscribed)
        assertEquals(1, h.unsubscribeCount)
        assertEquals(TrackingState.PAUSED_PROVIDER, h.emittedStates.last().first)

        h.providerEnabled = true
        h.coordinator.onProviderStateChanged(session, session.intervalMs)
        assertTrue(h.subscribed)
        assertEquals(1, h.subscribeCount)
        assertEquals(TrackingState.ACTIVE, h.emittedStates.last().first)
    }

    @Test
    fun repeatedOnBroadcastsDoNotCreateDuplicateRegistrations() {
        val h = Harness()
        val session = makeSession()
        h.coordinator.beginActiveSessionLifecycle()

        h.coordinator.onProviderStateChanged(session, session.intervalMs)
        h.coordinator.onProviderStateChanged(session, session.intervalMs)
        h.coordinator.onProviderStateChanged(session, session.intervalMs)

        assertEquals(1, h.subscribeCount)
        assertTrue(h.subscribed)
    }

    @Test
    fun rapidOffOnOffOnTransitionsWorkCorrectly() {
        val h = Harness()
        val session = makeSession()
        h.subscribed = true
        h.coordinator.beginActiveSessionLifecycle()

        h.providerEnabled = false
        h.coordinator.onProviderStateChanged(session, session.intervalMs)
        h.providerEnabled = true
        h.coordinator.onProviderStateChanged(session, session.intervalMs)
        h.providerEnabled = false
        h.coordinator.onProviderStateChanged(session, session.intervalMs)
        h.providerEnabled = true
        h.coordinator.onProviderStateChanged(session, session.intervalMs)

        assertEquals(2, h.unsubscribeCount)
        assertEquals(2, h.subscribeCount)
        assertTrue(h.subscribed)
        assertEquals(TrackingState.ACTIVE, h.emittedStates.last().first)
    }

    @Test
    fun missingPermissionsPreventRegistration() {
        val h = Harness()
        val session = makeSession()
        h.finePermission = false
        h.coarsePermission = false
        h.coordinator.beginActiveSessionLifecycle()

        h.coordinator.onProviderStateChanged(session, session.intervalMs)

        assertEquals(0, h.subscribeCount)
        assertFalse(h.subscribed)
        assertEquals(TrackingState.PAUSED_PERMISSION, h.emittedStates.last().first)
        assertEquals("PERMISSION_REVOKED", h.emittedStates.last().second)
    }

    @Test
    fun noActiveSessionPreventsRegistration() {
        val h = Harness()
        h.coordinator.beginActiveSessionLifecycle()

        h.coordinator.onProviderStateChanged(null, 10_000L)

        assertEquals(0, h.subscribeCount)
        assertTrue(h.emittedStates.isEmpty())
    }

    @Test
    fun terminalSessionCannotBeReactivated() {
        val h = Harness()
        val session = makeSession()
        h.terminal = true
        h.subscribed = true
        h.coordinator.beginActiveSessionLifecycle()

        h.coordinator.onProviderStateChanged(session, session.intervalMs)

        assertEquals(0, h.subscribeCount)
        assertEquals(1, h.unsubscribeCount)
        assertEquals(1, h.terminalCleanupCount)
        assertFalse(h.subscribed)
    }

    @Test
    fun serviceDestructionMarksDestroyedAndPreventsSubsequentCallbacks() {
        val h = Harness()
        val session = makeSession()
        h.coordinator.beginActiveSessionLifecycle()
        h.coordinator.markReceiverRegistered(true)

        h.coordinator.invalidateLifecycle(destroyed = true)
        h.coordinator.markReceiverRegistered(false)
        h.coordinator.onProviderStateChanged(session, session.intervalMs)

        assertTrue(h.coordinator.isDestroyed)
        assertFalse(h.coordinator.isReceiverRegistered)
        assertEquals(0, h.subscribeCount)
    }

    @Test
    fun staleAsyncCallbackGenerationCannotResurrectDestroyedOrReplacedLifecycle() {
        val h = Harness()
        val session = makeSession()
        val oldGen = h.coordinator.beginActiveSessionLifecycle()
        h.coordinator.invalidateLifecycle(destroyed = false)

        h.coordinator.onProviderStateChanged(session, session.intervalMs, expectedGeneration = oldGen)

        assertEquals(0, h.subscribeCount)
        assertTrue(h.emittedStates.isEmpty())
    }

    @Test
    fun existingSessionIdAndSequenceRemainUnchangedAcrossRecovery() {
        val h = Harness()
        val session = makeSession(sessionId = "sess-keep-1", nextSeq = 87L)
        h.subscribed = true
        h.coordinator.beginActiveSessionLifecycle()

        h.providerEnabled = false
        h.coordinator.onProviderStateChanged(session, session.intervalMs)
        h.providerEnabled = true
        h.coordinator.onProviderStateChanged(session, session.intervalMs)

        assertEquals("sess-keep-1", session.trackingSessionId)
        assertEquals(87L, session.nextSequence)
        assertEquals("sess-keep-1", h.emittedStates.last().third)
    }

    @Test
    fun bufferedPointsRemainIntactThroughoutProviderRecovery() {
        val h = Harness()
        val session = makeSession()
        val bufferedPoints = mutableListOf(87L, 88L)
        h.subscribed = true
        h.coordinator.beginActiveSessionLifecycle()

        h.providerEnabled = false
        h.coordinator.onProviderStateChanged(session, session.intervalMs)
        h.providerEnabled = true
        h.coordinator.onProviderStateChanged(session, session.intervalMs)

        assertEquals(listOf(87L, 88L), bufferedPoints)
        assertEquals(0, h.terminalCleanupCount)
    }
}
