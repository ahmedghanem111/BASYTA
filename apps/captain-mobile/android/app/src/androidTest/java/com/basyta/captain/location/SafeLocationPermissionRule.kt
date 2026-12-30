package com.basyta.captain.location

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.test.core.app.ApplicationProvider
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assume
import org.junit.rules.TestRule
import org.junit.runner.Description
import org.junit.runners.model.Statement

/**
 * API-aware, check-first runtime permission rule for both emulators and retail physical devices:
 * - Only checks POST_NOTIFICATIONS on API 33+ (where it exists as a runtime permission).
 * - Never calls UiAutomation.grantRuntimePermission when a permission is already granted.
 * - If a retail OEM denies UiAutomation permission granting, skips clearly with prerequisite context
 *   instead of failing with an opaque SecurityException.
 */
class SafeLocationPermissionRule : TestRule {
    override fun apply(base: Statement, description: Description): Statement {
        return object : Statement() {
            override fun evaluate() {
                val context = ApplicationProvider.getApplicationContext<Context>()
                val required = mutableListOf(
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION,
                )
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    required.add(Manifest.permission.POST_NOTIFICATIONS)
                }

                val uiAutomation = InstrumentationRegistry.getInstrumentation().uiAutomation
                for (perm in required) {
                    val alreadyGranted =
                        ContextCompat.checkSelfPermission(context, perm) == PackageManager.PERMISSION_GRANTED
                    if (alreadyGranted) continue

                    try {
                        uiAutomation.grantRuntimePermission(context.packageName, perm)
                    } catch (sec: SecurityException) {
                        val nowGranted =
                            ContextCompat.checkSelfPermission(context, perm) == PackageManager.PERMISSION_GRANTED
                        Assume.assumeTrue(
                            "Prerequisite missing: runtime permission $perm must be granted on retail device (${sec.message})",
                            nowGranted,
                        )
                    }
                }
                base.evaluate()
            }
        }
    }
}
