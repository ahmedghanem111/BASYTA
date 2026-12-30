package com.basyta.captain.location

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject

class TerminalOrderException(val code: String, message: String) : IllegalStateException(message)

data class TrackingSessionRecord(
    val trackingSessionId: String,
    val orderType: String,
    val orderId: String,
    val captainId: String,
    val nextSequence: Long,
    val status: String,
    val intervalMs: Long,
    val pendingRebootRecovery: Boolean,
    val createdAtMs: Long,
)

data class BufferedLocationPoint(
    val trackingSessionId: String,
    val orderType: String,
    val orderId: String,
    val captainId: String,
    val locationSequence: Long,
    val latitude: Double,
    val longitude: Double,
    val accuracyMeters: Double,
    val speedMps: Double?,
    val headingDegrees: Double?,
    val isBuffered: Boolean,
    val capturedAtMs: Long,
)

data class RejectionDiagnosticRecord(
    val trackingSessionId: String,
    val locationSequence: Long,
    val code: String,
    val recordedAtMs: Long,
)

class LocationBufferDatabase(context: Context) : SQLiteOpenHelper(context, DB_NAME, null, DB_VERSION) {

    companion object {
        const val DB_NAME = "basyta_captain_location.db"
        const val DB_VERSION = 3
        const val MAX_BUFFER_POINTS = 500
        const val MAX_BUFFERED_AGE_MS = 1_800_000L
        const val MAX_BATCH_POINTS = 50
        const val MAX_BATCH_BYTES = 65_536
        const val DEFAULT_MOVING_INTERVAL_MS = 10_000L
        const val DEFAULT_STATIONARY_INTERVAL_MS = 30_000L

        const val STATUS_ACTIVE = "ACTIVE"
        const val STATUS_STOPPED = "STOPPED"
        const val STATUS_TERMINAL = "TERMINAL"

        const val UPLOAD_STATE_UPLOADABLE = "UPLOADABLE"
        const val UPLOAD_STATE_QUARANTINED = "QUARANTINED"

        @Volatile
        private var instance: LocationBufferDatabase? = null

        fun getInstance(context: Context): LocationBufferDatabase {
            return instance ?: synchronized(this) {
                instance ?: LocationBufferDatabase(context.applicationContext).also { instance = it }
            }
        }
    }

