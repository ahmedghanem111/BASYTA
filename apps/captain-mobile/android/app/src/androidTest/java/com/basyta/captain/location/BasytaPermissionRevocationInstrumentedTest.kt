package com.basyta.captain.location

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.basyta.captain.MainActivity
import com.basyta.captain.MainApplication
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.bridge.PromiseImpl
import com.facebook.react.bridge.ReadableMap
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class BasytaPermissionRevocationInstrumentedTest {

    private lateinit var context: Context
    private lateinit var db: LocationBufferDatabase

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        db = LocationBufferDatabase.getInstance(context)
    }

    private fun waitUntil(timeoutMs: Long, condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            if (condition()) return
            Thread.sleep(100)
        }
        assertTrue("Condition not met within ${timeoutMs}ms", condition())
    }

    @Test
    fun setupPermissionRevocationE2E() {
        val args = InstrumentationRegistry.getArguments()
        val token = args.getString("e2eCaptainToken")
        val captainId = args.getString("e2eCaptainId")
        val orderId = args.getString("e2eOrderId")
        val proxyUrl = args.getString("e2eApiBaseUrl")
        Assume.assumeTrue(
            "Skipping setupPermissionRevocationE2E when e2e args not provided",
            !token.isNullOrBlank() && !captainId.isNullOrBlank() && !orderId.isNullOrBlank() && !proxyUrl.isNullOrBlank(),
        )

        context.stopService(Intent(context, BasytaLocationService::class.java))
        db.resetAllTablesForTesting()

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
        }
    }

    @Test
    fun verifyRevokedStateE2E() {
        val args = InstrumentationRegistry.getArguments()
        val token = args.getString("e2eCaptainToken")
        val captainId = args.getString("e2eCaptainId")
        val orderId = args.getString("e2eOrderId")
        val proxyUrl = args.getString("e2eApiBaseUrl")
        Assume.assumeTrue(
            "Skipping verifyRevokedStateE2E when e2e args not provided",
            !token.isNullOrBlank() && !captainId.isNullOrBlank() && !orderId.isNullOrBlank() && !proxyUrl.isNullOrBlank(),
        )

        // Assert real Android OS permission is revoked
        val fineStatus = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION)
        assertEquals(PackageManager.PERMISSION_DENIED, fineStatus)

        val active = db.getActiveSession()
        assertNotNull("Active session must survive permission revocation", active)
        assertEquals(orderId, active!!.orderId)
        val sid = active.trackingSessionId
        assertEquals("Buffered points must survive permission revocation", 2, db.countBufferedPoints(sid))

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

            val permLatch = CountDownLatch(1)
            var fineGranted = true
            module.notifyPermissionChanged(
                PromiseImpl(
                    { r ->
                        if (r.isNotEmpty() && r[0] is ReadableMap) {
                            fineGranted = (r[0] as ReadableMap).getBoolean("fineGranted")
                        }
                        permLatch.countDown()
                    },
                    { permLatch.countDown() },
                ),
            )
            assertTrue(permLatch.await(3, TimeUnit.SECONDS))
            assertFalse(fineGranted)

            waitUntil(10_000L) {
                BasytaLocationService.currentStateForTesting == TrackingState.PAUSED_PERMISSION
            }
            // Persisted SQLite points must still be intact
            assertEquals(2, db.countBufferedPoints(sid))
            assertFalse(db.isOrderTerminal("RIDE", orderId!!))
        }
    }

    @Test
    fun verifyPermissionRestoredAndFlushE2E() {
        val args = InstrumentationRegistry.getArguments()
        val token = args.getString("e2eCaptainToken")
        val captainId = args.getString("e2eCaptainId")
        val orderId = args.getString("e2eOrderId")
        val proxyUrl = args.getString("e2eApiBaseUrl")
        Assume.assumeTrue(
            "Skipping verifyPermissionRestoredAndFlushE2E when e2e args not provided",
            !token.isNullOrBlank() && !captainId.isNullOrBlank() && !orderId.isNullOrBlank() && !proxyUrl.isNullOrBlank(),
        )

        val fineStatus = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION)
        assertEquals(PackageManager.PERMISSION_GRANTED, fineStatus)

        val active = db.getActiveSession()
        assertNotNull(active)
        val sid = active!!.trackingSessionId

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            putExtra("e2eCaptainToken", token!!)
            putExtra("e2eCaptainId", captainId!!)
            putExtra("e2eApiBaseUrl", proxyUrl!!)
        }

        ActivityScenario.launch<MainActivity>(launchIntent).use {
            waitUntil(15_000L) {
                BasytaLocationService.currentStateForTesting == TrackingState.ACTIVE &&
                    BasytaLocationService.activeSessionIdForTesting == sid
            }
            waitUntil(20_000L) { db.countBufferedPoints(sid) == 0 }
            assertEquals(sid, db.getActiveSession()?.trackingSessionId)
        }
    }
}
