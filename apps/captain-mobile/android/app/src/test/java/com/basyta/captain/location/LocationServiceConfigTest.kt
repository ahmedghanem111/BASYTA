package com.basyta.captain.location

import org.junit.Assert.assertEquals
import org.junit.Test

class LocationServiceConfigTest {
    @Test
    fun constantsMatchApprovedPhase1134Limits() {
        assertEquals(10_000L, BasytaLocationService.MOVING_INTERVAL_MS)
        assertEquals(30_000L, BasytaLocationService.STATIONARY_INTERVAL_MS)
        assertEquals(3_000L, BasytaLocationService.TERMINAL_FLUSH_WINDOW_MS)
        assertEquals(500, LocationBufferDatabase.MAX_BUFFER_POINTS)
        assertEquals(1_800_000L, LocationBufferDatabase.MAX_BUFFERED_AGE_MS)
        assertEquals(50, LocationBufferDatabase.MAX_BATCH_POINTS)
        assertEquals(65_536, LocationBufferDatabase.MAX_BATCH_BYTES)
        assertEquals("BasytaLocationModule", BasytaLocationModule.NAME)
    }
}
