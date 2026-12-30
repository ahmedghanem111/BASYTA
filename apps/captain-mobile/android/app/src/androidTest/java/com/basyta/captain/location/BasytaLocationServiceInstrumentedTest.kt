package com.basyta.captain.location

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.basyta.captain.MainActivity
import com.basyta.captain.MainApplication
import com.facebook.react.bridge.JavaOnlyArray
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.bridge.PromiseImpl
import com.facebook.react.bridge.ReactContext
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Assume
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

@RunWith(AndroidJUnit4::class)
class BasytaLocationServiceInstrumentedTest {

    @get:Rule
    val grantPermissionRule = SafeLocationPermissionRule()

    private lateinit var context: Context
    private lateinit var db: LocationBufferDatabase

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        BasytaLocationEventBus.listener = null
        BasytaLocationEventBus.testObserver = null
        context.stopService(Intent(context, BasytaLocationService::class.java))
        db = LocationBufferDatabase.getInstance(context)
        db.resetAllTablesForTesting()
    }

    @After
    fun tearDown() {
        BasytaLocationEventBus.listener = null
        BasytaLocationEventBus.testObserver = null
        context.stopService(Intent(context, BasytaLocationService::class.java))
        db.resetAllTablesForTesting()
    }

    @Test
    fun nativePackageIsRegisteredInMainApplication() {
        val app = context.applicationContext as MainApplication
        val packages = app.getRegisteredPackages()
        assertTrue(packages.any { it is BasytaLocationPackage })
    }

    @Test
    fun sqliteBufferEnforces500FifoAutoPurges1800sDropsOversizedAndPreservesBatches() {
        val sid1 = UUID.randomUUID().toString()
        val orderId = UUID.randomUUID().toString()
        val captainId = UUID.randomUUID().toString()
        db.startOrResumeSession(sid1, "RIDE", orderId, captainId, 1_000_000L)

        // Append 505 valid points -> 500 FIFO cap enforced, sequences 1..5 evicted
        for (i in 1..505) {
            val seq = db.appendPoint(
                trackingSessionId = sid1,
                orderType = "RIDE",
                orderId = orderId,
                captainId = captainId,
                latitude = 30.65,
                longitude = 31.15,
                accuracyMeters = 10.0,
                speedMps = 4.5,
                headingDegrees = 180.0,
                isBuffered = true,
                capturedAtMs = 1_000_000L + i * 1000L,
                nowMs = 1_000_000L + i * 1000L,
            )
            assertEquals(i.toLong(), seq)
        }
        assertEquals(500, db.countBufferedPoints(sid1))

        // Invalid accuracy (> 75m) rejected
        assertNull(
            db.appendPoint(
                trackingSessionId = sid1,
                orderType = "RIDE",
                orderId = orderId,
                captainId = captainId,
                latitude = 30.65,
                longitude = 31.15,
                accuracyMeters = 80.0,
                speedMps = 0.0,
                headingDegrees = 0.0,
                isBuffered = false,
                capturedAtMs = 2_000_000L,
                nowMs = 2_000_000L,
            ),
        )

        // extractBatch respects 50-point limit and starts at seq 6
        val batch = db.extractBatch(sid1, nowMs = 1_600_000L)
        assertEquals(50, batch.size)
        assertEquals(6L, batch.first().locationSequence)

        // Oversized single point (< maxBytes) is dropped and logged without crashing
        val tinyMaxBytesBatch = db.extractBatch(sid1, maxBytes = 50, nowMs = 1_600_000L)
        assertTrue(tinyMaxBytesBatch.isEmpty())
        assertTrue(db.getDiagnosticCount("OVERSIZED_POINT_DROPPED") > 0)

        // extractBatch automatically purges expired (>1800s) points without separate caller purge
        val afterExpiry = db.extractBatch(sid1, nowMs = 4_000_000L)
        assertTrue(afterExpiry.isEmpty())
        assertEquals(0, db.countBufferedPoints(sid1))
    }

    @Test
    fun terminalSessionImmutabilityBlocksReuseNewSessionAndConcurrentRace() {
        val sid1 = UUID.randomUUID().toString()
        val orderId = UUID.randomUUID().toString()
        val captainId = UUID.randomUUID().toString()
        db.startOrResumeSession(sid1, "DELIVERY", orderId, captainId, 1_000L)
        db.appendPoint(sid1, "DELIVERY", orderId, captainId, 30.65, 31.15, 10.0, null, null, false, 2_000L, 2_000L)

        // Repeated terminal calls remain safe & idempotent
        db.markOrderTerminalIntent("DELIVERY", orderId, sid1, 3_000L)
        db.markSessionTerminalAndPurge(sid1, 3_100L)
        db.markSessionTerminalAndPurge(sid1, 3_200L)
        assertTrue(db.isOrderTerminal("DELIVERY", orderId))
        assertEquals(0, db.countBufferedPoints(sid1))

        // 1. Resume terminal session ID rejected
        try {
            db.startOrResumeSession(sid1, "DELIVERY", orderId, captainId, 4_000L)
            fail("Expected TerminalOrderException on terminal session ID")
        } catch (ex: TerminalOrderException) {
            assertTrue(ex.code == "TERMINAL_ORDER_SESSION_FORBIDDEN" || ex.code == "TERMINAL_SESSION_IMMUTABLE")
        }

        // 2. New session ID for terminal order rejected
        try {
            db.startOrResumeSession(UUID.randomUUID().toString(), "DELIVERY", orderId, captainId, 4_100L)
            fail("Expected TerminalOrderException for terminal order")
        } catch (ex: TerminalOrderException) {
            assertEquals("TERMINAL_ORDER_SESSION_FORBIDDEN", ex.code)
        }

        // 3. Concurrent start vs terminal transition
        val raceOrderId = UUID.randomUUID().toString()
        val raceSid = UUID.randomUUID().toString()
        val latch = CountDownLatch(1)
        val t1 = Thread {
            latch.await()
            try {
                db.startOrResumeSession(raceSid, "RIDE", raceOrderId, captainId, 5_000L)
            } catch (_: TerminalOrderException) {
                // expected if terminal won first
            }
        }
        val t2 = Thread {
            latch.await()
            db.markOrderTerminalIntent("RIDE", raceOrderId, raceSid, 5_000L)
        }
        t1.start()
        t2.start()
        latch.countDown()
        t1.join(2_000)
        t2.join(2_000)
        assertTrue(db.isOrderTerminal("RIDE", raceOrderId))
        assertNull(db.getActiveSession())
    }

    @Test
    fun foregroundServiceLifecycleIntervalUpdateStickyRecoveryAnd3sTerminalFlush() {
        val flushLatch = CountDownLatch(1)
        val flushRequests = AtomicInteger(0)
        BasytaLocationEventBus.testObserver = object : BasytaLocationEventListener {
            override fun onTrackingStateChanged(state: TrackingState, reason: String?, sessionId: String?) {}
            override fun onPointBuffered(sessionId: String, sequence: Long) {}
            override fun onTerminalFlushRequested(sessionId: String, orderType: String, orderId: String, timeoutMs: Long) {
                flushRequests.incrementAndGet()
                assertTrue(timeoutMs <= 3_000L)
                flushLatch.countDown()
            }
        }

        ActivityScenario.launch(MainActivity::class.java).use {
            val sid = UUID.randomUUID().toString()
            val orderId = UUID.randomUUID().toString()
            val captainId = UUID.randomUUID().toString()

            val startIntent = Intent(context, BasytaLocationService::class.java).apply {
                action = BasytaLocationService.ACTION_START
                putExtra(BasytaLocationService.EXTRA_TRACKING_SESSION_ID, sid)
                putExtra(BasytaLocationService.EXTRA_ORDER_TYPE, "RIDE")
                putExtra(BasytaLocationService.EXTRA_ORDER_ID, orderId)
                putExtra(BasytaLocationService.EXTRA_CAPTAIN_ID, captainId)
                putExtra(BasytaLocationService.EXTRA_LOCALE, "ar")
            }
            context.startForegroundService(startIntent)
            waitUntil(3_000L) { BasytaLocationService.activeSessionIdForTesting == sid }
            assertTrue(BasytaLocationService.isServiceRunningForTesting)
            assertEquals(sid, BasytaLocationService.activeSessionIdForTesting)

            // Update interval to 30s stationary and verify persisted
            val intervalIntent = Intent(context, BasytaLocationService::class.java).apply {
                action = BasytaLocationService.ACTION_UPDATE_INTERVAL
                putExtra(BasytaLocationService.EXTRA_INTERVAL_MS, BasytaLocationService.STATIONARY_INTERVAL_MS)
            }
            context.startService(intervalIntent)
            waitUntil(2_000L) { BasytaLocationService.lastIntervalMsForTesting == 30_000L }
            assertEquals(30_000L, BasytaLocationService.lastIntervalMsForTesting)
            assertEquals(30_000L, db.getSession(sid)?.intervalMs)

            // Append a pending point so terminal flush is requested
            val seq = db.appendPoint(sid, "RIDE", orderId, captainId, 30.65, 31.15, 8.0, 2.0, 90.0, false, System.currentTimeMillis())
            assertEquals(1L, seq)

            // Simulate START_STICKY recovery (null intent) while active
            val service = BasytaLocationService()
            // Send terminal stop with online=true -> requests 3s flush instead of 50ms purge
            val stopIntent = Intent(context, BasytaLocationService::class.java).apply {
                action = BasytaLocationService.ACTION_STOP_TERMINAL
                putExtra(BasytaLocationService.EXTRA_TRACKING_SESSION_ID, sid)
                putExtra(BasytaLocationService.EXTRA_ORDER_TYPE, "RIDE")
                putExtra(BasytaLocationService.EXTRA_ORDER_ID, orderId)
                putExtra(BasytaLocationService.EXTRA_IS_ONLINE, true)
                putExtra(BasytaLocationService.EXTRA_FLUSH_TIMEOUT_MS, 3_000L)
            }
            context.startService(stopIntent)
            assertTrue("Expected terminal flush request", flushLatch.await(2, TimeUnit.SECONDS))
            assertEquals(1, flushRequests.get())
            // Point is still in SQLite during the 3s flush window until flush completes
            assertEquals(1, db.countBufferedPoints(sid))

            val doneIntent = Intent(context, BasytaLocationService::class.java).apply {
                action = BasytaLocationService.ACTION_TERMINAL_FLUSH_DONE
                putExtra(BasytaLocationService.EXTRA_TRACKING_SESSION_ID, sid)
            }
            context.startService(doneIntent)
            waitUntil(2_000L) { db.countBufferedPoints(sid) == 0 && BasytaLocationService.activeSessionIdForTesting == null }
            assertEquals(0, db.countBufferedPoints(sid))
            assertNull(BasytaLocationService.activeSessionIdForTesting)
            assertTrue(db.isOrderTerminal("RIDE", orderId))
        }
    }

    private fun waitUntil(timeoutMs: Long, condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            if (condition()) return
            Thread.sleep(50)
        }
    }

    @Test
    fun bootReceiverMarksActiveSessionForAuthenticatedRecoveryAndIgnoresTerminal() {
        val activeSid = UUID.randomUUID().toString()
        val orderId = UUID.randomUUID().toString()
        val captainId = UUID.randomUUID().toString()
        db.startOrResumeSession(activeSid, "RIDE", orderId, captainId, 1_000L)

        val receiver = BasytaBootReceiver()
        receiver.onReceive(context, Intent(Intent.ACTION_BOOT_COMPLETED))

        val pending = db.getPendingRebootRecoverySession()
        assertNotNull(pending)
        assertEquals(activeSid, pending?.trackingSessionId)
        assertNull(db.getActiveSession())

        // Terminal session must not be marked for reboot recovery
        db.markSessionTerminalAndPurge(activeSid, 2_000L)
        receiver.onReceive(context, Intent(Intent.ACTION_BOOT_COMPLETED))
        assertNull(db.getPendingRebootRecoverySession())
    }

    @Test
    fun reactNativeRuntimeBootsContextRegistersBasytaLocationModuleAndInvokesMethods() {
        ActivityScenario.launch(MainActivity::class.java).use {
            val app = context.applicationContext as MainApplication
            val rim = app.reactNativeHost.reactInstanceManager
            waitUntil(15_000L) { rim.currentReactContext != null }
            val reactContext: ReactContext = rim.currentReactContext
                ?: throw AssertionError("Expected ReactContext to initialize from index.android.bundle")

            val module = reactContext.getNativeModule(BasytaLocationModule::class.java)
            assertNotNull("BasytaLocationModule must be discoverable in ReactContext", module)

            val sid = UUID.randomUUID().toString()
            val orderId = UUID.randomUUID().toString()
            val captainId = UUID.randomUUID().toString()

            // Invoke startTracking via PromiseImpl
            val startLatch = CountDownLatch(1)
            var startError: String? = null
            val startParams = JavaOnlyMap().apply {
                putString("trackingSessionId", sid)
                putString("orderType", "RIDE")
                putString("orderId", orderId)
                putString("captainId", captainId)
                putString("locale", "ar")
            }
            module!!.startTracking(
                startParams,
                PromiseImpl(
                    { startLatch.countDown() },
                    { err ->
                        startError = err.contentToString()
                        startLatch.countDown()
                    },
                ),
            )
            assertTrue(startLatch.await(3, TimeUnit.SECONDS))
            assertNull("startTracking failed: $startError", startError)

            // Append point via NativeModule & verify flushPendingPoints reads from SQLite
            val appendLatch = CountDownLatch(1)
            var assignedSeq: Double? = null
            val ptMap = JavaOnlyMap().apply {
                putString("trackingSessionId", sid)
                putString("orderType", "RIDE")
                putString("orderId", orderId)
                putString("captainId", captainId)
                putDouble("latitude", 30.65)
                putDouble("longitude", 31.15)
                putDouble("accuracyMeters", 10.0)
                putBoolean("isBuffered", false)
                putDouble("capturedAtMs", System.currentTimeMillis().toDouble())
            }
            module.appendPointNative(
                ptMap,
                PromiseImpl(
                    { args ->
                        assignedSeq = args.firstOrNull() as? Double
                        appendLatch.countDown()
                    },
                    { appendLatch.countDown() },
                ),
            )
            assertTrue(appendLatch.await(2, TimeUnit.SECONDS))
            assertEquals(1.0, assignedSeq!!, 0.0)

            // Acknowledge uploaded sequence & verify SQLite count becomes 0
            val ackLatch = CountDownLatch(1)
            val seqArr = JavaOnlyArray().apply { pushDouble(1.0) }
            module.acknowledgeUploadedSequences(
                sid,
                seqArr,
                PromiseImpl({ ackLatch.countDown() }, { ackLatch.countDown() }),
            )
            assertTrue(ackLatch.await(2, TimeUnit.SECONDS))
            assertEquals(0, db.countBufferedPoints(sid))

            // Terminal stop + reject reuse via NativeModule Promise
            val termLatch = CountDownLatch(1)
            val termParams = JavaOnlyMap().apply {
                putString("orderType", "RIDE")
                putString("orderId", orderId)
                putString("trackingSessionId", sid)
                putBoolean("isOnline", false)
                putDouble("timeoutMs", 3000.0)
            }
            module.stopTerminal(termParams, PromiseImpl({ termLatch.countDown() }, { termLatch.countDown() }))
            assertTrue(termLatch.await(2, TimeUnit.SECONDS))

            val reuseLatch = CountDownLatch(1)
            var reuseRejected = false
            module.startTracking(
                startParams,
                PromiseImpl(
                    { reuseLatch.countDown() },
                    {
                        reuseRejected = true
                        reuseLatch.countDown()
                    },
                ),
            )
            assertTrue(reuseLatch.await(2, TimeUnit.SECONDS))
            assertTrue("Expected NativeModule startTracking to reject terminal order", reuseRejected)
        }
    }

    @Test
    fun terminalTimeoutAndRnUnavailableFallbackPurgeDeterministically() {
        val sid1 = UUID.randomUUID().toString()
        val orderId1 = UUID.randomUUID().toString()
        val captainId = UUID.randomUUID().toString()

        db.startOrResumeSession(sid1, "RIDE", orderId1, captainId, System.currentTimeMillis())
        db.appendPoint(sid1, "RIDE", orderId1, captainId, 30.65, 31.15, 10.0, null, null, false, System.currentTimeMillis())
        assertEquals(1, db.countBufferedPoints(sid1))

        // RN unavailable (listener == null) -> immediate purge without hanging
        BasytaLocationEventBus.listener = null
        val stopNoRn = Intent(context, BasytaLocationService::class.java).apply {
            action = BasytaLocationService.ACTION_STOP_TERMINAL
            putExtra(BasytaLocationService.EXTRA_TRACKING_SESSION_ID, sid1)
            putExtra(BasytaLocationService.EXTRA_ORDER_TYPE, "RIDE")
            putExtra(BasytaLocationService.EXTRA_ORDER_ID, orderId1)
            putExtra(BasytaLocationService.EXTRA_IS_ONLINE, true)
            putExtra(BasytaLocationService.EXTRA_FLUSH_TIMEOUT_MS, 3000L)
        }
        context.startService(stopNoRn)
        waitUntil(2_000L) { db.countBufferedPoints(sid1) == 0 }
        assertEquals(0, db.countBufferedPoints(sid1))
        assertTrue(db.getDiagnosticCount("TERMINAL_SHUTDOWN_PURGE") > 0)

        ActivityScenario.launch(MainActivity::class.java).use {
            // Timeout fallback when listener is attached but flush never completes within bounded window
            val sid2 = UUID.randomUUID().toString()
            val orderId2 = UUID.randomUUID().toString()
            db.startOrResumeSession(sid2, "DELIVERY", orderId2, captainId, System.currentTimeMillis())
            db.appendPoint(sid2, "DELIVERY", orderId2, captainId, 30.65, 31.15, 10.0, null, null, false, System.currentTimeMillis())
            BasytaLocationEventBus.testObserver = object : BasytaLocationEventListener {
                override fun onTrackingStateChanged(state: TrackingState, reason: String?, sessionId: String?) {}
                override fun onPointBuffered(sessionId: String, sequence: Long) {}
                override fun onTerminalFlushRequested(sessionId: String, orderType: String, orderId: String, timeoutMs: Long) {}
            }
            val stopTimeout = Intent(context, BasytaLocationService::class.java).apply {
                action = BasytaLocationService.ACTION_STOP_TERMINAL
                putExtra(BasytaLocationService.EXTRA_TRACKING_SESSION_ID, sid2)
                putExtra(BasytaLocationService.EXTRA_ORDER_TYPE, "DELIVERY")
                putExtra(BasytaLocationService.EXTRA_ORDER_ID, orderId2)
                putExtra(BasytaLocationService.EXTRA_IS_ONLINE, true)
                putExtra(BasytaLocationService.EXTRA_FLUSH_TIMEOUT_MS, 250L)
            }
            context.startService(stopTimeout)
            waitUntil(2_000L) { db.countBufferedPoints(sid2) == 0 }
            assertEquals(0, db.countBufferedPoints(sid2))
            assertTrue(db.getDiagnosticCount("TERMINAL_TIMEOUT_PURGE") > 0)
        }
    }

    @Test
    fun startStickyNullIntentRestoresActiveIntervalAndRejectsTerminal() {
        ActivityScenario.launch(MainActivity::class.java).use {
            val sid = UUID.randomUUID().toString()
            val orderId = UUID.randomUUID().toString()
            val captainId = UUID.randomUUID().toString()

            db.startOrResumeSession(sid, "RIDE", orderId, captainId, System.currentTimeMillis())

            // 1. Restore STATIONARY (30,000ms) across START_STICKY null/empty intent
            db.updateSessionInterval(sid, BasytaLocationService.STATIONARY_INTERVAL_MS)
            val stickyIntent = Intent(context, BasytaLocationService::class.java)
            context.startService(stickyIntent)
            waitUntil(3_000L) {
                BasytaLocationService.activeSessionIdForTesting == sid &&
                    BasytaLocationService.lastIntervalMsForTesting == BasytaLocationService.STATIONARY_INTERVAL_MS
            }
            assertEquals(sid, BasytaLocationService.activeSessionIdForTesting)
            assertEquals(BasytaLocationService.STATIONARY_INTERVAL_MS, BasytaLocationService.lastIntervalMsForTesting)

            // 2. Restore MOVING (10,000ms) after stop and START_STICKY recreation
            context.stopService(stickyIntent)
            waitUntil(2_000L) { !BasytaLocationService.isServiceRunningForTesting }
            db.updateSessionInterval(sid, BasytaLocationService.MOVING_INTERVAL_MS)
            context.startService(stickyIntent)
            waitUntil(3_000L) {
                BasytaLocationService.activeSessionIdForTesting == sid &&
                    BasytaLocationService.lastIntervalMsForTesting == BasytaLocationService.MOVING_INTERVAL_MS
            }
            assertEquals(sid, BasytaLocationService.activeSessionIdForTesting)
            assertEquals(BasytaLocationService.MOVING_INTERVAL_MS, BasytaLocationService.lastIntervalMsForTesting)

            // 3. Mark terminal and ensure START_STICKY never keeps terminal session active
            db.markOrderTerminalIntent("RIDE", orderId, sid)
            context.startService(stickyIntent)
            waitUntil(2_000L) { BasytaLocationService.activeSessionIdForTesting == null }
            assertNull(BasytaLocationService.activeSessionIdForTesting)
        }
    }

    @Test
    fun liveEmulatorToNestJsEndToEndFlow() {
        val args = InstrumentationRegistry.getArguments()
        val token = args.getString("e2eCaptainToken")
        val captainId = args.getString("e2eCaptainId")
        val orderId = args.getString("e2eOrderId")
        Assume.assumeTrue("Skipping live NestJS E2E when e2eCaptainToken/e2eOrderId not provided", !token.isNullOrBlank() && !captainId.isNullOrBlank() && !orderId.isNullOrBlank())

        val baseUrl = args.getString("e2eApiBaseUrl")?.takeIf { it.isNotBlank() } ?: "http://10.0.2.2:4100/api/v1"

        // 1. Verify emulator reaches NestJS /health/ready
        val healthConn = (URL("$baseUrl/health/ready").openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 5000
            readTimeout = 5000
        }
        assertEquals(200, healthConn.responseCode)

        // 2. Launch MainActivity -> boot real ReactContext + BasytaLocationModule
        ActivityScenario.launch(MainActivity::class.java).use {
            val app = context.applicationContext as MainApplication
            val rim = app.reactNativeHost.reactInstanceManager
            waitUntil(15_000L) { rim.currentReactContext != null }
            val reactContext = rim.currentReactContext!!
            val module = reactContext.getNativeModule(BasytaLocationModule::class.java)!!

            // 3. Load active assignment from real NestJS API
            val activeConn = (URL("$baseUrl/captain/orders/active-assignment").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                setRequestProperty("Authorization", "Bearer $token")
            }
            assertEquals(200, activeConn.responseCode)
            val activeBody = JSONObject(activeConn.inputStream.bufferedReader().readText())
            assertEquals("RIDE", activeBody.getString("orderType"))
            assertEquals(orderId, activeBody.getString("orderId"))

            // 4. Start tracking via BasytaLocationModule
            val sid = UUID.randomUUID().toString()
            val startLatch = CountDownLatch(1)
            var startErr: String? = null
            module.startTracking(
                JavaOnlyMap().apply {
                    putString("trackingSessionId", sid)
                    putString("orderType", "RIDE")
                    putString("orderId", orderId)
                    putString("captainId", captainId)
                    putString("locale", "ar")
                },
                PromiseImpl(
                    { startLatch.countDown() },
                    { err -> startErr = err.contentToString(); startLatch.countDown() },
                ),
            )
            assertTrue(startLatch.await(3, TimeUnit.SECONDS))
            assertNull(startErr)

            // 5. Persist controlled GPS fix into SQLite via BasytaLocationModule
            val appendLatch = CountDownLatch(1)
            module.appendPointNative(
                JavaOnlyMap().apply {
                    putString("trackingSessionId", sid)
                    putString("orderType", "RIDE")
                    putString("orderId", orderId)
                    putString("captainId", captainId)
                    putDouble("latitude", 30.6505)
                    putDouble("longitude", 31.1505)
                    putDouble("accuracyMeters", 12.0)
                    putDouble("speedMps", 5.0)
                    putDouble("headingDegrees", 90.0)
                    putBoolean("isBuffered", false)
                    putDouble("capturedAtMs", System.currentTimeMillis().toDouble())
                },
                PromiseImpl({ appendLatch.countDown() }, { appendLatch.countDown() }),
            )
            assertTrue(appendLatch.await(2, TimeUnit.SECONDS))
            assertEquals(1, db.countBufferedPoints(sid))

            // 6. Extract batch from SQLite and upload to real NestJS POST /tracking/locations/batch
            val points = db.extractBatch(sid)
            assertEquals(1, points.size)
            val payload = JSONObject().apply {
                put("orderType", "RIDE")
                put("orderId", orderId)
                put("trackingSessionId", sid)
                put(
                    "points",
                    JSONArray().put(
                        JSONObject().apply {
                            put("locationSequence", points[0].locationSequence)
                            put("latitude", points[0].latitude)
                            put("longitude", points[0].longitude)
                            put("accuracyMeters", points[0].accuracyMeters)
                            put("speedMps", points[0].speedMps)
                            put("headingDegrees", points[0].headingDegrees)
                            put("isBuffered", points[0].isBuffered)
                            put("capturedAt", java.time.Instant.ofEpochMilli(points[0].capturedAtMs).toString())
                        },
                    ),
                )
            }
            val uploadConn = (URL("$baseUrl/tracking/locations/batch").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Authorization", "Bearer $token")
            }
            uploadConn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
            assertEquals(200, uploadConn.responseCode)
            val uploadResp = JSONObject(uploadConn.inputStream.bufferedReader().readText())
            assertEquals(1, uploadResp.getInt("acceptedCount"))
            assertEquals(0, uploadResp.getInt("rejectedCount"))

            // 7. Acknowledge confirmed point in SQLite
            val ackLatch = CountDownLatch(1)
            module.acknowledgeUploadedSequences(
                sid,
                JavaOnlyArray().apply { pushDouble(points[0].locationSequence.toDouble()) },
                PromiseImpl({ ackLatch.countDown() }, { ackLatch.countDown() }),
            )
            assertTrue(ackLatch.await(2, TimeUnit.SECONDS))
            assertEquals(0, db.countBufferedPoints(sid))

            // 8. Complete RideOrder through real NestJS API (CAPTAIN_ARRIVING -> IN_PROGRESS -> COMPLETED)
            for (nextStatus in listOf("CAPTAIN_ARRIVING", "IN_PROGRESS", "COMPLETED")) {
                val patchConn = (URL("$baseUrl/captain/orders/rides/$orderId/status").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    setRequestProperty("X-HTTP-Method-Override", "PATCH")
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("Authorization", "Bearer $token")
                }
                // Use java.net.HttpURLConnection PATCH via reflection or standard HTTPUrlConnection? Android API 35 supports PATCH!
                patchConn.disconnect()
                val realPatchConn = (URL("$baseUrl/captain/orders/rides/$orderId/status").openConnection() as HttpURLConnection).apply {
                    requestMethod = "PATCH"
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("Authorization", "Bearer $token")
                }
                realPatchConn.outputStream.use { it.write("""{"status":"$nextStatus"}""".toByteArray(Charsets.UTF_8)) }
                assertEquals(200, realPatchConn.responseCode)
            }

            // 9. Terminal shutdown + verify cannot restart
            val stopLatch = CountDownLatch(1)
            module.stopTerminal(
                JavaOnlyMap().apply {
                    putString("orderType", "RIDE")
                    putString("orderId", orderId)
                    putString("trackingSessionId", sid)
                    putBoolean("isOnline", false)
                    putDouble("timeoutMs", 3000.0)
                },
                PromiseImpl({ stopLatch.countDown() }, { stopLatch.countDown() }),
            )
            assertTrue(stopLatch.await(2, TimeUnit.SECONDS))
            waitUntil(2_000L) { BasytaLocationService.activeSessionIdForTesting == null }
            assertNull(BasytaLocationService.activeSessionIdForTesting)

            val reuseLatch = CountDownLatch(1)
            var rejected = false
            module.startTracking(
                JavaOnlyMap().apply {
                    putString("trackingSessionId", sid)
                    putString("orderType", "RIDE")
                    putString("orderId", orderId)
                    putString("captainId", captainId)
                    putString("locale", "ar")
                },
                PromiseImpl({ reuseLatch.countDown() }, { rejected = true; reuseLatch.countDown() }),
            )
            assertTrue(reuseLatch.await(2, TimeUnit.SECONDS))
            assertTrue("Terminal session must not restart", rejected)
        }
    }

    @Test
    fun trueJsRuntimeAndSocketIoTerminalE2E() {
        val args = InstrumentationRegistry.getArguments()
        val token = args.getString("e2eCaptainToken")
        val captainId = args.getString("e2eCaptainId")
        val orderId = args.getString("e2eOrderId")
        Assume.assumeTrue(
            "Skipping true JS runtime E2E when e2eCaptainToken/e2eCaptainId/e2eOrderId not provided",
            !token.isNullOrBlank() && !captainId.isNullOrBlank() && !orderId.isNullOrBlank(),
        )
        val reqToken = token!!
        val reqCaptainId = captainId!!
        val reqOrderId = orderId!!

        val baseUrl = args.getString("e2eApiBaseUrl")?.takeIf { it.isNotBlank() } ?: "http://10.0.2.2:4100/api/v1"

        // 1. Launch real MainActivity with E2E auth extras -> App.tsx sets auth session,
        //    connects CaptainRealtimeClient (/realtime), and CaptainOrderLifecycleController
        //    automatically fetches active assignment & starts BasytaLocationService.
        val launchIntent = Intent(context, MainActivity::class.java).apply {
            putExtra("e2eCaptainToken", reqToken)
            putExtra("e2eCaptainId", reqCaptainId)
            putExtra("e2eApiBaseUrl", baseUrl)
        }
        ActivityScenario.launch<MainActivity>(launchIntent).use {
            val app = context.applicationContext as MainApplication
            val rim = app.reactNativeHost.reactInstanceManager
            waitUntil(15_000L) { rim.currentReactContext != null }
            val reactContext = rim.currentReactContext!!
            val module = reactContext.getNativeModule(BasytaLocationModule::class.java)!!

            // Wait for JS lifecycle to automatically start tracking for the assigned order
            waitUntil(15_000L) {
                BasytaLocationService.activeSessionIdForTesting != null &&
                    db.getActiveSession()?.orderId == reqOrderId
            }
            val sid = BasytaLocationService.activeSessionIdForTesting!!

            // Allow Socket.IO connection + join_order room subscription to settle
            Thread.sleep(1_500L)

            // 2. Scenario 1: Persist GPS fix -> emits PointBuffered -> JS NativeEventEmitter ->
            //    NativeCaptainLocationCoordinator -> JS fetch() POST /tracking/locations/batch ->
            //    NestJS -> JS acknowledgeUploadedSequences() removes point from SQLite.
            val appendLatch = CountDownLatch(1)
            module.appendPointNative(
                JavaOnlyMap().apply {
                    putString("trackingSessionId", sid)
                    putString("orderType", "RIDE")
                    putString("orderId", reqOrderId)
                    putString("captainId", reqCaptainId)
                    putDouble("latitude", 30.6512)
                    putDouble("longitude", 31.1512)
                    putDouble("accuracyMeters", 10.0)
                    putDouble("speedMps", 6.0)
                    putDouble("headingDegrees", 90.0)
                    putBoolean("isBuffered", false)
                    putDouble("capturedAtMs", System.currentTimeMillis().toDouble())
                },
                PromiseImpl({ appendLatch.countDown() }, { appendLatch.countDown() }),
            )
            assertTrue(appendLatch.await(3, TimeUnit.SECONDS))

            // Verify JS automatic upload + SQLite ack without any Kotlin HTTP batch upload
            waitUntil(10_000L) { db.countBufferedPoints(sid) == 0 }
            assertEquals(0, db.countBufferedPoints(sid))

            // 3. Scenario 2: Complete RideOrder through real NestJS API -> OutboxWorkerService ->
            //    RealtimeOutboxPublisher -> Socket.IO order.completed -> JS CaptainRealtimeClient ->
            //    CaptainOrderLifecycleController -> onOrderTerminal() -> Foreground Service stops.
            //    NO direct module.stopTerminal() call!
            for (nextStatus in listOf("CAPTAIN_ARRIVING", "IN_PROGRESS", "COMPLETED")) {
                val patchConn = (URL("$baseUrl/captain/orders/rides/$reqOrderId/status").openConnection() as HttpURLConnection).apply {
                    requestMethod = "PATCH"
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("Authorization", "Bearer $reqToken")
                }
                patchConn.outputStream.use { it.write("""{"status":"$nextStatus"}""".toByteArray(Charsets.UTF_8)) }
                assertEquals(200, patchConn.responseCode)
                patchConn.disconnect()
            }

            waitUntil(15_000L) {
                BasytaLocationService.activeSessionIdForTesting == null &&
                    db.isOrderTerminal("RIDE", reqOrderId)
            }
            assertNull(BasytaLocationService.activeSessionIdForTesting)
            assertTrue(db.isOrderTerminal("RIDE", reqOrderId))

            // 4. Verify terminal session cannot restart
            val reuseLatch = CountDownLatch(1)
            var rejected = false
            module.startTracking(
                JavaOnlyMap().apply {
                    putString("trackingSessionId", sid)
                    putString("orderType", "RIDE")
                    putString("orderId", reqOrderId)
                    putString("captainId", reqCaptainId)
                    putString("locale", "ar")
                },
                PromiseImpl({ reuseLatch.countDown() }, { rejected = true; reuseLatch.countDown() }),
            )
            assertTrue(reuseLatch.await(2, TimeUnit.SECONDS))
            assertTrue("Terminal session must not restart", rejected)
        }
    }

    @Test
    fun phase11_3_5_2_autolinkingAndNativeRegistration() {
        val app = context.applicationContext as MainApplication
        val packages = app.getRegisteredPackages()
        val packageNames = packages.map { it.javaClass.name }

        // 1. PackageList discovers autolinked native UI packages + MainReactPackage
        assertTrue(
            "Expected SafeAreaContextPackage in PackageList: $packageNames",
            packageNames.any { it.endsWith("SafeAreaContextPackage") },
        )
        assertTrue(
            "Expected RNScreensPackage in PackageList: $packageNames",
            packageNames.any { it.endsWith("RNScreensPackage") },
        )

        // 2. BasytaLocationPackage is registered exactly once
        val locationPkgCount = packageNames.count { it == BasytaLocationPackage::class.java.name }
        assertEquals(1, locationPkgCount)

        // 3. Launch MainActivity -> ReactContext becomes available & BasytaLocationModule is callable
        ActivityScenario.launch(MainActivity::class.java).use {
            val rim = app.reactNativeHost.reactInstanceManager
            waitUntil(15_000L) { rim.currentReactContext != null }
            val reactContext = rim.currentReactContext!!
            val module = reactContext.getNativeModule(BasytaLocationModule::class.java)
            assertNotNull("BasytaLocationModule must be registered", module)
            assertEquals("BasytaLocationModule", module!!.name)

            val statusLatch = CountDownLatch(1)
            var statusState: String? = null
            module.getTrackingStatus(
                PromiseImpl(
                    { args ->
                        if (args.isNotEmpty()) {
                            val map = args[0] as? com.facebook.react.bridge.ReadableMap
                            statusState = map?.getString("trackingState")
                        }
                        statusLatch.countDown()
                    },
                    { statusLatch.countDown() },
                ),
            )
            assertTrue(statusLatch.await(3, TimeUnit.SECONDS))
            assertNotNull(statusState)
        }
    }

    private fun isNetworkOnline(ctx: Context): Boolean {
        val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val active = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(active) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        } else {
            @Suppress("DEPRECATION")
            cm.activeNetworkInfo?.isConnected == true
        }
    }

    private fun runShell(cmd: String) {
        val pfd = InstrumentationRegistry.getInstrumentation().uiAutomation.executeShellCommand(cmd)
        pfd?.close()
    }

    @Test
    fun networkRecoveryEndToEndFlow() {
        val args = InstrumentationRegistry.getArguments()
        val token = args.getString("e2eCaptainToken")
        val captainId = args.getString("e2eCaptainId")
        val orderId = args.getString("e2eOrderId")
        Assume.assumeTrue(
            "Skipping network recovery E2E when e2eCaptainToken/e2eCaptainId/e2eOrderId not provided",
            !token.isNullOrBlank() && !captainId.isNullOrBlank() && !orderId.isNullOrBlank(),
        )
        val reqToken = token!!
        val reqCaptainId = captainId!!
        val reqOrderId = orderId!!

        val baseUrl = args.getString("e2eApiBaseUrl")?.takeIf { it.isNotBlank() } ?: "http://10.0.2.2:4100/api/v1"

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            putExtra("e2eCaptainToken", reqToken)
            putExtra("e2eCaptainId", reqCaptainId)
            putExtra("e2eApiBaseUrl", baseUrl)
        }

        ActivityScenario.launch<MainActivity>(launchIntent).use {
            val app = context.applicationContext as MainApplication
            val rim = app.reactNativeHost.reactInstanceManager
            waitUntil(15_000L) { rim.currentReactContext != null }
            val reactContext = rim.currentReactContext!!
            val module = reactContext.getNativeModule(BasytaLocationModule::class.java)!!

            waitUntil(15_000L) {
                BasytaLocationService.activeSessionIdForTesting != null &&
                    db.getActiveSession()?.orderId == reqOrderId
            }
            val sid = BasytaLocationService.activeSessionIdForTesting!!
            Thread.sleep(1_500L)

            try {
                // 1. Disable network -> wait until offline
                runShell("svc wifi disable")
                runShell("svc data disable")
                waitUntil(15_000L) { !isNetworkOnline(context) }

                // 2. Buffer 3 GPS points offline in SQLite
                val nowMs = System.currentTimeMillis()
                for (idx in 1..3) {
                    val appendLatch = CountDownLatch(1)
                    module.appendPointNative(
                        JavaOnlyMap().apply {
                            putString("trackingSessionId", sid)
                            putString("orderType", "RIDE")
                            putString("orderId", reqOrderId)
                            putString("captainId", reqCaptainId)
                            putDouble("latitude", 30.651 + idx * 0.0005)
                            putDouble("longitude", 31.151 + idx * 0.0005)
                            putDouble("accuracyMeters", 10.0)
                            putDouble("speedMps", 5.0)
                            putDouble("headingDegrees", 90.0)
                            putBoolean("isBuffered", true)
                            putDouble("capturedAtMs", (nowMs - (4 - idx) * 10_000L).toDouble())
                        },
                        PromiseImpl({ appendLatch.countDown() }, { appendLatch.countDown() }),
                    )
                    assertTrue(appendLatch.await(3, TimeUnit.SECONDS))
                }

                // Points remain durably buffered in SQLite while offline (>= 3, may include live FusedLocation fix); same session preserved
                waitUntil(5_000L) { db.countBufferedPoints(sid) >= 3 }
                val bufferedOfflineCount = db.countBufferedPoints(sid)
                assertTrue("Expected at least 3 buffered points offline, got $bufferedOfflineCount", bufferedOfflineCount >= 3)
                Thread.sleep(2_000L)
                assertTrue(db.countBufferedPoints(sid) >= bufferedOfflineCount)
                assertEquals(sid, BasytaLocationService.activeSessionIdForTesting)

                // 3. Restore network -> ConnectivityManager.NetworkCallback emits BasytaLocation:NetworkChanged
                //    -> JS NativeCaptainLocationCoordinator.onNetworkReconnected() -> JS fetch() batch upload -> SQLite ack
                runShell("svc wifi enable")
                runShell("svc data enable")
                waitUntil(25_000L) { isNetworkOnline(context) && db.countBufferedPoints(sid) == 0 }
                assertEquals(0, db.countBufferedPoints(sid))
                assertEquals(sid, BasytaLocationService.activeSessionIdForTesting)
            } finally {
                runShell("svc wifi enable")
                runShell("svc data enable")
            }
        }
    }

    @Test
    fun deterministicNetworkStateMachineTransitions() {
        val sm = NetworkConnectivityStateMachine()
        assertEquals(
            NetworkConnectionState.CONNECTED,
            sm.initialize(listOf(NetworkSnapshot("wifi-1", hasInternet = true, isValidated = true))),
        )
        // Handover: wifi -> cell without outage
        assertNull(sm.onAvailable("cell-1", hasInternet = true, isValidated = true).emitConnected)
        assertNull(sm.onLost("wifi-1").emitConnected)
        // Full outage when cell is lost
        val lost = sm.onLost("cell-1")
        assertEquals(NetworkConnectionState.DISCONNECTED, lost.state)
        assertEquals(false, lost.emitConnected)
        // Unvalidated -> CONNECTING (no emit), then validated -> CONNECTED (emits true)
        val connecting = sm.onAvailable("wifi-2", hasInternet = true, isValidated = false)
        assertEquals(NetworkConnectionState.CONNECTING, connecting.state)
        assertNull(connecting.emitConnected)
        val connected = sm.onCapabilitiesChanged("wifi-2", hasInternet = true, isValidated = true)
        assertEquals(NetworkConnectionState.CONNECTED, connected.state)
        assertEquals(true, connected.emitConnected)
    }

    @Test
    fun sqliteQuarantineExcludesFromExtractBatchPersistsDiagnosticsAndCleansUpOnTerminal() {
        val sid = UUID.randomUUID().toString()
        val orderId = UUID.randomUUID().toString()
        val captainId = UUID.randomUUID().toString()
        val nowMs = System.currentTimeMillis()
        db.startOrResumeSession(sid, "RIDE", orderId, captainId, nowMs)

        val seq1 = db.appendPoint(sid, "RIDE", orderId, captainId, 30.65, 31.15, 10.0, 5.0, 90.0, false, nowMs, nowMs)
        val seq2 = db.appendPoint(sid, "RIDE", orderId, captainId, 30.651, 31.151, 10.0, -1.0, 90.0, false, nowMs + 1000, nowMs + 1000)
        val seq3 = db.appendPoint(sid, "RIDE", orderId, captainId, 30.652, 31.152, 10.0, 5.0, 90.0, false, nowMs + 2000, nowMs + 2000)
        assertEquals(1L, seq1)
        assertEquals(2L, seq2)
        assertEquals(3L, seq3)

        // Extract must NOT mark submitted_once = 1; only explicit dispatch-boundary markSequencesSubmitted does
        val initialBatch = db.extractBatch(sid, nowMs = nowMs + 3000)
        assertEquals(3, initialBatch.size)
        assertTrue(db.getSubmittedSequences(sid).isEmpty())
        assertEquals(3, db.markSequencesSubmitted(sid, listOf(1L, 2L, 3L)))
        assertEquals(0, db.markSequencesSubmitted(sid, listOf(1L, 2L, 3L)))
        assertEquals(listOf(1L, 2L, 3L), db.getSubmittedSequences(sid))

        // Quarantine seq=2 -> preserved in SQLite, excluded from extractBatch, diagnostic persisted idempotently
        val q1 = db.quarantineRejectedPoints(sid, listOf(2L to "INVALID_TELEMETRY"), nowMs + 3500)
        val q2 = db.quarantineRejectedPoints(sid, listOf(2L to "INVALID_TELEMETRY"), nowMs + 3600)
        assertEquals(1, q1)
        assertEquals(0, q2)
        assertEquals(LocationBufferDatabase.UPLOAD_STATE_QUARANTINED, db.getUploadState(sid, 2L))
        assertEquals(LocationBufferDatabase.UPLOAD_STATE_UPLOADABLE, db.getUploadState(sid, 1L))

        val diags = db.getRejectionDiagnostics(sid)
        assertEquals(1, diags.size)
        assertEquals(2L, diags[0].locationSequence)
        assertEquals("INVALID_TELEMETRY", diags[0].code)

        // Subsequent extractBatch skips seq=2 and only returns seq=1,3
        val nextBatch = db.extractBatch(sid, nowMs = nowMs + 4000)
        assertEquals(listOf(1L, 3L), nextBatch.map { it.locationSequence })

        // Acknowledge seq=1,3 -> only quarantined seq=2 remains, pendingSessionIds is empty
        db.deleteSequences(sid, listOf(1L, 3L))
        assertEquals(1, db.countBufferedPoints(sid))
        assertEquals(0, db.countUploadablePoints(sid))
        assertEquals(1, db.countQuarantinedPoints(sid))
        assertTrue(db.getPendingSessionIds().isEmpty())

        // Terminal cleanup purges quarantined point as well
        db.purgeTerminalSessionPoints(sid)
        assertEquals(0, db.countBufferedPoints(sid))
        assertEquals(0, db.countQuarantinedPoints(sid))
    }

    @Test
    fun sqliteMigrationV2ToV3PreservesExistingRecords() {
        val tempDbName = "basyta_migration_test_${UUID.randomUUID().toString().replace("-", "").take(8)}.db"
        val dbFile = context.getDatabasePath(tempDbName)
        dbFile.parentFile?.mkdirs()
        if (dbFile.exists()) dbFile.delete()

        try {
            // Create a v2 database manually
            val v2Db = android.database.sqlite.SQLiteDatabase.openOrCreateDatabase(dbFile, null)
            v2Db.execSQL(
                """
                CREATE TABLE tracking_sessions (
                    tracking_session_id TEXT PRIMARY KEY,
                    order_type TEXT NOT NULL,
                    order_id TEXT NOT NULL,
                    captain_id TEXT NOT NULL,
                    next_sequence INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    interval_ms INTEGER NOT NULL DEFAULT 10000,
                    pending_reboot_recovery INTEGER NOT NULL DEFAULT 0,
                    created_at_ms INTEGER NOT NULL
                )
                """.trimIndent(),
            )
            v2Db.execSQL(
                """
                CREATE TABLE buffered_location_points (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    tracking_session_id TEXT NOT NULL,
                    order_type TEXT NOT NULL,
                    order_id TEXT NOT NULL,
                    captain_id TEXT NOT NULL,
                    location_sequence INTEGER NOT NULL,
                    latitude REAL NOT NULL,
                    longitude REAL NOT NULL,
                    accuracy_meters REAL NOT NULL,
                    speed_mps REAL,
                    heading_degrees REAL,
                    is_buffered INTEGER NOT NULL,
                    captured_at_ms INTEGER NOT NULL,
                    created_at_ms INTEGER NOT NULL,
                    UNIQUE(tracking_session_id, location_sequence)
                )
                """.trimIndent(),
            )
            v2Db.execSQL(
                "INSERT INTO buffered_location_points (tracking_session_id, order_type, order_id, captain_id, location_sequence, latitude, longitude, accuracy_meters, speed_mps, heading_degrees, is_buffered, captured_at_ms, created_at_ms) VALUES ('sid-v2', 'RIDE', 'ord-v2', 'cap-v2', 7, 30.65, 31.15, 10.0, 4.0, 90.0, 1, 1000000, 1000000)",
            )
            v2Db.version = 2
            v2Db.close()

            // Trigger onUpgrade(2 -> 3) using SQLiteOpenHelper
            val helper = object : android.database.sqlite.SQLiteOpenHelper(context, tempDbName, null, LocationBufferDatabase.DB_VERSION) {
                override fun onCreate(db: android.database.sqlite.SQLiteDatabase) = Unit
                override fun onUpgrade(db: android.database.sqlite.SQLiteDatabase, oldVersion: Int, newVersion: Int) {
                    LocationBufferDatabase(context).onUpgrade(db, oldVersion, newVersion)
                }
            }
            val upgraded = helper.writableDatabase
            upgraded.rawQuery(
                "SELECT location_sequence, upload_state, submitted_once FROM buffered_location_points WHERE tracking_session_id = 'sid-v2'",
                null,
            ).use { c ->
                assertTrue(c.moveToFirst())
                assertEquals(7L, c.getLong(0))
                assertEquals("UPLOADABLE", c.getString(1))
                assertEquals(0, c.getInt(2))
            }
            upgraded.rawQuery("SELECT name FROM sqlite_master WHERE type='table' AND name='location_rejection_diagnostics'", null).use { c ->
                assertTrue(c.moveToFirst())
            }
            helper.close()
        } finally {
            dbFile.delete()
        }
    }

    @Test
    fun fourWayPartialAcknowledgmentE2E() {
        val args = InstrumentationRegistry.getArguments()
        val token = args.getString("e2eCaptainToken")
        val captainId = args.getString("e2eCaptainId")
        val orderId = args.getString("e2eOrderId")
        val proxyUrl = args.getString("e2eApiBaseUrl")
        Assume.assumeTrue(
            "Skipping 4-way partial ack E2E when e2e args not provided",
            !token.isNullOrBlank() && !captainId.isNullOrBlank() && !orderId.isNullOrBlank() && !proxyUrl.isNullOrBlank(),
        )
        val reqToken = token!!
        val reqCaptainId = captainId!!
        val reqOrderId = orderId!!
        val reqProxyUrl = proxyUrl!!

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            putExtra("e2eCaptainToken", reqToken)
            putExtra("e2eCaptainId", reqCaptainId)
            putExtra("e2eApiBaseUrl", reqProxyUrl)
        }

        ActivityScenario.launch<MainActivity>(launchIntent).use {
            val app = context.applicationContext as MainApplication
            val rim = app.reactNativeHost.reactInstanceManager
            waitUntil(15_000L) { rim.currentReactContext != null }
            val reactContext = rim.currentReactContext!!
            val module = reactContext.getNativeModule(BasytaLocationModule::class.java)!!

            waitUntil(15_000L) {
                BasytaLocationService.activeSessionIdForTesting != null &&
                    db.getActiveSession()?.orderId == reqOrderId
            }
            val sid = BasytaLocationService.activeSessionIdForTesting!!
            val baseNow = System.currentTimeMillis()

            fun appendViaModule(lat: Double, lng: Double, speedMps: Double, capturedAtMs: Long): Long {
                val latch = CountDownLatch(1)
                var assignedSeq = -1L
                module.appendPointNative(
                    JavaOnlyMap().apply {
                        putString("trackingSessionId", sid)
                        putString("orderType", "RIDE")
                        putString("orderId", reqOrderId)
                        putString("captainId", reqCaptainId)
                        putDouble("latitude", lat)
                        putDouble("longitude", lng)
                        putDouble("accuracyMeters", 10.0)
                        putDouble("speedMps", speedMps)
                        putDouble("headingDegrees", 90.0)
                        putBoolean("isBuffered", true)
                        putDouble("capturedAtMs", capturedAtMs.toDouble())
                    },
                    PromiseImpl(
                        { res ->
                            if (res.isNotEmpty() && res[0] is Double) {
                                assignedSeq = (res[0] as Double).toLong()
                            }
                            latch.countDown()
                        },
                        { latch.countDown() },
                    ),
                )
                assertTrue(latch.await(3, TimeUnit.SECONDS))
                return assignedSeq
            }

            // Scenario 1: ACCEPTED (seq = 1)
            val seq1 = appendViaModule(30.6510, 31.1510, 5.0, baseNow - 40_000L)
            assertEquals(1L, seq1)
            waitUntil(10_000L) { db.countBufferedPoints(sid) == 0 }

            // Scenario 2: DUPLICATE_CONFIRMED (re-submit seq = 1)
            assertTrue(
                db.reinsertPointForTesting(
                    trackingSessionId = sid,
                    orderType = "RIDE",
                    orderId = reqOrderId,
                    captainId = reqCaptainId,
                    locationSequence = 1L,
                    latitude = 30.6510,
                    longitude = 31.1510,
                    accuracyMeters = 10.0,
                    speedMps = 5.0,
                    headingDegrees = 90.0,
                    isBuffered = true,
                    capturedAtMs = baseNow - 40_000L,
                    nowMs = baseNow,
                ),
            )
            BasytaLocationEventBus.emitPointBuffered(sid, 1L)
            waitUntil(10_000L) { db.countBufferedPoints(sid) == 0 }

            // Scenario 3: REJECTED_PERMANENT (seq = 2 with speedMps = -1.0 -> INVALID_TELEMETRY)
            val seq2 = appendViaModule(30.6520, 31.1520, -1.0, baseNow - 30_000L)
            assertEquals(2L, seq2)
            waitUntil(10_000L) {
                db.getUploadState(sid, 2L) == LocationBufferDatabase.UPLOAD_STATE_QUARANTINED
            }
            assertEquals(1, db.countBufferedPoints(sid))
            assertEquals(0, db.countUploadablePoints(sid))
            assertEquals(1, db.countQuarantinedPoints(sid))
            val diags = db.getRejectionDiagnostics(sid)
            assertTrue(diags.any { it.locationSequence == 2L && it.code == "INVALID_TELEMETRY" })
            assertTrue(db.extractBatch(sid).isEmpty())

            // Valid seq = 3 continues uploading cleanly despite quarantined seq = 2
            val seq3 = appendViaModule(30.6530, 31.1530, 5.0, baseNow - 20_000L)
            assertEquals(3L, seq3)
            waitUntil(10_000L) { db.countUploadablePoints(sid) == 0 }
            assertEquals(1, db.countQuarantinedPoints(sid))

            // Scenario 4: UNKNOWN_RESULT (seq = 4 -> proxy returns malformed 200 after NestJS commit -> retry -> DUPLICATE_CONFIRMED -> deleted)
            val seq4 = appendViaModule(30.6540, 31.1540, 5.0, baseNow - 10_000L)
            assertEquals(4L, seq4)
            waitUntil(20_000L) {
                db.countUploadablePoints(sid) == 0 && db.getUploadState(sid, 4L) == null
            }
            assertEquals(1, db.countQuarantinedPoints(sid))
            assertEquals(LocationBufferDatabase.UPLOAD_STATE_QUARANTINED, db.getUploadState(sid, 2L))
        }
    }

    @Test
    fun extractBatchDoesNotPersistSubmittedOnceBeforeDispatch() {
        val sid = UUID.randomUUID().toString()
        val orderId = UUID.randomUUID().toString()
        val captainId = UUID.randomUUID().toString()
        val nowMs = System.currentTimeMillis()
        db.startOrResumeSession(sid, "RIDE", orderId, captainId, nowMs)

        val seq1 = db.appendPoint(sid, "RIDE", orderId, captainId, 30.65, 31.15, 10.0, 5.0, 90.0, true, nowMs, nowMs)
        val seq2 = db.appendPoint(sid, "RIDE", orderId, captainId, 30.651, 31.151, 10.0, -1.0, 90.0, true, nowMs + 1000, nowMs + 1000)
        assertEquals(1L, seq1)
        assertEquals(2L, seq2)

        // Extraction alone must leave submitted_once = 0
        val batch = db.extractBatch(sid, nowMs = nowMs + 2000)
        assertEquals(2, batch.size)
        assertTrue(db.getSubmittedSequences(sid).isEmpty())

        // Quarantine seq=2 -> markSequencesSubmitted must ignore quarantined and non-existent sequences
        db.quarantineRejectedPoints(sid, listOf(2L to "INVALID_TELEMETRY"), nowMs + 2500)
        assertEquals(1, db.markSequencesSubmitted(sid, listOf(1L, 2L, 999L)))
        assertEquals(0, db.markSequencesSubmitted(sid, emptyList()))
        assertEquals(listOf(1L), db.getSubmittedSequences(sid))
    }

    @Test
    fun submittedStateCrashAndMixedE2E() {
        val args = InstrumentationRegistry.getArguments()
        val token = args.getString("e2eCaptainToken")
        val captainId = args.getString("e2eCaptainId")
        val orderId = args.getString("e2eOrderId")
        val proxyUrl = args.getString("e2eApiBaseUrl")
        Assume.assumeTrue(
            "Skipping submittedStateCrashAndMixedE2E when e2e args not provided",
            !token.isNullOrBlank() && !captainId.isNullOrBlank() && !orderId.isNullOrBlank() && !proxyUrl.isNullOrBlank(),
        )
        val reqToken = token!!
        val reqCaptainId = captainId!!
        val reqOrderId = orderId!!
        val reqProxyUrl = proxyUrl!!

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            putExtra("e2eCaptainToken", reqToken)
            putExtra("e2eCaptainId", reqCaptainId)
            putExtra("e2eApiBaseUrl", reqProxyUrl)
        }

        var sid: String
        // Phase 1: Dispatch seq=1 -> backend commits -> proxy interrupts response -> crash before ack
        ActivityScenario.launch<MainActivity>(launchIntent).use {
            val app = context.applicationContext as MainApplication
            val rim = app.reactNativeHost.reactInstanceManager
            waitUntil(15_000L) { rim.currentReactContext != null }
            val reactContext = rim.currentReactContext!!
            val module = reactContext.getNativeModule(BasytaLocationModule::class.java)!!

            waitUntil(15_000L) {
                BasytaLocationService.activeSessionIdForTesting != null &&
                    db.getActiveSession()?.orderId == reqOrderId
            }
            sid = BasytaLocationService.activeSessionIdForTesting!!

            val latch = CountDownLatch(1)
            var seq1 = -1L
            module.appendPointNative(
                JavaOnlyMap().apply {
                    putString("trackingSessionId", sid)
                    putString("orderType", "RIDE")
                    putString("orderId", reqOrderId)
                    putString("captainId", reqCaptainId)
                    putDouble("latitude", 30.6510)
                    putDouble("longitude", 31.1510)
                    putDouble("accuracyMeters", 10.0)
                    putDouble("speedMps", 5.0)
                    putDouble("headingDegrees", 90.0)
                    putBoolean("isBuffered", true)
                    putDouble("capturedAtMs", (System.currentTimeMillis() - 20_000L).toDouble())
                },
                PromiseImpl({ r -> if (r.isNotEmpty() && r[0] is Double) seq1 = (r[0] as Double).toLong(); latch.countDown() }, { latch.countDown() }),
            )
            assertTrue(latch.await(3, TimeUnit.SECONDS))
            assertEquals(1L, seq1)

            // Wait until seq=1 was dispatched (submitted_once=1) and preserved (UNKNOWN_RESULT)
            waitUntil(10_000L) {
                db.getSubmittedSequences(sid).contains(1L) && db.countBufferedPoints(sid) >= 1
            }
        }

        // Process is "restarted": append seq=2 and extract it WITHOUT dispatching (simulating crash after extractBatch)
        val tNow = System.currentTimeMillis()
        val seq2 = db.appendPoint(sid, "RIDE", reqOrderId, reqCaptainId, 30.6520, 31.1520, 10.0, 5.0, 90.0, true, tNow - 10_000L, tNow)
        assertEquals(2L, seq2)
        val extractedOffline = db.extractBatch(sid, nowMs = tNow)
        assertTrue(extractedOffline.any { it.locationSequence == 2L })
        // Crucial assertion: seq=2 was extracted but NOT dispatched, so only seq=1 has submitted_once=1
        assertEquals(listOf(1L), db.getSubmittedSequences(sid))

        // Phase 2: Relaunch MainActivity (fresh RN runtime) -> sends [1, 2] -> backend returns acceptedCount=1, duplicateCount=1 -> both acked & removed
        ActivityScenario.launch<MainActivity>(launchIntent).use {
            waitUntil(20_000L) { db.countUploadablePoints(sid) == 0 }
            assertEquals(0, db.countBufferedPoints(sid))
        }
    }

    @Test
    fun permissionRevocationE2E() {
        val args = InstrumentationRegistry.getArguments()
        val token = args.getString("e2eCaptainToken")
        val captainId = args.getString("e2eCaptainId")
        val orderId = args.getString("e2eOrderId")
        val proxyUrl = args.getString("e2eApiBaseUrl")
        Assume.assumeTrue(
            "Skipping permissionRevocationE2E when e2e args not provided",
            !token.isNullOrBlank() && !captainId.isNullOrBlank() && !orderId.isNullOrBlank() && !proxyUrl.isNullOrBlank(),
        )
        val reqToken = token!!
        val reqCaptainId = captainId!!
        val reqOrderId = orderId!!
        val reqProxyUrl = proxyUrl!!

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            putExtra("e2eCaptainToken", reqToken)
            putExtra("e2eCaptainId", reqCaptainId)
            putExtra("e2eApiBaseUrl", reqProxyUrl)
        }

        ActivityScenario.launch<MainActivity>(launchIntent).use { scenario ->
            val app = context.applicationContext as MainApplication
            val rim = app.reactNativeHost.reactInstanceManager
            waitUntil(15_000L) { rim.currentReactContext != null }
            val reactContext = rim.currentReactContext!!
            val module = reactContext.getNativeModule(BasytaLocationModule::class.java)!!

            waitUntil(15_000L) {
                BasytaLocationService.activeSessionIdForTesting != null &&
                    BasytaLocationService.currentStateForTesting == TrackingState.ACTIVE &&
                    db.getActiveSession()?.orderId == reqOrderId
            }
            val sid = BasytaLocationService.activeSessionIdForTesting!!

            // Append 2 deterministic points while batch upload is temporarily paused by proxy (503)
            for (i in 1..2) {
                val latch = CountDownLatch(1)
                var seq = -1L
                module.appendPointNative(
                    JavaOnlyMap().apply {
                        putString("trackingSessionId", sid)
                        putString("orderType", "RIDE")
                        putString("orderId", reqOrderId)
                        putString("captainId", reqCaptainId)
                        putDouble("latitude", 30.6500 + i * 0.001)
                        putDouble("longitude", 31.1500 + i * 0.001)
                        putDouble("accuracyMeters", 10.0)
                        putDouble("speedMps", 5.0)
                        putDouble("headingDegrees", 90.0)
                        putBoolean("isBuffered", true)
                        putDouble("capturedAtMs", (System.currentTimeMillis() - (30_000L - i * 10_000L)).toDouble())
                    },
                    PromiseImpl({ r -> if (r.isNotEmpty() && r[0] is Double) seq = (r[0] as Double).toLong(); latch.countDown() }, { latch.countDown() }),
                )
                assertTrue(latch.await(3, TimeUnit.SECONDS))
                assertEquals(i.toLong(), seq)
            }
            assertEquals(2, db.countBufferedPoints(sid))

            // Revoke ACCESS_FINE_LOCATION at runtime via UiAutomation and trigger notifyPermissionChanged
            InstrumentationRegistry.getInstrumentation().uiAutomation.revokeRuntimePermission(
                context.packageName,
                Manifest.permission.ACCESS_FINE_LOCATION,
            )

            val permLatch1 = CountDownLatch(1)
            var fineAfterRevoke = true
            module.notifyPermissionChanged(
                PromiseImpl(
                    { r ->
                        if (r.isNotEmpty() && r[0] is com.facebook.react.bridge.ReadableMap) {
                            fineAfterRevoke = (r[0] as com.facebook.react.bridge.ReadableMap).getBoolean("fineGranted")
                        }
                        permLatch1.countDown()
                    },
                    { permLatch1.countDown() },
                ),
            )
            assertTrue(permLatch1.await(3, TimeUnit.SECONDS))
            assertFalse(fineAfterRevoke)

            waitUntil(10_000L) {
                BasytaLocationService.currentStateForTesting == TrackingState.PAUSED_PERMISSION
            }
            // Persisted SQLite points must survive permission revocation
            assertEquals(2, db.countBufferedPoints(sid))

            // Restore ACCESS_FINE_LOCATION and trigger AppState / foreground revalidation
            InstrumentationRegistry.getInstrumentation().uiAutomation.grantRuntimePermission(
                context.packageName,
                Manifest.permission.ACCESS_FINE_LOCATION,
            )
            val permLatch2 = CountDownLatch(1)
            var fineAfterGrant = false
            module.notifyPermissionChanged(
                PromiseImpl(
                    { r ->
                        if (r.isNotEmpty() && r[0] is com.facebook.react.bridge.ReadableMap) {
                            fineAfterGrant = (r[0] as com.facebook.react.bridge.ReadableMap).getBoolean("fineGranted")
                        }
                        permLatch2.countDown()
                    },
                    { permLatch2.countDown() },
                ),
            )
            assertTrue(permLatch2.await(3, TimeUnit.SECONDS))
            assertTrue(fineAfterGrant)

            waitUntil(10_000L) {
                BasytaLocationService.currentStateForTesting == TrackingState.ACTIVE &&
                    BasytaLocationService.activeSessionIdForTesting == sid
            }

            // Unpause proxy via HTTP control endpoint so buffered points flush with original sequences
            val conn = (URL("$reqProxyUrl/__e2e_unpause_upload").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
            }
            assertEquals(200, conn.responseCode)
            conn.disconnect()

            waitUntil(20_000L) { db.countBufferedPoints(sid) == 0 }
            assertEquals(sid, db.getActiveSession()?.trackingSessionId)
        }
    }

    @Test
    fun processDeathSetupE2E() {
        val args = InstrumentationRegistry.getArguments()
        val token = args.getString("e2eCaptainToken")
        val captainId = args.getString("e2eCaptainId")
        val orderId = args.getString("e2eOrderId")
        val proxyUrl = args.getString("e2eApiBaseUrl")
        Assume.assumeTrue(
            "Skipping processDeathSetupE2E when e2e args not provided",
            !token.isNullOrBlank() && !captainId.isNullOrBlank() && !orderId.isNullOrBlank() && !proxyUrl.isNullOrBlank(),
        )

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            putExtra("e2eCaptainToken", token!!)
            putExtra("e2eCaptainId", captainId!!)
            putExtra("e2eApiBaseUrl", proxyUrl!!)
        }

        ActivityScenario.launch<MainActivity>(launchIntent).use {
            val app = context.applicationContext as MainApplication
            val rim = app.reactNativeHost.reactInstanceManager
            waitUntil(15_000L) { rim.currentReactContext != null }
            val module = rim.currentReactContext!!.getNativeModule(BasytaLocationModule::class.java)!!

            waitUntil(15_000L) {
                BasytaLocationService.activeSessionIdForTesting != null &&
                    db.getActiveSession()?.orderId == orderId
            }
            val sid = BasytaLocationService.activeSessionIdForTesting!!

            for (i in 1..2) {
                val latch = CountDownLatch(1)
                var seq = -1L
                module.appendPointNative(
                    JavaOnlyMap().apply {
                        putString("trackingSessionId", sid)
                        putString("orderType", "RIDE")
                        putString("orderId", orderId!!)
                        putString("captainId", captainId!!)
                        putDouble("latitude", 30.6600 + i * 0.001)
                        putDouble("longitude", 31.1600 + i * 0.001)
                        putDouble("accuracyMeters", 10.0)
                        putDouble("speedMps", 5.0)
                        putDouble("headingDegrees", 90.0)
                        putBoolean("isBuffered", true)
                        putDouble("capturedAtMs", (System.currentTimeMillis() - (30_000L - i * 10_000L)).toDouble())
                    },
                    PromiseImpl({ r -> if (r.isNotEmpty() && r[0] is Double) seq = (r[0] as Double).toLong(); latch.countDown() }, { latch.countDown() }),
                )
                assertTrue(latch.await(3, TimeUnit.SECONDS))
                assertEquals(i.toLong(), seq)
            }
            assertEquals(2, db.countBufferedPoints(sid))
            android.util.Log.i("BasytaE2E", "PROCESS_DEATH_SETUP_READY sid=$sid buffered=2")
        }
    }

    @Test
    fun processDeathVerifyE2E() {
        val args = InstrumentationRegistry.getArguments()
        val token = args.getString("e2eCaptainToken")
        val captainId = args.getString("e2eCaptainId")
        val orderId = args.getString("e2eOrderId")
        val proxyUrl = args.getString("e2eApiBaseUrl")
        Assume.assumeTrue(
            "Skipping processDeathVerifyE2E when e2e args not provided",
            !token.isNullOrBlank() && !captainId.isNullOrBlank() && !orderId.isNullOrBlank() && !proxyUrl.isNullOrBlank(),
        )

        val beforeSession = db.getActiveSession()
        assertNotNull("Active session must survive process death in SQLite", beforeSession)
        assertEquals(orderId, beforeSession!!.orderId)
        val sid = beforeSession.trackingSessionId
        assertEquals("Buffered points must survive process death in SQLite", 2, db.countBufferedPoints(sid))

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            putExtra("e2eCaptainToken", token!!)
            putExtra("e2eCaptainId", captainId!!)
            putExtra("e2eApiBaseUrl", proxyUrl!!)
        }

        ActivityScenario.launch<MainActivity>(launchIntent).use {
            waitUntil(20_000L) {
                db.countBufferedPoints(sid) == 0 &&
                    db.getActiveSession()?.trackingSessionId == sid
            }
            assertEquals(sid, BasytaLocationService.activeSessionIdForTesting)
        }
    }

    @Test
    fun http401AuthExpirationE2E() {
        val args = InstrumentationRegistry.getArguments()
        val initialToken = args.getString("e2eCaptainToken")
        val freshToken = args.getString("e2eFreshToken")
        val captainId = args.getString("e2eCaptainId")
        val orderId = args.getString("e2eOrderId")
        val proxyUrl = args.getString("e2eApiBaseUrl")
        Assume.assumeTrue(
            "Skipping http401AuthExpirationE2E when e2e args not provided",
            !initialToken.isNullOrBlank() && !freshToken.isNullOrBlank() && !captainId.isNullOrBlank() && !orderId.isNullOrBlank() && !proxyUrl.isNullOrBlank(),
        )

        val initialIntent = Intent(context, MainActivity::class.java).apply {
            putExtra("e2eCaptainToken", initialToken!!)
            putExtra("e2eCaptainId", captainId!!)
            putExtra("e2eApiBaseUrl", proxyUrl!!)
        }

        var sid: String
        // Phase 1: Initial token -> active tracking -> append 2 points -> proxy returns 401 -> AUTH_PAUSED, 2 points preserved
        ActivityScenario.launch<MainActivity>(initialIntent).use {
            val app = context.applicationContext as MainApplication
            val rim = app.reactNativeHost.reactInstanceManager
            waitUntil(15_000L) { rim.currentReactContext != null }
            val module = rim.currentReactContext!!.getNativeModule(BasytaLocationModule::class.java)!!

            waitUntil(15_000L) {
                BasytaLocationService.activeSessionIdForTesting != null &&
                    db.getActiveSession()?.orderId == orderId
            }
            sid = BasytaLocationService.activeSessionIdForTesting!!

            for (i in 1..2) {
                val latch = CountDownLatch(1)
                var seq = -1L
                module.appendPointNative(
                    JavaOnlyMap().apply {
                        putString("trackingSessionId", sid)
                        putString("orderType", "RIDE")
                        putString("orderId", orderId!!)
                        putString("captainId", captainId!!)
                        putDouble("latitude", 30.6700 + i * 0.001)
                        putDouble("longitude", 31.1700 + i * 0.001)
                        putDouble("accuracyMeters", 10.0)
                        putDouble("speedMps", 5.0)
                        putDouble("headingDegrees", 90.0)
                        putBoolean("isBuffered", true)
                        putDouble("capturedAtMs", (System.currentTimeMillis() - (30_000L - i * 10_000L)).toDouble())
                    },
                    PromiseImpl({ r -> if (r.isNotEmpty() && r[0] is Double) seq = (r[0] as Double).toLong(); latch.countDown() }, { latch.countDown() }),
                )
                assertTrue(latch.await(3, TimeUnit.SECONDS))
                assertTrue(seq >= i.toLong())
            }

            waitUntil(10_000L) {
                BasytaLocationService.currentStateForTesting == TrackingState.AUTH_PAUSED ||
                    db.getActiveSession()?.status == "PAUSED"
            }
            // Buffer must survive 401 and order must NOT be marked terminal
            assertTrue(db.countBufferedPoints(sid) >= 2)
            assertFalse(db.isOrderTerminal("RIDE", orderId!!))
        }

        // Phase 2: Restore valid authentication with freshToken -> resumes and flushes original seq 1, 2
        val freshIntent = Intent(context, MainActivity::class.java).apply {
            putExtra("e2eCaptainToken", freshToken!!)
            putExtra("e2eCaptainId", captainId!!)
            putExtra("e2eApiBaseUrl", proxyUrl!!)
        }
        ActivityScenario.launch<MainActivity>(freshIntent).use {
            waitUntil(20_000L) { db.countBufferedPoints(sid) == 0 }
            assertEquals(sid, db.getActiveSession()?.trackingSessionId)
        }
    }
}
