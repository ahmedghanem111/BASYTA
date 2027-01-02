package com.basyta.captain

import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // Required by react-native-screens 4.5.0:
        // prevent Android FragmentManager from restoring ScreenStackFragment.
        super.onCreate(null)
    }

    override fun getMainComponentName(): String = "BasytaCaptain"

    override fun createReactActivityDelegate(): ReactActivityDelegate =
        object : DefaultReactActivityDelegate(this, mainComponentName, false) {
            override fun getLaunchOptions(): Bundle? {
                val token = intent?.getStringExtra("e2eCaptainToken")
                val captainId = intent?.getStringExtra("e2eCaptainId")
                if (token.isNullOrBlank() || captainId.isNullOrBlank()) {
                    return null
                }
                val e2eApiBaseUrl = intent?.getStringExtra("e2eApiBaseUrl")
                return Bundle().apply {
                    putString("e2eCaptainToken", token)
                    putString("e2eCaptainId", captainId)
                    val allowedLanUrl = !e2eApiBaseUrl.isNullOrBlank() &&
                        Regex("^http://(10\\.0\\.2\\.2|127\\.0\\.0\\.1|192\\.168\\.\\d{1,3}\\.\\d{1,3}|10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}):\\d+(/api/v1)?$").matches(e2eApiBaseUrl)
                    if (allowedLanUrl) {
                        putString("e2eApiBaseUrl", e2eApiBaseUrl)
                    }
                }
            }
        }
}
