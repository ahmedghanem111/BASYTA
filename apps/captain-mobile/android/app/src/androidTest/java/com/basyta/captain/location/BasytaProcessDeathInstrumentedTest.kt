package com.basyta.captain.location

import android.Manifest
import android.content.Context
import android.content.Intent
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.basyta.captain.MainActivity
import com.basyta.captain.MainApplication
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.bridge.PromiseImpl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class BasytaProcessDeathInstrumentedTest {

    @get:Rule
    val grantPermissionRule = SafeLocationPermissionRule()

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
}
