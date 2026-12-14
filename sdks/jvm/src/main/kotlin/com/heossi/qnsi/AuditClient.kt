package com.heossi.qnsi

import com.heossi.qnsi.internal.Internal
import com.heossi.qnsi.internal.RequestOptions
import com.heossi.qnsi.internal.batchBody
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

private const val PREFIX = "/proxy/audit/v1"

/** An audit event. `payload` is an arbitrary JSON object. */
@Serializable
public data class LogEventRequest @JvmOverloads constructor(
    public val eventType: String,
    public val payload: JsonObject,
    public val tags: List<String>? = null,
)

/** Immutable, hash-chained audit log. Wraps audit-service `/audit/v1`. */
public class AuditClient internal constructor(private val transport: Internal) {
    @JvmOverloads
    public fun logEvent(req: LogEventRequest, idempotencyKey: String? = null): JsonObject =
        transport.requestJson(
            "POST", "$PREFIX/events",
            transport.json.encodeToString(LogEventRequest.serializer(), req),
            RequestOptions(idempotencyKey = idempotencyKey),
        )

    @JvmOverloads
    public fun ingestEvents(events: List<LogEventRequest>, idempotencyKey: String? = null): JsonObject =
        transport.requestJson(
            "POST", "$PREFIX/events/batch",
            batchBody("events", transport.json.encodeToJsonElement(ListSerializer(LogEventRequest.serializer()), events)),
            RequestOptions(idempotencyKey = idempotencyKey),
        )

    @JvmOverloads
    public fun listEvents(query: Map<String, String?> = emptyMap()): JsonObject =
        transport.requestJson("GET", "$PREFIX/events", null, RequestOptions(query = query))
}
