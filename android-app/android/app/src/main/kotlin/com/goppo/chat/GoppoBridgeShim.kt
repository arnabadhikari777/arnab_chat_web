package com.goppo.chat

import android.webkit.WebView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.getcapacitor.Bridge
import com.getcapacitor.Logger

/**
 * Makes official Capacitor.Plugins.GoppoNative / GoppoLocal proxies available to the page.
 *
 * Capacitor already injects a legacy Plugins map via JSExport for the local origin. This additionally
 * injects @capacitor/core + registerPlugin for both the local origin and the remote website origin.
 *
 * If DOCUMENT_START_SCRIPT is unavailable, [injectNow] can still evaluate the script after a page load.
 */
object GoppoBridgeShim {
    private const val ASSET = "goppo-bridge.js"

    @Volatile
    private var cachedScript: String? = null

    @Volatile
    var documentStartSupported: Boolean = false
        private set

    @Volatile
    var installError: String? = null
        private set

    private fun script(bridge: Bridge): String? {
        cachedScript?.let { return it }
        return try {
            bridge.context.assets.open(ASSET).bufferedReader().use { it.readText() }.also { cachedScript = it }
        } catch (e: Exception) {
            installError = "asset-read: ${e.message}"
            Logger.error("Goppo: could not read $ASSET", e)
            null
        }
    }

    /** @return true if DocumentStartScript was registered (caller should restart first navigation). */
    fun install(bridge: Bridge): Boolean {
        val policy = GoppoRuntime.ensureConfigured(bridge.context)
        if (policy == null) {
            installError = "no-policy"
            Logger.warn("Goppo: bridge shim skipped — UrlPolicy not configured")
            return false
        }
        val js = script(bridge) ?: return false
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            documentStartSupported = false
            installError = "no-document-start-script"
            Logger.warn("Goppo: WebView lacks DOCUMENT_START_SCRIPT; will inject on page finish")
            return false
        }
        documentStartSupported = true
        return try {
            val origins = setOf(policy.appOriginString, policy.localOriginString)
            WebViewCompat.addDocumentStartJavaScript(bridge.webView, js, origins)
            Logger.info("Goppo: document-start bridge registered for $origins")
            true
        } catch (e: Exception) {
            installError = "addDocumentStart: ${e.message}"
            Logger.error("Goppo: could not inject the native bridge script", e)
            false
        }
    }

    /**
     * Fallback: evaluate the bridge script in the current page.
     * Safe to call multiple times; the register IIFE is idempotent.
     */
    fun injectNow(webView: WebView?, bridge: Bridge?) {
        if (webView == null || bridge == null) return
        val js = script(bridge) ?: return
        try {
            webView.evaluateJavascript(js) { result ->
                Logger.info("Goppo: fallback bridge inject result=$result supportedDS=$documentStartSupported err=$installError")
            }
        } catch (e: Exception) {
            Logger.error("Goppo: fallback bridge inject failed", e)
        }
    }
}
