package com.stoqwise.app

import java.net.URI
import java.util.Locale

internal object StoqwiseUrlHelper {

    private const val PRODUCTION_HOST = "stoqwise.ai.studio"
    private const val PRODUCTION_WWW_HOST = "www.stoqwise.ai.studio"

    fun extractHost(url: String?): String {
        if (url.isNullOrBlank()) return ""
        return try {
            URI(url.trim()).host.orEmpty().lowercase(Locale.US)
        } catch (_: Exception) {
            ""
        }
    }

    fun isInternalStoqwiseHost(host: String?, baseUrl: String): Boolean {
        if (host.isNullOrBlank()) return false
        val normalizedHost = host.trim().lowercase(Locale.US)
        val allowedHost = extractHost(baseUrl)

        if (allowedHost.isNotEmpty()) {
            if (normalizedHost == allowedHost) return true
            if (!allowedHost.startsWith("www.") && normalizedHost == "www.$allowedHost") return true
        }

        return normalizedHost == PRODUCTION_HOST || normalizedHost == PRODUCTION_WWW_HOST
    }

    fun resolveLaunchUrl(
        intentScheme: String?,
        intentHost: String?,
        intentFullUrl: String?,
        baseUrl: String
    ): String {
        val scheme = intentScheme?.trim()?.lowercase(Locale.US).orEmpty()
        if (
            scheme == "https" &&
            !intentFullUrl.isNullOrBlank() &&
            isInternalStoqwiseHost(intentHost, baseUrl)
        ) {
            return intentFullUrl
        }
        return baseUrl
    }

    fun isMainFrameHttpFailure(statusCode: Int): Boolean {
        return statusCode == 404 || statusCode >= 500
    }

    fun shouldHandleAsDirectApkDownload(path: String?): Boolean {
        if (path.isNullOrBlank()) return false
        val lower = path.lowercase(Locale.US)
        return lower.endsWith(".apk")
    }
}