    @Synchronized
    fun resetAllTablesForTesting() {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("buffered_location_points", null, null)
            db.delete("tracking_sessions", null, null)
            db.delete("terminal_orders", null, null)
            db.delete("buffer_eviction_diagnostics", null, null)
            db.delete("location_rejection_diagnostics", null, null)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS tracking_sessions (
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
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS terminal_orders (
                order_type TEXT NOT NULL,
                order_id TEXT NOT NULL,
                terminal_at_ms INTEGER NOT NULL,
                PRIMARY KEY (order_type, order_id)
            )
            """.trimIndent(),
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS buffered_location_points (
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
                upload_state TEXT NOT NULL DEFAULT 'UPLOADABLE',
                submitted_once INTEGER NOT NULL DEFAULT 0,
                UNIQUE(tracking_session_id, location_sequence)
            )
            """.trimIndent(),
        )
        db.execSQL(
            """
            CREATE INDEX IF NOT EXISTS idx_buffered_session_seq
            ON buffered_location_points (tracking_session_id, location_sequence ASC)
            """.trimIndent(),
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS buffer_eviction_diagnostics (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                tracking_session_id TEXT,
                reason TEXT NOT NULL,
                count INTEGER NOT NULL,
                recorded_at_ms INTEGER NOT NULL
            )
            """.trimIndent(),
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS location_rejection_diagnostics (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                tracking_session_id TEXT NOT NULL,
                location_sequence INTEGER NOT NULL,
                code TEXT NOT NULL,
                recorded_at_ms INTEGER NOT NULL,
                UNIQUE(tracking_session_id, location_sequence, code)
            )
            """.trimIndent(),
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) {
            db.execSQL("ALTER TABLE tracking_sessions ADD COLUMN interval_ms INTEGER NOT NULL DEFAULT 10000")
            db.execSQL("ALTER TABLE tracking_sessions ADD COLUMN pending_reboot_recovery INTEGER NOT NULL DEFAULT 0")
            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS terminal_orders (
                    order_type TEXT NOT NULL,
                    order_id TEXT NOT NULL,
                    terminal_at_ms INTEGER NOT NULL,
                    PRIMARY KEY (order_type, order_id)
                )
                """.trimIndent(),
            )
            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS buffer_eviction_diagnostics (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    tracking_session_id TEXT,
                    reason TEXT NOT NULL,
                    count INTEGER NOT NULL,
                    recorded_at_ms INTEGER NOT NULL
                )
                """.trimIndent(),
            )
            db.execSQL(
                """
                INSERT OR IGNORE INTO terminal_orders (order_type, order_id, terminal_at_ms)
                SELECT order_type, order_id, created_at_ms
                FROM tracking_sessions
                WHERE status = 'TERMINAL'
                """.trimIndent(),
            )
        }
        if (oldVersion < 3) {
            db.execSQL("ALTER TABLE buffered_location_points ADD COLUMN upload_state TEXT NOT NULL DEFAULT 'UPLOADABLE'")
            db.execSQL("ALTER TABLE buffered_location_points ADD COLUMN submitted_once INTEGER NOT NULL DEFAULT 0")
            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS location_rejection_diagnostics (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    tracking_session_id TEXT NOT NULL,
                    location_sequence INTEGER NOT NULL,
                    code TEXT NOT NULL,
                    recorded_at_ms INTEGER NOT NULL,
                    UNIQUE(tracking_session_id, location_sequence, code)
                )
                """.trimIndent(),
            )
        }
    }

    @Synchronized
    fun startOrResumeSession(
        trackingSessionId: String,
        orderType: String,
        orderId: String,
        captainId: String,
        nowMs: Long = System.currentTimeMillis(),
    ): TrackingSessionRecord {
        val db = writableDatabase
        db.beginTransaction()
        try {
            if (isOrderTerminalInternal(db, orderType, orderId)) {
                throw TerminalOrderException(
                    "TERMINAL_ORDER_SESSION_FORBIDDEN",
                    "Cannot start or resume tracking for terminal order $orderType:$orderId",
                )
            }

            val existing = getSessionByIdInternal(db, trackingSessionId)
            if (existing != null) {
                if (existing.status == STATUS_TERMINAL) {
                    throw TerminalOrderException(
                        "TERMINAL_SESSION_IMMUTABLE",
                        "Cannot reactivate terminal tracking session $trackingSessionId",
                    )
                }
                if (existing.orderType != orderType || existing.orderId != orderId || existing.captainId != captainId) {
                    throw TerminalOrderException(
                        "SESSION_CONTEXT_MISMATCH",
                        "Tracking session $trackingSessionId belongs to a different order or captain",
                    )
                }

                // Stop any other active sessions without deleting their unsent points
                db.execSQL(
                    "UPDATE tracking_sessions SET status = ? WHERE status = ? AND tracking_session_id <> ?",
                    arrayOf(STATUS_STOPPED, STATUS_ACTIVE, trackingSessionId),
                )
                db.execSQL(
                    "UPDATE tracking_sessions SET status = ?, pending_reboot_recovery = 0 WHERE tracking_session_id = ?",
                    arrayOf(STATUS_ACTIVE, trackingSessionId),
                )
                db.setTransactionSuccessful()
                return existing.copy(status = STATUS_ACTIVE, pendingRebootRecovery = false)
            }

            // Stop any other active sessions without deleting their unsent points
            db.execSQL(
                "UPDATE tracking_sessions SET status = ? WHERE status = ? AND tracking_session_id <> ?",
                arrayOf(STATUS_STOPPED, STATUS_ACTIVE, trackingSessionId),
            )

            val cv = ContentValues().apply {
                put("tracking_session_id", trackingSessionId)
                put("order_type", orderType)
                put("order_id", orderId)
                put("captain_id", captainId)
                put("next_sequence", 1L)
                put("status", STATUS_ACTIVE)
                put("interval_ms", DEFAULT_MOVING_INTERVAL_MS)
                put("pending_reboot_recovery", 0)
                put("created_at_ms", nowMs)
            }
            db.insertOrThrow("tracking_sessions", null, cv)
            db.setTransactionSuccessful()
            return TrackingSessionRecord(
                trackingSessionId = trackingSessionId,
                orderType = orderType,
                orderId = orderId,
                captainId = captainId,
                nextSequence = 1L,
                status = STATUS_ACTIVE,
                intervalMs = DEFAULT_MOVING_INTERVAL_MS,
                pendingRebootRecovery = false,
                createdAtMs = nowMs,
            )
        } finally {
            db.endTransaction()
        }
    }

    @Synchronized
    fun getActiveSession(): TrackingSessionRecord? {
        val db = readableDatabase
        db.rawQuery(
            """
            SELECT s.tracking_session_id, s.order_type, s.order_id, s.captain_id, s.next_sequence,
                   s.status, s.interval_ms, s.pending_reboot_recovery, s.created_at_ms
            FROM tracking_sessions s
            WHERE s.status = ?
              AND NOT EXISTS (
                SELECT 1 FROM terminal_orders t
                WHERE t.order_type = s.order_type AND t.order_id = s.order_id
              )
            ORDER BY s.created_at_ms DESC
            LIMIT 1
            """.trimIndent(),
            arrayOf(STATUS_ACTIVE),
        ).use { cursor ->
            if (!cursor.moveToFirst()) return null
            return readSessionCursor(cursor)
        }
    }

    @Synchronized
    fun getSession(trackingSessionId: String): TrackingSessionRecord? {
        return getSessionByIdInternal(readableDatabase, trackingSessionId)
    }

    @Synchronized
    fun isOrderTerminal(orderType: String, orderId: String): Boolean {
        return isOrderTerminalInternal(readableDatabase, orderType, orderId)
    }

    @Synchronized
    fun updateSessionInterval(trackingSessionId: String, intervalMs: Long) {
        val bounded = if (intervalMs >= DEFAULT_STATIONARY_INTERVAL_MS) {
            DEFAULT_STATIONARY_INTERVAL_MS
        } else {
            DEFAULT_MOVING_INTERVAL_MS
        }
        writableDatabase.execSQL(
            "UPDATE tracking_sessions SET interval_ms = ? WHERE tracking_session_id = ? AND status <> ?",
            arrayOf(bounded, trackingSessionId, STATUS_TERMINAL),
        )
    }

    @Synchronized
    fun markSessionStopped(trackingSessionId: String) {
        writableDatabase.execSQL(
            "UPDATE tracking_sessions SET status = ? WHERE tracking_session_id = ? AND status = ?",
            arrayOf(STATUS_STOPPED, trackingSessionId, STATUS_ACTIVE),
        )
    }

    @Synchronized
    fun markPendingRebootRecovery(): TrackingSessionRecord? {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val active = getActiveSession()
            if (active != null) {
                db.execSQL(
                    "UPDATE tracking_sessions SET status = ?, pending_reboot_recovery = 1 WHERE tracking_session_id = ?",
                    arrayOf(STATUS_STOPPED, active.trackingSessionId),
                )
                db.setTransactionSuccessful()
                return active.copy(status = STATUS_STOPPED, pendingRebootRecovery = true)
            }
            db.setTransactionSuccessful()
            return null
        } finally {
            db.endTransaction()
        }
    }

    @Synchronized
    fun getPendingRebootRecoverySession(): TrackingSessionRecord? {
        val db = readableDatabase
        db.rawQuery(
            """
            SELECT s.tracking_session_id, s.order_type, s.order_id, s.captain_id, s.next_sequence,
                   s.status, s.interval_ms, s.pending_reboot_recovery, s.created_at_ms
            FROM tracking_sessions s
            WHERE s.pending_reboot_recovery = 1
              AND s.status <> ?
              AND NOT EXISTS (
                SELECT 1 FROM terminal_orders t
                WHERE t.order_type = s.order_type AND t.order_id = s.order_id
              )
            ORDER BY s.created_at_ms DESC
            LIMIT 1
            """.trimIndent(),
            arrayOf(STATUS_TERMINAL),
        ).use { cursor ->
            if (!cursor.moveToFirst()) return null
            return readSessionCursor(cursor)
        }
    }

    @Synchronized
    fun appendPoint(
        trackingSessionId: String,
        orderType: String,
        orderId: String,
        captainId: String,
        latitude: Double,
        longitude: Double,
        accuracyMeters: Double,
        speedMps: Double?,
        headingDegrees: Double?,
        isBuffered: Boolean,
        capturedAtMs: Long,
        nowMs: Long = System.currentTimeMillis(),
    ): Long? {
        if (accuracyMeters <= 0.0 || accuracyMeters > 75.0) {
            recordDiagnostic(trackingSessionId, "ACCURACY_REJECTED", 1, nowMs)
            return null
        }
        val db = writableDatabase
        db.beginTransaction()
        try {
            if (isOrderTerminalInternal(db, orderType, orderId)) {
                return null
            }
            val session = getSessionByIdInternal(db, trackingSessionId) ?: return null
            if (session.status != STATUS_ACTIVE || session.orderType != orderType || session.orderId != orderId) {
                return null
            }

            val seq = session.nextSequence

            // Enforce 500-point FIFO capacity across buffer
            val countCursor = db.rawQuery("SELECT COUNT(*) FROM buffered_location_points", null)
            val totalCount = countCursor.use { if (it.moveToFirst()) it.getLong(0) else 0L }
            if (totalCount >= MAX_BUFFER_POINTS) {
                val toEvict = (totalCount - MAX_BUFFER_POINTS) + 1
                db.execSQL(
                    "DELETE FROM buffered_location_points WHERE id IN (SELECT id FROM buffered_location_points ORDER BY created_at_ms ASC, location_sequence ASC, id ASC LIMIT ?)",
                    arrayOf(toEvict),
                )
                recordDiagnosticInternal(db, trackingSessionId, "CAPACITY_FIFO_EVICTION", toEvict.toInt(), nowMs)
            }

            val cv = ContentValues().apply {
                put("tracking_session_id", trackingSessionId)
                put("order_type", orderType)
                put("order_id", orderId)
                put("captain_id", captainId)
                put("location_sequence", seq)
                put("latitude", latitude)
                put("longitude", longitude)
                put("accuracy_meters", accuracyMeters)
                if (speedMps != null) put("speed_mps", speedMps) else putNull("speed_mps")
                if (headingDegrees != null) put("heading_degrees", headingDegrees) else putNull("heading_degrees")
                put("is_buffered", if (isBuffered) 1 else 0)
                put("captured_at_ms", capturedAtMs)
                put("created_at_ms", nowMs)
            }
            val insertedId = db.insertWithOnConflict("buffered_location_points", null, cv, SQLiteDatabase.CONFLICT_IGNORE)
            if (insertedId != -1L) {
                db.execSQL(
                    "UPDATE tracking_sessions SET next_sequence = ? WHERE tracking_session_id = ?",
                    arrayOf(seq + 1L, trackingSessionId),
                )
            }
            db.setTransactionSuccessful()
            return if (insertedId != -1L) seq else null
        } finally {
            db.endTransaction()
        }
    }

    @Synchronized
    fun purgeExpiredPoints(nowMs: Long = System.currentTimeMillis(), maxAgeMs: Long = MAX_BUFFERED_AGE_MS): Int {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val deleted = purgeExpiredPointsInternal(db, nowMs, maxAgeMs)
            db.setTransactionSuccessful()
            return deleted
        } finally {
            db.endTransaction()
        }
    }

    /**
     * Purges expired (>1800s) points automatically before extraction, enforces 50-point and
     * 65,536-byte UTF-8 JSON envelope limits, and drops oversized single points safely.
     */
    @Synchronized
    fun extractBatch(
        trackingSessionId: String,
        maxPoints: Int = MAX_BATCH_POINTS,
        maxBytes: Int = MAX_BATCH_BYTES,
        nowMs: Long = System.currentTimeMillis(),
        maxAgeMs: Long = MAX_BUFFERED_AGE_MS,
    ): List<BufferedLocationPoint> {
        val db = writableDatabase
        val result = mutableListOf<BufferedLocationPoint>()
        val pointsArray = JSONArray()
        val oversizedSequences = mutableListOf<Long>()

        db.beginTransaction()
        try {
            purgeExpiredPointsInternal(db, nowMs, maxAgeMs)

            db.rawQuery(
                """
                SELECT tracking_session_id, order_type, order_id, captain_id, location_sequence,
                       latitude, longitude, accuracy_meters, speed_mps, heading_degrees, is_buffered, captured_at_ms
                FROM buffered_location_points
                WHERE tracking_session_id = ? AND upload_state = ?
                ORDER BY location_sequence ASC
                LIMIT ?
                """.trimIndent(),
                arrayOf(trackingSessionId, UPLOAD_STATE_UPLOADABLE, maxPoints.toString()),
            ).use { cursor ->
                while (cursor.moveToNext()) {
                    val pt = BufferedLocationPoint(
                        trackingSessionId = cursor.getString(0),
                        orderType = cursor.getString(1),
                        orderId = cursor.getString(2),
                        captainId = cursor.getString(3),
                        locationSequence = cursor.getLong(4),
                        latitude = cursor.getDouble(5),
                        longitude = cursor.getDouble(6),
                        accuracyMeters = cursor.getDouble(7),
                        speedMps = if (cursor.isNull(8)) null else cursor.getDouble(8),
                        headingDegrees = if (cursor.isNull(9)) null else cursor.getDouble(9),
                        isBuffered = cursor.getInt(10) == 1,
                        capturedAtMs = cursor.getLong(11),
                    )
                    val obj = JSONObject().apply {
                        put("locationSequence", pt.locationSequence)
                        put("latitude", pt.latitude)
                        put("longitude", pt.longitude)
                        put("accuracyMeters", pt.accuracyMeters)
                        if (pt.speedMps != null) put("speedMps", pt.speedMps)
                        if (pt.headingDegrees != null) put("headingDegrees", pt.headingDegrees)
                        put("isBuffered", pt.isBuffered)
                        put("capturedAt", java.time.Instant.ofEpochMilli(pt.capturedAtMs).toString())
                    }

                    // Check single-point envelope size first
                    val singleEnvelope = JSONObject().apply {
                        put("orderType", pt.orderType)
                        put("orderId", pt.orderId)
                        put("trackingSessionId", pt.trackingSessionId)
                        put("points", JSONArray().put(obj))
                    }
                    val singleBytes = singleEnvelope.toString().toByteArray(Charsets.UTF_8).size
                    if (singleBytes > maxBytes) {
                        oversizedSequences.add(pt.locationSequence)
                        continue
                    }

                    pointsArray.put(obj)
                    val envelope = JSONObject().apply {
                        put("orderType", pt.orderType)
                        put("orderId", pt.orderId)
                        put("trackingSessionId", pt.trackingSessionId)
                        put("points", pointsArray)
                    }
                    val bytes = envelope.toString().toByteArray(Charsets.UTF_8).size
                    if (bytes > maxBytes) {
                        break
                    }
                    result.add(pt)
                }
            }

            if (oversizedSequences.isNotEmpty()) {
                val placeholders = oversizedSequences.joinToString(",") { "?" }
                val args = arrayOf(trackingSessionId) + oversizedSequences.map { it.toString() }.toTypedArray()
                db.execSQL(
                    "DELETE FROM buffered_location_points WHERE tracking_session_id = ? AND location_sequence IN ($placeholders)",
                    args,
                )
                recordDiagnosticInternal(db, trackingSessionId, "OVERSIZED_POINT_DROPPED", oversizedSequences.size, nowMs)
            }

            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return result
    }

    @Synchronized
    fun deleteSequences(trackingSessionId: String, sequences: List<Long>) {
        if (sequences.isEmpty()) return
        val db = writableDatabase
        val placeholders = sequences.joinToString(",") { "?" }
        val args = arrayOf(trackingSessionId) + sequences.map { it.toString() }.toTypedArray()
        db.execSQL(
            "DELETE FROM buffered_location_points WHERE tracking_session_id = ? AND location_sequence IN ($placeholders)",
            args,
        )
    }

    @Synchronized
    fun reinsertPointForTesting(
        trackingSessionId: String,
        orderType: String,
        orderId: String,
        captainId: String,
        locationSequence: Long,
        latitude: Double,
        longitude: Double,
        accuracyMeters: Double,
        speedMps: Double?,
        headingDegrees: Double?,
        isBuffered: Boolean,
        capturedAtMs: Long,
        nowMs: Long = System.currentTimeMillis(),
    ): Boolean {
        val db = writableDatabase
        val cv = ContentValues().apply {
            put("tracking_session_id", trackingSessionId)
            put("order_type", orderType)
            put("order_id", orderId)
            put("captain_id", captainId)
            put("location_sequence", locationSequence)
            put("latitude", latitude)
            put("longitude", longitude)
            put("accuracy_meters", accuracyMeters)
            if (speedMps != null) put("speed_mps", speedMps) else putNull("speed_mps")
            if (headingDegrees != null) put("heading_degrees", headingDegrees) else putNull("heading_degrees")
            put("is_buffered", if (isBuffered) 1 else 0)
            put("captured_at_ms", capturedAtMs)
            put("created_at_ms", nowMs)
            put("upload_state", UPLOAD_STATE_UPLOADABLE)
            put("submitted_once", 1)
        }
        return db.insertWithOnConflict("buffered_location_points", null, cv, SQLiteDatabase.CONFLICT_REPLACE) != -1L
    }

    @Synchronized
    fun quarantineRejectedPoints(
        trackingSessionId: String,
        rejections: List<Pair<Long, String>>,
        nowMs: Long = System.currentTimeMillis(),
    ): Int {
        if (rejections.isEmpty()) return 0
        val db = writableDatabase
        var quarantined = 0
        db.beginTransaction()
        try {
            for ((seq, code) in rejections) {
                val cv = ContentValues().apply {
                    put("upload_state", UPLOAD_STATE_QUARANTINED)
                }
                val updated = db.update(
                    "buffered_location_points",
                    cv,
                    "tracking_session_id = ? AND location_sequence = ? AND upload_state <> ?",
                    arrayOf(trackingSessionId, seq.toString(), UPLOAD_STATE_QUARANTINED),
                )
                if (updated > 0) {
                    quarantined += updated
                }
                val diagCv = ContentValues().apply {
                    put("tracking_session_id", trackingSessionId)
                    put("location_sequence", seq)
                    put("code", code)
                    put("recorded_at_ms", nowMs)
                }
                db.insertWithOnConflict(
                    "location_rejection_diagnostics",
                    null,
                    diagCv,
                    SQLiteDatabase.CONFLICT_IGNORE,
                )
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return quarantined
    }

    @Synchronized
    fun markSequencesSubmitted(trackingSessionId: String, sequences: List<Long>): Int {
        if (sequences.isEmpty()) return 0
        val db = writableDatabase
        var updated = 0
        db.beginTransaction()
        try {
            val cv = ContentValues().apply {
                put("submitted_once", 1)
            }
            for (seq in sequences.distinct()) {
                updated += db.update(
                    "buffered_location_points",
                    cv,
                    "tracking_session_id = ? AND location_sequence = ? AND upload_state = ? AND submitted_once = 0",
                    arrayOf(trackingSessionId, seq.toString(), UPLOAD_STATE_UPLOADABLE),
                )
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return updated
    }

    @Synchronized
    fun getSubmittedSequences(trackingSessionId: String): List<Long> {
        val result = mutableListOf<Long>()
        readableDatabase.rawQuery(
            "SELECT location_sequence FROM buffered_location_points WHERE tracking_session_id = ? AND submitted_once = 1 ORDER BY location_sequence ASC",
            arrayOf(trackingSessionId),
        ).use { cursor ->
            while (cursor.moveToNext()) {
                result.add(cursor.getLong(0))
            }
        }
        return result
    }

    @Synchronized
    fun getUploadState(trackingSessionId: String, sequence: Long): String? {
        readableDatabase.rawQuery(
            "SELECT upload_state FROM buffered_location_points WHERE tracking_session_id = ? AND location_sequence = ? LIMIT 1",
            arrayOf(trackingSessionId, sequence.toString()),
        ).use { cursor ->
            return if (cursor.moveToFirst()) cursor.getString(0) else null
        }
    }

    @Synchronized
    fun getRejectionDiagnostics(trackingSessionId: String? = null): List<RejectionDiagnosticRecord> {
        val result = mutableListOf<RejectionDiagnosticRecord>()
        val sql = if (trackingSessionId != null) {
            "SELECT tracking_session_id, location_sequence, code, recorded_at_ms FROM location_rejection_diagnostics WHERE tracking_session_id = ? ORDER BY id ASC"
        } else {
            "SELECT tracking_session_id, location_sequence, code, recorded_at_ms FROM location_rejection_diagnostics ORDER BY id ASC"
        }
        val args = if (trackingSessionId != null) arrayOf(trackingSessionId) else null
        readableDatabase.rawQuery(sql, args).use { cursor ->
            while (cursor.moveToNext()) {
                result.add(
                    RejectionDiagnosticRecord(
                        trackingSessionId = cursor.getString(0),
                        locationSequence = cursor.getLong(1),
                        code = cursor.getString(2),
                        recordedAtMs = cursor.getLong(3),
                    ),
                )
            }
        }
        return result
    }

    /**
     * Immediately persists terminal intent for the order & session(s) without deleting buffered
     * points yet, allowing a bounded 3000ms final flush before purgeTerminalSessionPoints().
     */
    @Synchronized
    fun markOrderTerminalIntent(
        orderType: String,
        orderId: String,
        trackingSessionId: String? = null,
        nowMs: Long = System.currentTimeMillis(),
    ): List<String> {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val cv = ContentValues().apply {
                put("order_type", orderType)
                put("order_id", orderId)
                put("terminal_at_ms", nowMs)
            }
            db.insertWithOnConflict("terminal_orders", null, cv, SQLiteDatabase.CONFLICT_IGNORE)

            val affected = mutableListOf<String>()
            db.rawQuery(
                "SELECT tracking_session_id FROM tracking_sessions WHERE order_type = ? AND order_id = ?",
                arrayOf(orderType, orderId),
            ).use { cursor ->
                while (cursor.moveToNext()) {
                    affected.add(cursor.getString(0))
                }
            }
            if (trackingSessionId != null && !affected.contains(trackingSessionId)) {
                affected.add(trackingSessionId)
            }

            db.execSQL(
                "UPDATE tracking_sessions SET status = ?, pending_reboot_recovery = 0 WHERE order_type = ? AND order_id = ?",
                arrayOf(STATUS_TERMINAL, orderType, orderId),
            )
            if (trackingSessionId != null) {
                db.execSQL(
                    "UPDATE tracking_sessions SET status = ?, pending_reboot_recovery = 0 WHERE tracking_session_id = ?",
                    arrayOf(STATUS_TERMINAL, trackingSessionId),
                )
            }
            db.setTransactionSuccessful()
            return affected
        } finally {
            db.endTransaction()
        }
    }

    @Synchronized
    fun purgeTerminalSessionPoints(
        trackingSessionId: String,
        reason: String = "TERMINAL_PURGE",
        nowMs: Long = System.currentTimeMillis(),
    ): Int {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val purged = db.delete("buffered_location_points", "tracking_session_id = ?", arrayOf(trackingSessionId))
            if (purged > 0) {
                recordDiagnosticInternal(db, trackingSessionId, reason, purged, nowMs)
            }
            db.setTransactionSuccessful()
            return purged
        } finally {
            db.endTransaction()
        }
    }

    @Synchronized
    fun markSessionTerminalAndPurge(trackingSessionId: String, nowMs: Long = System.currentTimeMillis()): Int {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val existing = getSessionByIdInternal(db, trackingSessionId)
            if (existing != null) {
                val cv = ContentValues().apply {
                    put("order_type", existing.orderType)
                    put("order_id", existing.orderId)
                    put("terminal_at_ms", nowMs)
                }
                db.insertWithOnConflict("terminal_orders", null, cv, SQLiteDatabase.CONFLICT_IGNORE)
                db.execSQL(
                    "UPDATE tracking_sessions SET status = ?, pending_reboot_recovery = 0 WHERE order_type = ? AND order_id = ?",
                    arrayOf(STATUS_TERMINAL, existing.orderType, existing.orderId),
                )
            } else {
                db.execSQL(
                    "UPDATE tracking_sessions SET status = ?, pending_reboot_recovery = 0 WHERE tracking_session_id = ?",
                    arrayOf(STATUS_TERMINAL, trackingSessionId),
                )
            }
            val purged = db.delete("buffered_location_points", "tracking_session_id = ?", arrayOf(trackingSessionId))
            if (purged > 0) {
                recordDiagnosticInternal(db, trackingSessionId, "TERMINAL_PURGE", purged, nowMs)
            }
            db.setTransactionSuccessful()
            return purged
        } finally {
            db.endTransaction()
        }
    }

    @Synchronized
    fun countBufferedPoints(trackingSessionId: String? = null): Int {
        val db = readableDatabase
        val sql = if (trackingSessionId != null) {
            "SELECT COUNT(*) FROM buffered_location_points WHERE tracking_session_id = ?"
        } else {
            "SELECT COUNT(*) FROM buffered_location_points"
        }
        val args = if (trackingSessionId != null) arrayOf(trackingSessionId) else null
        return db.rawQuery(sql, args).use { if (it.moveToFirst()) it.getInt(0) else 0 }
    }

    @Synchronized
    fun countUploadablePoints(trackingSessionId: String? = null): Int {
        val db = readableDatabase
        val sql = if (trackingSessionId != null) {
            "SELECT COUNT(*) FROM buffered_location_points WHERE tracking_session_id = ? AND upload_state = ?"
        } else {
            "SELECT COUNT(*) FROM buffered_location_points WHERE upload_state = ?"
        }
        val args = if (trackingSessionId != null) {
            arrayOf(trackingSessionId, UPLOAD_STATE_UPLOADABLE)
        } else {
            arrayOf(UPLOAD_STATE_UPLOADABLE)
        }
        return db.rawQuery(sql, args).use { if (it.moveToFirst()) it.getInt(0) else 0 }
    }

    @Synchronized
    fun countQuarantinedPoints(trackingSessionId: String? = null): Int {
        val db = readableDatabase
        val sql = if (trackingSessionId != null) {
            "SELECT COUNT(*) FROM buffered_location_points WHERE tracking_session_id = ? AND upload_state = ?"
        } else {
            "SELECT COUNT(*) FROM buffered_location_points WHERE upload_state = ?"
        }
        val args = if (trackingSessionId != null) {
            arrayOf(trackingSessionId, UPLOAD_STATE_QUARANTINED)
        } else {
            arrayOf(UPLOAD_STATE_QUARANTINED)
        }
        return db.rawQuery(sql, args).use { if (it.moveToFirst()) it.getInt(0) else 0 }
    }

    @Synchronized
    fun getPendingSessionIds(): List<String> {
        val result = mutableListOf<String>()
        readableDatabase.rawQuery(
            "SELECT DISTINCT tracking_session_id FROM buffered_location_points WHERE upload_state = ?",
            arrayOf(UPLOAD_STATE_UPLOADABLE),
        ).use { cursor ->
            while (cursor.moveToNext()) {
                result.add(cursor.getString(0))
            }
        }
        return result
    }

    @Synchronized
    fun getDiagnosticCount(reason: String): Int {
        return readableDatabase.rawQuery(
            "SELECT COALESCE(SUM(count), 0) FROM buffer_eviction_diagnostics WHERE reason = ?",
            arrayOf(reason),
        ).use { if (it.moveToFirst()) it.getInt(0) else 0 }
    }

    private fun purgeExpiredPointsInternal(db: SQLiteDatabase, nowMs: Long, maxAgeMs: Long): Int {
        val cutoff = nowMs - maxAgeMs
        val deleted = db.delete("buffered_location_points", "captured_at_ms < ?", arrayOf(cutoff.toString()))
        if (deleted > 0) {
            recordDiagnosticInternal(db, null, "EXPIRED_MAX_AGE", deleted, nowMs)
        }
        return deleted
    }

    private fun isOrderTerminalInternal(db: SQLiteDatabase, orderType: String, orderId: String): Boolean {
        db.rawQuery(
            "SELECT 1 FROM terminal_orders WHERE order_type = ? AND order_id = ? LIMIT 1",
            arrayOf(orderType, orderId),
        ).use { cursor ->
            return cursor.moveToFirst()
        }
    }

    private fun getSessionByIdInternal(db: SQLiteDatabase, trackingSessionId: String): TrackingSessionRecord? {
        db.rawQuery(
            """
            SELECT tracking_session_id, order_type, order_id, captain_id, next_sequence,
                   status, interval_ms, pending_reboot_recovery, created_at_ms
            FROM tracking_sessions
            WHERE tracking_session_id = ?
            """.trimIndent(),
            arrayOf(trackingSessionId),
        ).use { cursor ->
            if (!cursor.moveToFirst()) return null
            return readSessionCursor(cursor)
        }
    }

    private fun readSessionCursor(cursor: android.database.Cursor): TrackingSessionRecord {
        return TrackingSessionRecord(
            trackingSessionId = cursor.getString(0),
            orderType = cursor.getString(1),
            orderId = cursor.getString(2),
            captainId = cursor.getString(3),
            nextSequence = cursor.getLong(4),
            status = cursor.getString(5),
            intervalMs = cursor.getLong(6),
            pendingRebootRecovery = cursor.getInt(7) == 1,
            createdAtMs = cursor.getLong(8),
        )
    }

    private fun recordDiagnostic(trackingSessionId: String?, reason: String, count: Int, nowMs: Long) {
        val db = writableDatabase
        recordDiagnosticInternal(db, trackingSessionId, reason, count, nowMs)
    }

    private fun recordDiagnosticInternal(
        db: SQLiteDatabase,
        trackingSessionId: String?,
        reason: String,
        count: Int,
        nowMs: Long,
    ) {
        val cv = ContentValues().apply {
            if (trackingSessionId != null) put("tracking_session_id", trackingSessionId) else putNull("tracking_session_id")
            put("reason", reason)
            put("count", count)
            put("recorded_at_ms", nowMs)
        }
        db.insert("buffer_eviction_diagnostics", null, cv)
    }
}
