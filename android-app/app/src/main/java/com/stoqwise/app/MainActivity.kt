package com.stoqwise.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Message
import android.provider.MediaStore
import android.util.Base64
import android.view.View
import android.webkit.CookieManager
import android.webkit.DownloadListener
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ServiceWorkerController
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import com.stoqwise.app.databinding.ActivityMainBinding
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var connectivityManager: ConnectivityManager

    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraPhotoUri: Uri? = null
    private var pendingFileChooserParams: WebChromeClient.FileChooserParams? = null
    private var pendingVideoPermissionRequest: PermissionRequest? = null
    private var cameraPermissionAttempted = false
    private var swipeRefreshLocked = false
    private var hasMainFrameError = false
    private var lastMainFrameFailed = false
    private var hasLoadedAppContent = false
    private var triedOfflineCacheFallback = false
    private var isInitialPageLoad = true
    private var lastLoadedUrl: String = BuildConfig.STOQWISE_BASE_URL

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ -> }

    private val videoPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val pending = pendingVideoPermissionRequest
            pendingVideoPermissionRequest = null
            if (pending != null) {
                runCatching {
                    if (granted) {
                        pending.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                    } else {
                        pending.deny()
                    }
                }
            }
        }

    private val cameraPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ ->
            val callback = filePathCallback
            val params = pendingFileChooserParams
            pendingFileChooserParams = null
            if (callback != null) {
                launchFileChooserInternal(callback, params)
            }
        }

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = filePathCallback
            filePathCallback = null
            if (callback == null) return@registerForActivityResult

            if (result.resultCode != RESULT_OK) {
                pendingCameraPhotoUri = null
                callback.onReceiveValue(null)
                return@registerForActivityResult
            }

            val data = result.data
            val clipData = data?.clipData
            val uris = when {
                clipData != null && clipData.itemCount > 0 -> {
                    Array(clipData.itemCount) { index -> clipData.getItemAt(index).uri }
                }
                data?.data != null -> arrayOf(data.data!!)
                pendingCameraPhotoUri != null -> arrayOf(pendingCameraPhotoUri!!)
                else -> null
            }
            pendingCameraPhotoUri = null
            callback.onReceiveValue(uris)
        }

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            runOnUiThread {
                updateWebViewCacheMode(forceOfflineCache = false)
                if (hasMainFrameError) {
                    reloadCurrentPage()
                }
            }
        }

        override fun onLost(network: Network) {
            runOnUiThread {
                updateWebViewCacheMode(forceOfflineCache = true)
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)

        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        registerConnectivityMonitor()
        requestNotificationPermissionIfNeeded()

        configureCookies()
        configureWebView()
        configureBackNavigation()

        binding.swipeRefresh.setColorSchemeResources(R.color.stoq_royal, R.color.stoq_orange)
        binding.swipeRefresh.setOnRefreshListener {
            reloadCurrentPage()
        }
        binding.swipeRefresh.setOnChildScrollUpCallback { _, _ ->
            swipeRefreshLocked || binding.webView.scrollY > 0 || binding.webView.canScrollVertically(-1)
        }

        binding.headerLogo.setOnClickListener {
            loadHomePage()
        }

        binding.headerHomeButton.setOnClickListener {
            loadHomePage()
        }

        binding.headerRefreshButton.setOnClickListener {
            reloadCurrentPage()
        }

        binding.retryButton.setOnClickListener {
            reloadCurrentPage()
        }

        binding.homeButton.setOnClickListener {
            loadHomePage()
        }

        val initialUrl = resolveLaunchUrl(intent)
        if (savedInstanceState != null) {
            isInitialPageLoad = false
            binding.initialLoadingOverlay.visibility = View.GONE
            updateWebViewCacheMode()
            binding.webView.restoreState(savedInstanceState)
        } else {
            lastLoadedUrl = initialUrl
            isInitialPageLoad = true
            triedOfflineCacheFallback = false
            updateWebViewCacheMode()
            binding.initialLoadingOverlay.visibility = View.VISIBLE
            binding.webView.loadUrl(initialUrl)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val target = resolveLaunchUrl(intent)
        if (target.isNotBlank()) {
            lastLoadedUrl = target
            hasMainFrameError = false
            binding.offlineOverlay.visibility = View.GONE
            binding.webView.loadUrl(target)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        binding.webView.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        runCatching { pendingVideoPermissionRequest?.deny() }
        pendingVideoPermissionRequest = null
        runCatching { connectivityManager.unregisterNetworkCallback(networkCallback) }
        CookieManager.getInstance().flush()
        binding.webView.destroy()
        super.onDestroy()
    }

    private fun resolveLaunchUrl(launchIntent: Intent?): String {
        val dataUri = launchIntent?.data
        return StoqwiseUrlHelper.resolveLaunchUrl(
            intentScheme = dataUri?.scheme,
            intentHost = dataUri?.host,
            intentFullUrl = dataUri?.toString(),
            baseUrl = BuildConfig.STOQWISE_BASE_URL
        )
    }

    private fun configureCookies() {
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(binding.webView, true)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        val webView = binding.webView
        val settings = webView.settings

        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.javaScriptCanOpenWindowsAutomatically = true
        settings.setSupportMultipleWindows(true)
        settings.allowFileAccess = false
        settings.allowContentAccess = true
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.loadWithOverviewMode = true
        settings.useWideViewPort = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.cacheMode = if (isNetworkConnected()) {
            WebSettings.LOAD_DEFAULT
        } else {
            WebSettings.LOAD_CACHE_ELSE_NETWORK
        }
        settings.userAgentString = "${settings.userAgentString} StoqwiseAndroid/${BuildConfig.VERSION_NAME}"

        runCatching {
            val swController = ServiceWorkerController.getInstance()
            swController.serviceWorkerWebSettings.apply {
                allowContentAccess = true
                cacheMode = WebSettings.LOAD_DEFAULT
            }
        }

        webView.addJavascriptInterface(BlobDownloadBridge(), "StoqwiseAndroidDownloader")
        webView.addJavascriptInterface(UiBridge(), "StoqwiseAndroidUi")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase(Locale.US).orEmpty()

                if (scheme == "tel" || scheme == "mailto" || scheme == "sms" || scheme == "whatsapp") {
                    launchExternalIntent(Intent(Intent.ACTION_VIEW, uri))
                    return true
                }

                if (scheme == "https" && isInternalStoqwiseHost(uri.host)) {
                    if (StoqwiseUrlHelper.shouldHandleAsDirectApkDownload(uri.path)) {
                        enqueueApkOrFileDownload(uri.toString(), null, "application/vnd.android.package-archive")
                        return true
                    }
                    return false
                }

                if (scheme == "https" || scheme == "http") {
                    openInCustomTab(uri)
                    return true
                }

                return true
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                if (!url.isNullOrBlank() && !url.startsWith("about:")) {
                    lastLoadedUrl = url
                }
                swipeRefreshLocked = false
                binding.swipeRefresh.isEnabled = true
                hasMainFrameError = false
                lastMainFrameFailed = false
                binding.offlineOverlay.visibility = View.GONE
            }

            override fun onPageCommitVisible(view: WebView?, url: String?) {
                super.onPageCommitVisible(view, url)
                if (!hasMainFrameError && !lastMainFrameFailed && !url.isNullOrBlank() && !url.startsWith("about:")) {
                    hasLoadedAppContent = true
                    triedOfflineCacheFallback = false
                    isInitialPageLoad = false
                    binding.initialLoadingOverlay.visibility = View.GONE
                    binding.offlineOverlay.visibility = View.GONE
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (!hasMainFrameError && !lastMainFrameFailed && !url.isNullOrBlank() && !url.startsWith("about:")) {
                    hasLoadedAppContent = true
                    triedOfflineCacheFallback = false
                    binding.offlineOverlay.visibility = View.GONE
                }
                isInitialPageLoad = false
                binding.initialLoadingOverlay.visibility = View.GONE
                binding.swipeRefresh.isRefreshing = false
                binding.progressBar.visibility = View.GONE
                updateWebViewCacheMode()
                CookieManager.getInstance().flush()
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame != true) return
                val errorDesc = error?.description?.toString().orEmpty()
                if (error?.errorCode == ERROR_UNKNOWN && errorDesc.contains("ERR_ABORTED", ignoreCase = true)) {
                    return
                }
                lastMainFrameFailed = true

                // When offline, try pulling the cached web app before showing any error overlay.
                if (!isNetworkConnected()) {
                    if (!hasLoadedAppContent && !triedOfflineCacheFallback) {
                        triedOfflineCacheFallback = true
                        hasMainFrameError = false
                        binding.webView.settings.cacheMode = WebSettings.LOAD_CACHE_ONLY
                        val target = lastLoadedUrl.ifBlank { BuildConfig.STOQWISE_BASE_URL }
                        binding.webView.loadUrl(target)
                        return
                    }
                    if (hasLoadedAppContent) {
                        hasMainFrameError = false
                        isInitialPageLoad = false
                        binding.initialLoadingOverlay.visibility = View.GONE
                        binding.offlineOverlay.visibility = View.GONE
                        binding.swipeRefresh.isRefreshing = false
                        binding.progressBar.visibility = View.GONE
                        updateWebViewCacheMode(forceOfflineCache = true)
                        Toast.makeText(
                            this@MainActivity,
                            getString(R.string.offline_cached_toast),
                            Toast.LENGTH_SHORT
                        ).show()
                        return
                    }
                }

                hasMainFrameError = true
                isInitialPageLoad = false
                binding.initialLoadingOverlay.visibility = View.GONE
                binding.swipeRefresh.isRefreshing = false
                binding.progressBar.visibility = View.GONE
                if (isNetworkConnected()) {
                    showErrorOverlay(
                        title = getString(R.string.connection_error_title),
                        message = getString(R.string.connection_error_subtitle)
                    )
                } else {
                    showErrorOverlay(
                        title = getString(R.string.offline_title),
                        message = getString(R.string.offline_subtitle)
                    )
                }
            }

            override fun onReceivedHttpError(
                view: WebView?,
                request: WebResourceRequest?,
                errorResponse: WebResourceResponse?
            ) {
                super.onReceivedHttpError(view, request, errorResponse)
                if (request?.isForMainFrame != true || errorResponse == null) return
                val statusCode = errorResponse.statusCode
                if (!StoqwiseUrlHelper.isMainFrameHttpFailure(statusCode)) return
                hasMainFrameError = true
                isInitialPageLoad = false
                binding.initialLoadingOverlay.visibility = View.GONE
                binding.swipeRefresh.isRefreshing = false
                binding.progressBar.visibility = View.GONE
                showErrorOverlay(
                    title = getString(R.string.connection_error_title),
                    message = getString(R.string.server_error_subtitle, statusCode)
                )
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                super.onProgressChanged(view, newProgress)
                if (newProgress in 1..99) {
                    binding.progressBar.visibility = View.VISIBLE
                    binding.progressBar.progress = newProgress
                } else {
                    binding.progressBar.visibility = View.GONE
                }
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                val href = view?.hitTestResult?.extra
                if (!href.isNullOrBlank()) {
                    handleTargetBlankUri(Uri.parse(href))
                    return false
                }
                val tempWebView = WebView(this@MainActivity).apply {
                    settings.javaScriptEnabled = true
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(
                            popupView: WebView?,
                            popupRequest: WebResourceRequest?
                        ): Boolean {
                            popupRequest?.url?.let { handleTargetBlankUri(it) }
                            destroy()
                            return true
                        }
                    }
                }
                val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                transport.webView = tempWebView
                resultMsg.sendToTarget()
                return true
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                request?.let { permRequest ->
                    if (permRequest.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                        if (ContextCompat.checkSelfPermission(
                                this@MainActivity,
                                Manifest.permission.CAMERA
                            ) == PackageManager.PERMISSION_GRANTED
                        ) {
                            permRequest.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                        } else {
                            runCatching { pendingVideoPermissionRequest?.deny() }
                            pendingVideoPermissionRequest = permRequest
                            videoPermissionLauncher.launch(Manifest.permission.CAMERA)
                        }
                    } else {
                        permRequest.deny()
                    }
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback
                this@MainActivity.pendingFileChooserParams = null

                val acceptTypes = fileChooserParams?.acceptTypes?.joinToString(",")?.lowercase(Locale.US).orEmpty()
                val wantsImageOrAny =
                    acceptTypes.isBlank() ||
                        acceptTypes.contains("image") ||
                        acceptTypes.contains("*/*") ||
                        fileChooserParams?.isCaptureEnabled == true

                val hasCameraPerm = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.CAMERA
                ) == PackageManager.PERMISSION_GRANTED

                if (!hasCameraPerm && wantsImageOrAny && !cameraPermissionAttempted) {
                    cameraPermissionAttempted = true
                    pendingFileChooserParams = fileChooserParams
                    cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    return true
                }

                return launchFileChooserInternal(filePathCallback, fileChooserParams)
            }
        }

        webView.setDownloadListener(DownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            when {
                url.startsWith("data:", ignoreCase = true) -> saveDataUrlDownload(url, contentDisposition, mimeType)
                url.startsWith("blob:", ignoreCase = true) -> {
                    val filename = URLUtil.guessFileName(url, contentDisposition, mimeType)
                    val safeFile = filename.replace("'", "")
                    val safeMime = (mimeType ?: "application/octet-stream").replace("'", "")
                    val js = """
                        (async function() {
                          try {
                            const resp = await fetch('$url');
                            const blob = await resp.blob();
                            const reader = new FileReader();
                            reader.onloadend = function() {
                              if (typeof reader.result === 'string') {
                                window.StoqwiseAndroidDownloader.saveBase64(reader.result, '$safeFile', '$safeMime');
                              }
                            };
                            reader.readAsDataURL(blob);
                          } catch (e) {}
                        })();
                    """.trimIndent()
                    webView.evaluateJavascript(js, null)
                }
                else -> enqueueApkOrFileDownload(url, contentDisposition, mimeType, userAgent)
            }
        })
    }

    private fun configureBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (binding.offlineOverlay.visibility == View.VISIBLE) {
                    finish()
                } else if (binding.webView.canGoBack()) {
                    binding.webView.goBack()
                } else {
                    finish()
                }
            }
        })
    }

    private fun updateWebViewCacheMode(forceOfflineCache: Boolean = false) {
        val mode = if (forceOfflineCache || !isNetworkConnected()) {
            WebSettings.LOAD_CACHE_ELSE_NETWORK
        } else {
            WebSettings.LOAD_DEFAULT
        }
        binding.webView.settings.cacheMode = mode
    }

    private fun reloadCurrentPage() {
        updateWebViewCacheMode()
        if (!isNetworkConnected() && hasLoadedAppContent) {
            binding.swipeRefresh.isRefreshing = false
            binding.progressBar.visibility = View.GONE
            Toast.makeText(this, getString(R.string.offline_cached_toast), Toast.LENGTH_SHORT).show()
            return
        }
        hasMainFrameError = false
        triedOfflineCacheFallback = false
        binding.offlineOverlay.visibility = View.GONE
        binding.progressBar.visibility = View.VISIBLE
        if (isInitialPageLoad) {
            binding.initialLoadingOverlay.visibility = View.VISIBLE
        }
        val current = binding.webView.url
        if (current.isNullOrBlank() || current.startsWith("about:")) {
            binding.webView.loadUrl(lastLoadedUrl.ifBlank { BuildConfig.STOQWISE_BASE_URL })
        } else {
            binding.webView.reload()
        }
    }

    private fun loadHomePage() {
        updateWebViewCacheMode()
        hasMainFrameError = false
        triedOfflineCacheFallback = false
        lastLoadedUrl = BuildConfig.STOQWISE_BASE_URL
        binding.offlineOverlay.visibility = View.GONE
        if (!hasLoadedAppContent) {
            isInitialPageLoad = true
            binding.initialLoadingOverlay.visibility = View.VISIBLE
        }
        binding.progressBar.visibility = View.VISIBLE
        binding.webView.loadUrl(BuildConfig.STOQWISE_BASE_URL)
    }

    private fun showErrorOverlay(title: String, message: String) {
        binding.offlineTitle.text = title
        binding.offlineMessage.text = message
        binding.offlineOverlay.visibility = View.VISIBLE
    }

    private fun isInternalStoqwiseHost(host: String?): Boolean {
        return StoqwiseUrlHelper.isInternalStoqwiseHost(host, BuildConfig.STOQWISE_BASE_URL)
    }

    private fun handleTargetBlankUri(uri: Uri) {
        val scheme = uri.scheme?.lowercase(Locale.US).orEmpty()
        if (scheme == "https" && isInternalStoqwiseHost(uri.host)) {
            if (StoqwiseUrlHelper.shouldHandleAsDirectApkDownload(uri.path)) {
                enqueueApkOrFileDownload(uri.toString(), null, "application/vnd.android.package-archive")
            } else {
                binding.webView.loadUrl(uri.toString())
            }
        } else {
            openInCustomTab(uri)
        }
    }

    private fun openInCustomTab(uri: Uri) {
        try {
            val customTabsIntent = CustomTabsIntent.Builder()
                .setShowTitle(true)
                .build()
            customTabsIntent.launchUrl(this, uri)
        } catch (_: Exception) {
            launchExternalIntent(Intent(Intent.ACTION_VIEW, uri))
        }
    }

    private fun launchExternalIntent(intent: Intent) {
        try {
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "No app installed to handle this action.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun createCameraCaptureIntent(): Intent? {
        return try {
            val timestamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date())
            val imageFile = File.createTempFile("STOQWISE_${timestamp}_", ".jpg", cacheDir)
            val uri = FileProvider.getUriForFile(this, "${BuildConfig.APPLICATION_ID}.fileprovider", imageFile)
            pendingCameraPhotoUri = uri
            Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                putExtra(MediaStore.EXTRA_OUTPUT, uri)
                addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            }
        } catch (_: Exception) {
            pendingCameraPhotoUri = null
            null
        }
    }

    private fun enqueueApkOrFileDownload(
        url: String,
        contentDisposition: String?,
        mimeType: String?,
        userAgent: String? = null
    ) {
        try {
            val fileName = URLUtil.guessFileName(url, contentDisposition, mimeType)
            val request = DownloadManager.Request(Uri.parse(url)).apply {
                setTitle(fileName)
                setDescription("Downloading from STOQWISE")
                if (!mimeType.isNullOrBlank()) setMimeType(mimeType)
                val cookies = CookieManager.getInstance().getCookie(url)
                if (!cookies.isNullOrBlank()) addRequestHeader("Cookie", cookies)
                if (!userAgent.isNullOrBlank()) addRequestHeader("User-Agent", userAgent)
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
            }
            val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            dm.enqueue(request)
            Toast.makeText(this, "Downloading $fileName...", Toast.LENGTH_SHORT).show()
        } catch (_: Exception) {
            openInCustomTab(Uri.parse(url))
        }
    }

    private fun saveDataUrlDownload(dataUrl: String, contentDisposition: String?, mimeType: String?) {
        val commaIndex = dataUrl.indexOf(',')
        if (commaIndex <= 0) return
        val fileName = URLUtil.guessFileName(dataUrl, contentDisposition, mimeType)
        val payload = dataUrl.substring(commaIndex + 1)
        val isBase64 = dataUrl.substring(0, commaIndex).contains(";base64", ignoreCase = true)
        try {
            val bytes = if (isBase64) Base64.decode(payload, Base64.DEFAULT) else payload.toByteArray()
            val dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: cacheDir
            val outFile = File(dir, fileName)
            FileOutputStream(outFile).use { it.write(bytes) }
            val uri = FileProvider.getUriForFile(this, "${BuildConfig.APPLICATION_ID}.fileprovider", outFile)
            val openIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mimeType ?: "*/*")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            Toast.makeText(this, "Saved $fileName", Toast.LENGTH_SHORT).show()
            runCatching { startActivity(Intent.createChooser(openIntent, "Open $fileName")) }
        } catch (_: Exception) {
            Toast.makeText(this, "Unable to save exported file.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun registerConnectivityMonitor() {
        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        runCatching { connectivityManager.registerNetworkCallback(request, networkCallback) }
    }

    private fun isNetworkConnected(): Boolean {
        val active = connectivityManager.activeNetwork ?: return false
        val caps = connectivityManager.getNetworkCapabilities(active) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.POST_NOTIFICATIONS
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    private fun launchFileChooserInternal(
        callback: ValueCallback<Array<Uri>>?,
        fileChooserParams: WebChromeClient.FileChooserParams?
    ): Boolean {
        val acceptTypes = fileChooserParams?.acceptTypes?.joinToString(",")?.lowercase(Locale.US) ?: "*/*"
        val allowMultiple = fileChooserParams?.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
        val isCapture = fileChooserParams?.isCaptureEnabled == true
        val hasCameraPerm = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED

        if (isCapture && hasCameraPerm) {
            val captureIntent = createCameraCaptureIntent()
            if (captureIntent != null && captureIntent.resolveActivity(packageManager) != null) {
                return try {
                    fileChooserLauncher.launch(captureIntent)
                    true
                } catch (_: ActivityNotFoundException) {
                    pendingCameraPhotoUri = null
                    launchChooserFallback(acceptTypes, allowMultiple, includeCamera = false, callback = callback)
                }
            }
        }

        return launchChooserFallback(acceptTypes, allowMultiple, includeCamera = hasCameraPerm, callback = callback)
    }

    private fun launchChooserFallback(
        acceptTypes: String,
        allowMultiple: Boolean,
        includeCamera: Boolean,
        callback: ValueCallback<Array<Uri>>?
    ): Boolean {
        val contentIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = if (acceptTypes.isBlank() || acceptTypes == "*/*") "*/*" else "image/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
        }

        val extraIntents = mutableListOf<Intent>()
        if (includeCamera) {
            createCameraCaptureIntent()?.let { extraIntents.add(it) }
        }

        val chooser = Intent(Intent.ACTION_CHOOSER).apply {
            putExtra(Intent.EXTRA_INTENT, contentIntent)
            putExtra(Intent.EXTRA_TITLE, "Select file or photo")
            if (extraIntents.isNotEmpty()) {
                putExtra(Intent.EXTRA_INITIAL_INTENTS, extraIntents.toTypedArray())
            }
        }

        return try {
            fileChooserLauncher.launch(chooser)
            true
        } catch (_: ActivityNotFoundException) {
            pendingCameraPhotoUri = null
            callback?.onReceiveValue(null)
            this.filePathCallback = null
            Toast.makeText(this, "No file picker available.", Toast.LENGTH_SHORT).show()
            false
        }
    }

    inner class BlobDownloadBridge {
        @JavascriptInterface
        fun saveBase64(dataUrl: String, fileName: String, mimeType: String) {
            runOnUiThread {
                saveDataUrlDownload(dataUrl, "attachment; filename=\"$fileName\"", mimeType)
            }
        }
    }

    inner class UiBridge {
        @JavascriptInterface
        fun setSwipeRefreshLocked(locked: Boolean) {
            runOnUiThread {
                swipeRefreshLocked = locked
                binding.swipeRefresh.isEnabled = !locked
                if (locked) {
                    binding.swipeRefresh.isRefreshing = false
                }
            }
        }
    }
}
