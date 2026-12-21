package online.senseimarket.collector

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs
import kotlin.math.round

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var status: TextView
    private lateinit var tokenInput: EditText
    private val http = OkHttpClient.Builder()
        .callTimeout(12, TimeUnit.SECONDS)
        .build()
    private val pending = mutableListOf<JSONObject>()
    private val sentCount = AtomicInteger(0)
    private val frameCount = AtomicInteger(0)
    private val updateStreamCount = AtomicInteger(0)
    private val updateAssetsCount = AtomicInteger(0)
    private val historyFastCount = AtomicInteger(0)
    @Volatile private var lastMarketPayloadPreview = "нет"
    private val parsedEventCount = AtomicInteger(0)
    @Volatile private var lastEventName = "нет"
    private val socketCount = AtomicInteger(0)
    private val messageCount = AtomicInteger(0)
    private val tickCandidates = AtomicInteger(0)
    private val missingSymbolCandidates = AtomicInteger(0)
    private val invalidTimeCandidates = AtomicInteger(0)
    private val staleTimeCandidates = AtomicInteger(0)
    private val invalidPriceCandidates = AtomicInteger(0)
    private val binaryFrameCount = AtomicInteger(0)
    private val streamBinaryCount = AtomicInteger(0)
    private val chaforBinaryCount = AtomicInteger(0)
    private val unmappedBinaryCount = AtomicInteger(0)
    @Volatile private var lastBinaryLength = 0
    @Volatile private var lastBinaryHex = "нет"
    @Volatile private var lastBinaryHeader = "нет"
    @Volatile private var lastBinaryTextPreview = "нет"
    private val binaryAssetEventCount = AtomicInteger(0)
    @Volatile private var lastPayloadShape = "нет"
    @Volatile private var lastDiagnostic = "ожидание"
    @Volatile private var documentStartSupported = false
    private val assetNames = mutableMapOf<Int, String>()
    private var lastUploadAt = 0L
    private var lastTickAt = 0L
    @Volatile private var lastSourceTimestampMs = 0L
    @Volatile private var brokerClockOffsetSeconds = 0L
    @Volatile private var lastLiveClockObservation = 0L
    private val brokerClockSamples = mutableListOf<Long>()

    private val workerBase = "https://sensei-market.ivanrayspocket.workers.dev"
    private val mediaType = "application/json; charset=utf-8".toMediaType()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        buildUi()
        ContextCompat.startForegroundService(this, Intent(this, CollectorService::class.java))

        webView = WebView(this)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.databaseEnabled = true
        webView.settings.mediaPlaybackRequiresUserGesture = true
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                status.text = "Загружается терминал: ${url.substringBefore('?')} · проверяю WebSocket-перехват."
            }
            override fun onPageFinished(view: WebView, url: String) {
                renderDiagnostics("страница загружена")
            }
            override fun onReceivedError(view: WebView, request: android.webkit.WebResourceRequest, error: android.webkit.WebResourceError) {
                if (request.isForMainFrame) {
                    status.text = "Ошибка загрузки Pocket Option: ${error.description}"
                }
            }
        }
        webView.addJavascriptInterface(MarketBridge(), "SenseiNative")
        documentStartSupported = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        if (documentStartSupported) {
            WebViewCompat.addDocumentStartJavaScript(webView, BRIDGE_SCRIPT, setOf(
                "https://pocketoption.com",
                "https://*.pocketoption.com",
                "https://po.trade",
                "https://*.po.trade"
            ))
            lastDiagnostic = "скрипт перехвата зарегистрирован"
        } else {
            lastDiagnostic = "DOCUMENT_START_SCRIPT недоступен в Android System WebView"
            status.text = "Нужна более новая версия Android System WebView."
        }
        root.addView(webView, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f
        ))
        webView.loadUrl("https://pocketoption.com")
    }

    private lateinit var root: LinearLayout

    private fun buildUi() {
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(13, 18, 30))
            setPadding(12, 12, 12, 8)
        }
        status = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 14f
            text = "Запуск SENSEI Collector…"
            setPadding(4, 8, 4, 8)
        }
        tokenInput = EditText(this).apply {
            hint = "COLLECTOR_INGEST_TOKEN из Cloudflare"
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
            setSingleLine(true)
            setTextColor(Color.WHITE)
            setHintTextColor(Color.LTGRAY)
            setBackgroundColor(Color.rgb(30, 39, 56))
        }
        val controls = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val apply = Button(this).apply {
            text = "Подключить поток"
            setOnClickListener {
                if (tokenInput.text.isNullOrBlank()) {
                    status.text = "Вставьте COLLECTOR_INGEST_TOKEN из Cloudflare. Он остаётся только в памяти приложения."
                } else {
                    renderDiagnostics("ключ принят; ожидаю события Pocket Option")
                    flushIfReady()
                }
            }
        }
        controls.addView(apply, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val share = Button(this).apply {
            text = "Отправить отчёт"
            setOnClickListener { shareDiagnostics() }
        }
        controls.addView(share, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(status)
        root.addView(tokenInput)
        root.addView(controls)
        setContentView(root)
    }

    private fun shareDiagnostics() {
        val symbols = synchronized(assetNames) {
            assetNames.entries.sortedBy { it.key }.take(80)
                .joinToString("\n") { "${it.key} = ${it.value}" }
        }
        val report = buildString {
            appendLine("SENSEI COLLECTOR DIAGNOSTICS")
            val diagnosticNow = System.currentTimeMillis()
            appendLine("Время: ${java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss", java.util.Locale.US).format(java.util.Date(diagnosticNow))}")
            appendLine("Android epoch ms: $diagnosticNow")
            appendLine("Последняя метка тика ms: $lastSourceTimestampMs")
            appendLine("Разница Android-тик ms: ${if (lastSourceTimestampMs > 0L) diagnosticNow - lastSourceTimestampMs else "нет"}")
            appendLine("Смещение часов Pocket Option, сек: $brokerClockOffsetSeconds")
            appendLine("Последнее состояние: $lastDiagnostic")
            appendLine("Document start: $documentStartSupported")
            appendLine("WebSocket: ${socketCount.get()}")
            appendLine("Сообщений WS: ${messageCount.get()}")
            appendLine("Socket.IO событий: ${parsedEventCount.get()}")
            appendLine("Последнее событие: $lastEventName")
            appendLine("Рыночных кадров: ${frameCount.get()}")
            appendLine("updateStream: ${updateStreamCount.get()}")
            appendLine("updateAssets: ${updateAssetsCount.get()}")
            appendLine("updateHistoryNewFast: ${historyFastCount.get()}")
            appendLine("Последний рыночный payload (до 700 символов): $lastMarketPayloadPreview")
            appendLine("Бинарных кадров: ${binaryFrameCount.get()}")
            appendLine("Stream frames: ${streamBinaryCount.get()}")
            appendLine("Chafor frames: ${chaforBinaryCount.get()}")
            appendLine("Неизвестный asset ID: ${unmappedBinaryCount.get()}")
            appendLine("Последний размер бинарного пакета: $lastBinaryLength")
            appendLine("Первые 38 байт (HEX): $lastBinaryHex")
            appendLine("Заголовок binary Socket.IO: $lastBinaryHeader")
            appendLine("Бинарных событий updateAssets: ${binaryAssetEventCount.get()}")
            appendLine("Текст бинарного вложения: $lastBinaryTextPreview")
            appendLine("Активов сопоставлено: ${assetNames.size}")
            appendLine("Кандидатов тиков: ${tickCandidates.get()}")
            appendLine("Без символа: ${missingSymbolCandidates.get()}")
            appendLine("Неверное время: ${invalidTimeCandidates.get()}")
            appendLine("Устаревшее время: ${staleTimeCandidates.get()}")
            appendLine("Неверная цена: ${invalidPriceCandidates.get()}")
            appendLine("Отправлено тиков: ${sentCount.get()}")
            appendLine("Очередь: ${synchronized(pending) { pending.size }}")
            appendLine("Форма последнего payload: $lastPayloadShape")
            appendLine("Сопоставление ID активов:")
            append(symbols.ifBlank { "пока нет" })
            appendLine()
            appendLine("Адрес Worker: $workerBase")
            appendLine("Секреты и токены в отчёт не включаются.")
        }
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, "SENSEI Collector — диагностика")
            putExtra(Intent.EXTRA_TEXT, report)
        }
        startActivity(Intent.createChooser(intent, "Отправить диагностику SENSEI"))
    }

    private fun renderDiagnostics(prefix: String? = null) {
        val head = prefix ?: lastDiagnostic
        status.text = "${head} · start-script: ${if (documentStartSupported) "да" else "нет"} · WS: ${socketCount.get()} · сообщений: ${messageCount.get()} · Socket.IO: ${parsedEventCount.get()} (последнее: $lastEventName) · рыночных: ${frameCount.get()} · активов: ${assetNames.size} · кандидатов: ${tickCandidates.get()} · без символа: ${missingSymbolCandidates.get()} · плохое время: ${invalidTimeCandidates.get()} · старое время: ${staleTimeCandidates.get()} · плохая цена: ${invalidPriceCandidates.get()} · бинарных: ${binaryFrameCount.get()} · stream39: ${streamBinaryCount.get()} · chafor19: ${chaforBinaryCount.get()} · без ID актива: ${unmappedBinaryCount.get()} · размер бинарного: $lastBinaryLength · отправлено: ${sentCount.get()} · форма: $lastPayloadShape"
    }

    private inner class MarketBridge {
        @JavascriptInterface
        fun onSocketDiagnostic(kind: String, detail: String) {
            when (kind) {
                "ws-created" -> socketCount.incrementAndGet()
                "ws-message", "ws-binary" -> messageCount.incrementAndGet()
                "binary-event-header" -> lastBinaryHeader = detail.take(500)
                "event-seen" -> {
                    parsedEventCount.incrementAndGet()
                    lastEventName = detail.take(48)
                }
            }
            lastDiagnostic = if (detail.isBlank()) kind else "$kind: ${detail.take(48)}"
            runOnUiThread { renderDiagnostics() }
        }

        @JavascriptInterface
        fun onMarketEvent(eventName: String, payload: String) {
            frameCount.incrementAndGet()
            when (eventName) {
                "updateStream" -> updateStreamCount.incrementAndGet()
                "updateAssets" -> updateAssetsCount.incrementAndGet()
                "updateHistoryNewFast" -> historyFastCount.incrementAndGet()
            }
            lastMarketPayloadPreview = payload.take(700).replace('\n', ' ')
            lastDiagnostic = "событие $eventName"
            runOnUiThread { renderDiagnostics() }
            try {
                val trimmed = payload.trim()
                val json = if (trimmed.startsWith("[")) JSONArray(trimmed) else JSONArray().put(JSONObject(trimmed))
                lastPayloadShape = describeShape(json)
                if (eventName == "updateAssets") rememberAssets(json)
                if (eventName == "updateStream" || eventName == "updateHistoryNewFast" || eventName == "updateHistoryNew") {
                    collectTicks(json, eventName)
                }
            } catch (_: Exception) {
                // Invalid or unsupported market payloads are ignored; raw frames are never uploaded.
            }
        }

        @JavascriptInterface
        fun onBinaryMarketEvent(eventName: String, payload: String, base64: String) {
            // Only parse binary attachments explicitly paired with market event headers.
            if (eventName != "updateAssets" && eventName != "updateStream" && eventName != "updateHistoryNewFast" && eventName != "updateHistoryNew") return
            try {
                val bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
                binaryFrameCount.incrementAndGet()
                lastBinaryLength = bytes.size
                val prefix = bytes.take(38).joinToString(" ") { "%02x".format(it) }
                lastBinaryHex = prefix
                lastBinaryHeader = "$eventName payload=${payload.take(400)}"
                lastDiagnostic = "$eventName attachment: ${bytes.size} байт [$prefix]"
                val decoded = String(bytes, Charsets.UTF_8).trim()
                lastBinaryTextPreview = decoded.take(700)
                lastMarketPayloadPreview = decoded.take(700).replace('\n', ' ')
                if (eventName == "updateAssets") {
                    binaryAssetEventCount.incrementAndGet()
                    updateAssetsCount.incrementAndGet()
                    frameCount.incrementAndGet()
                    try {
                        val assets = if (decoded.startsWith("[")) JSONArray(decoded)
                            else JSONArray().put(JSONObject(decoded))
                        lastPayloadShape = describeShape(assets)
                        rememberAssets(assets)
                        lastDiagnostic = "updateAssets binary: разобрано, активов=${assetNames.size}"
                    } catch (_: Exception) {
                        lastDiagnostic = "updateAssets binary: вложение не JSON; сохранён HEX и текстовый фрагмент"
                    }
                    runOnUiThread { renderDiagnostics() }
                    return
                }
                if (eventName == "updateStream" || eventName == "updateHistoryNewFast" || eventName == "updateHistoryNew") {
                    frameCount.incrementAndGet()
                    when (eventName) {
                        "updateStream" -> updateStreamCount.incrementAndGet()
                        "updateHistoryNewFast" -> historyFastCount.incrementAndGet()
                    }
                    streamBinaryCount.incrementAndGet()
                    try {
                        val market = if (decoded.startsWith("[")) JSONArray(decoded)
                            else JSONArray().put(JSONObject(decoded))
                        lastPayloadShape = describeShape(market)
                        val fallbackAsset = runCatching { JSONObject(payload).optString("__senseiAsset") }.getOrNull().orEmpty()
                        val contextual = if (fallbackAsset.isNotBlank()) JSONObject().put("asset", fallbackAsset).put("history", market) else market
                        collectTicks(contextual, eventName)
                        lastDiagnostic = "$eventName JSON attachment: candidates=${tickCandidates.get()}, queued=${synchronized(pending) { pending.size }}"
                    } catch (_: Exception) {
                        lastDiagnostic = "$eventName attachment: invalid UTF-8 JSON (${bytes.size} bytes)"
                    }
                }
                runOnUiThread { renderDiagnostics() }
            } catch (_: Exception) {
                lastDiagnostic = "ошибка разбора Socket.IO attachment"
                runOnUiThread { renderDiagnostics() }
            }
        }
        @JavascriptInterface
        fun onBinaryMarketFrame(base64: String) {
            try {
                val bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
                binaryFrameCount.incrementAndGet()
                lastBinaryLength = bytes.size
                val buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
                when {
                    bytes.size >= 36 -> {
                        // Pocket Option StreamUpdate: <IdIfffff, 39-byte frame.
                        streamBinaryCount.incrementAndGet()
                        val assetId = buffer.int
                        val price = buffer.double
                        val rawTimestamp = buffer.int.toLong()
                        val volume = buffer.float
                        val symbol = synchronized(assetNames) { assetNames[assetId] }
                        if (symbol == null) {
                            unmappedBinaryCount.incrementAndGet()
                            lastDiagnostic = "binary stream: неизвестный asset_id=$assetId"
                        } else {
                            tickCandidates.incrementAndGet()
                            addTick(symbol, normalizeTime(rawTimestamp.toDouble(), "updateStream"), price, volume.toDouble())
                        }
                    }
                    bytes.size >= 19 -> {
                        // Pocket Option Chafor: uint8 signal, uint32 asset_id, double price.
                        chaforBinaryCount.incrementAndGet()
                        val signalType = buffer.get().toInt() and 0xff
                        val assetId = buffer.int
                        val price = buffer.double
                        val symbol = synchronized(assetNames) { assetNames[assetId] }
                        lastDiagnostic = if (symbol == null) {
                            "binary chafor: тип=$signalType asset_id=$assetId (не сопоставлен)"
                        } else {
                            "binary chafor: тип=$signalType $symbol цена=$price"
                        }
                    }
                    else -> lastDiagnostic = "неизвестный бинарный пакет: ${bytes.size} байт"
                }
                runOnUiThread { renderDiagnostics() }
            } catch (e: Exception) {
                lastDiagnostic = "ошибка разбора бинарного пакета"
                runOnUiThread { renderDiagnostics() }
            }
        }
    }

    private fun describeShape(node: JSONArray): String {
        if (node.length() == 0) return "array[0]"
        val first = node.opt(0)
        return when (first) {
            is JSONObject -> "array[${node.length()}] object keys=${first.keys().asSequence().take(12).joinToString(",")}"
            is JSONArray -> "array[${node.length()}] nested-array[${first.length()}] types=${(0 until minOf(5, first.length())).joinToString(",") { first.opt(it)?.javaClass?.simpleName ?: "null" }}"
            else -> "array[${node.length()}] first=${first?.javaClass?.simpleName ?: "null"}"
        }
    }

    private fun rememberAssets(node: JSONArray) {
        fun walk(value: Any?) {
            when (value) {
                is JSONObject -> {
                    val id = value.optInt("id", value.optInt("assetId", -1))
                    val rawSymbol = sequenceOf("name", "symbol", "asset", "ticker")
                        .map { value.optString(it, "") }.firstOrNull { it.isNotBlank() }.orEmpty()
                    val upperSymbol = rawSymbol.removePrefix("#").uppercase()
                    val symbol = if (upperSymbol.endsWith("_OTC")) upperSymbol.dropLast(4) + "_otc" else upperSymbol
                    if (id >= 0 && ASSET_SYMBOL.matches(symbol)) {
                        synchronized(assetNames) { assetNames[id] = symbol }
                    }
                    val keys = value.keys()
                    while (keys.hasNext()) walk(value.opt(keys.next()))
                }
                is JSONArray -> {
                    if (value.length() >= 2 && value.opt(0) is Number && value.opt(1) is String) {
                        val id = value.optInt(0, -1)
                        val upperSymbol = value.optString(1).removePrefix("#").uppercase()
                        val symbol = if (upperSymbol.endsWith("_OTC")) upperSymbol.dropLast(4) + "_otc" else upperSymbol
                        if (id >= 0 && ASSET_SYMBOL.matches(symbol)) {
                            synchronized(assetNames) { assetNames[id] = symbol }
                        }
                    }
                    for (i in 0 until value.length()) walk(value.opt(i))
                }
            }
        }
        walk(node)
    }

    private fun collectTicks(node: Any?, sourceEvent: String = "history") {
        // Pocket Trade Robot also accepts [timestamp, price] tick pairs.
        // Keep the asset context from the parent object; never guess a pair
        // when the packet does not identify which instrument it belongs to.
        fun walk(value: Any?, inheritedSymbol: String? = null, depth: Int = 0) {
            if (depth > 12 || value == null) return
            when (value) {
                is String -> {
                    val text = value.trim()
                    if ((text.startsWith("[") || text.startsWith("{")) && text.length < 2_000_000) {
                        try {
                            val nested: Any = if (text.startsWith("[")) JSONArray(text) else JSONObject(text)
                            walk(nested, inheritedSymbol, depth + 1)
                        } catch (_: Exception) { }
                    }
                }
                is JSONObject -> {
                    val explicit = sequenceOf("asset", "symbol", "name", "ticker")
                        .map { value.optString(it, "") }.firstOrNull { SYMBOL.matches(it) }
                    val assetId = value.optInt("assetId", value.optInt("id", -1))
                    val resolved = explicit ?: synchronized(assetNames) { assetNames[assetId] } ?: inheritedSymbol
                    val price = firstNumber(value, listOf("value", "price", "quote", "rate"))
                    val time = firstNumber(value, listOf("timestamp", "time", "ts", "at", "createdAt"))
                    if (price != null && time != null) {
                        tickCandidates.incrementAndGet()
                        if (resolved == null) missingSymbolCandidates.incrementAndGet()
                        else addTick(resolved, normalizeJsonTime(time, sourceEvent), price, firstNumber(value, listOf("volume")) ?: 0.0, sourceEvent)
                    }
                    val keys = value.keys()
                    while (keys.hasNext()) walk(value.opt(keys.next()), resolved, depth + 1)
                }
                is JSONArray -> {
                    if (value.length() >= 3 && value.opt(0) is String) {
                        val symbol = value.optString(0)
                        val time = value.optDouble(1, Double.NaN)
                        val price = value.optDouble(2, Double.NaN)
                        if (SYMBOL.matches(symbol) && time.isFinite() && price.isFinite()) {
                            tickCandidates.incrementAndGet()
                            addTick(symbol, normalizeTime(time, sourceEvent), price, 0.0, sourceEvent)
                        }
                    } else if (value.length() == 2) {
                        tickCandidates.incrementAndGet()
                        if (inheritedSymbol == null) missingSymbolCandidates.incrementAndGet()
                        val time = value.optDouble(0, Double.NaN)
                        val price = value.optDouble(1, Double.NaN)
                        if (inheritedSymbol != null && time.isFinite() && price.isFinite()) {
                            addTick(inheritedSymbol, normalizeTime(time, sourceEvent), price, 0.0, sourceEvent)
                        } else if (!time.isFinite()) invalidTimeCandidates.incrementAndGet()
                    }
                    for (i in 0 until value.length()) walk(value.opt(i), inheritedSymbol, depth + 1)
                }
            }
        }
        walk(node)
        if (sourceEvent != "updateStream") flushIfReady()
    }

    private fun firstNumber(obj: JSONObject, names: List<String>): Double? {
        for (name in names) {
            val value = obj.opt(name)
            val number = when (value) {
                is Number -> value.toDouble()
                is String -> value.toDoubleOrNull()
                else -> null
            }
            if (number != null && number.isFinite()) return number
        }
        return null
    }

    // Port of Robot's broker-clock calibration: prefer live updateStream samples,
    // stabilize the offset to a minute, then normalize broker timestamps to device epoch.
    private fun normalizeJsonTime(value: Double, sourceEvent: String): Long = normalizeMarketTime(value, sourceEvent)

    private fun normalizeTime(value: Double, sourceEvent: String = "updateStream"): Long = normalizeMarketTime(value, sourceEvent)

    private fun normalizeMarketTime(value: Double, sourceEvent: String): Long {
        val raw = value.toLong()
        val rawSeconds = when { raw > 1_000_000_000_000_000L -> raw / 1_000_000L; raw > 99_999_999_999L -> raw / 1000L; else -> raw }
        val nowMs = System.currentTimeMillis()
        val rawOffset = rawSeconds - nowMs / 1000L
        val live = sourceEvent == "updateStream"
        if (live) lastLiveClockObservation = nowMs
        if (rawSeconds > 0L && abs(rawOffset) <= 3L * 24L * 60L * 60L && live) {
            val roundedOffset = round(rawOffset / 60.0).toLong() * 60L
            synchronized(brokerClockSamples) {
                brokerClockSamples.add(roundedOffset)
                while (brokerClockSamples.size > 11) brokerClockSamples.removeAt(0)
                val ordered = brokerClockSamples.sorted()
                if (ordered.isNotEmpty()) {
                    val median = ordered[ordered.size / 2]
                    brokerClockOffsetSeconds = if (abs(median) < 30L) 0L else median
                }
            }
        }
        val adjusted = rawSeconds - brokerClockOffsetSeconds
        val result = adjusted * 1000L
        lastSourceTimestampMs = result
        return result
    }

    private fun addTick(symbol: String, timestamp: Long, price: Double, volume: Double, sourceEvent: String = "updateStream") {
        val now = System.currentTimeMillis()
        val historical = sourceEvent != "updateStream"
        if (!SYMBOL.matches(symbol)) { missingSymbolCandidates.incrementAndGet(); return }
        if (!price.isFinite() || price <= 0.0) { invalidPriceCandidates.incrementAndGet(); return }
        if (timestamp <= 0L) { invalidTimeCandidates.incrementAndGet(); return }
        val maxAge = if (historical) 7L * 24L * 60L * 60L * 1000L else 60_000L
        if (timestamp > now + 5_000L || now - timestamp > maxAge) { staleTimeCandidates.incrementAndGet(); return }
        synchronized(pending) {
            pending.add(JSONObject()
                .put("symbol", symbol)
                .put("timestamp", timestamp)
                .put("price", price)
                .put("volume", volume.coerceAtLeast(0.0))
                .put("source", if (historical) "pocket-option-history" else "pocket-option-android-collector"))
        }
        lastTickAt = now
        if (!historical && (pending.size >= 25 || now - lastUploadAt >= 1000L)) flushIfReady()
        runOnUiThread {
            status.text = "Котировки обнаружены: ${sentCount.get()} отправлено · очередь ${pending.size} · активов ${assetNames.size}"
        }
    }

    private fun flushIfReady() {
        val token = tokenInput.text?.toString()?.trim().orEmpty()
        if (token.isEmpty()) return
        val batch = synchronized(pending) {
            if (pending.isEmpty()) return
            pending.sortWith(compareBy<JSONObject> { it.optString("symbol") }.thenBy { it.optLong("timestamp") })
            val copy = JSONArray()
            pending.take(100).forEach { copy.put(it) }
            repeat(minOf(100, pending.size)) { pending.removeAt(0) }
            copy
        }
        lastUploadAt = System.currentTimeMillis()
        val request = Request.Builder()
            .url("$workerBase/api/internal/ticks")
            .header("Authorization", "Bearer $token")
            .post(batch.toString().toRequestBody(mediaType))
            .build()
        Thread {
            try {
                http.newCall(request).execute().use { response ->
                    if (response.isSuccessful) sentCount.addAndGet(batch.length())
                    else synchronized(pending) {
                        for (i in 0 until batch.length()) pending.add(batch.getJSONObject(i))
                    }
                    runOnUiThread {
                        status.text = if (response.isSuccessful)
                            "Передано в SENSEI: ${sentCount.get()} тиков. Последний тик: ${lastTickAt}"
                        else "Worker отклонил пакет: HTTP ${response.code}. Проверьте ключ и свежесть котировок."
                        if (response.isSuccessful && synchronized(pending) { pending.isNotEmpty() }) flushIfReady()
                    }
                }
            } catch (_: Exception) {
                synchronized(pending) {
                    for (i in 0 until batch.length()) pending.add(batch.getJSONObject(i))
                }
                runOnUiThread { status.text = "Нет связи с SENSEI Worker. Пакет сохранён в очереди приложения." }
            }
        }.start()
    }

    override fun onDestroy() {
        if (::webView.isInitialized) webView.destroy()
        super.onDestroy()
    }

    companion object {
        private const val POCKET_TIMESTAMP_OFFSET_SECONDS = 0L
        private val SYMBOL = Regex("^[A-Z]{6}(?:_otc)?$")
        private val ASSET_SYMBOL = Regex("^[A-Z0-9]{1,20}(?:_otc|_OTC)?$")
        private const val BRIDGE_SCRIPT = """
(() => {
  if (window.__SENSEI_PTR_MARKET_BRIDGE__) return;
  window.__SENSEI_PTR_MARKET_BRIDGE__ = true;
  const NativeWebSocket = window.WebSocket;
  if (!NativeWebSocket) return;
  const ALLOWED = new Set(['updateAssets','updateStream','updateHistoryNewFast','updateHistoryNew']);
  const assetNames = new Map();
  const socketStates = new WeakMap();
  let mainSocket = null, scannerSocket = null, scannerReady = false;
  let scannerAuthSent = false, scannerNamespaceSent = false, scannerTimer = null, scanTimer = null;
  let scanIndex = 0, scanAssets = [], pendingAsset = null, mainUrl = '', authPayload = null;
  let subscribedSocket = null, subscribedAssets = new Set(), subforQueue = [], subforTimer = null;
  const HISTORY_PERIOD = 60, HISTORY_TIMEOUT_MS = 4200;
  function diag(kind, detail) { try { window.SenseiNative && window.SenseiNative.onSocketDiagnostic(kind, String(detail || '')); } catch (_) {} }
  function parsePacket(text) {
    if (typeof text !== 'string') return null;
    const start = text.indexOf('['); if (start < 0) return null;
    try { const prefix = text.slice(0, start), packet = JSON.parse(text.slice(start)); if (!Array.isArray(packet) || typeof packet[0] !== 'string') return null; const match = prefix.match(/^45(\d+)-/); return { event: packet[0], payload: packet[1], packet, attachments: match ? Number(match[1]) : 0 }; } catch (_) { return null; }
  }
  function normalizeSymbol(value) { const s = String(value || '').replace(/^#/, '').trim().toUpperCase(); if (/^[A-Z]{6}_OTC$/.test(s)) return s.slice(0, 6) + '_otc'; return /^[A-Z]{6}$/.test(s) ? s : ''; }
  function rememberAssets(value, depth = 0) {
    if (depth > 12 || value == null) return;
    if (Array.isArray(value)) {
      if (value.length >= 2 && Number.isInteger(Number(value[0])) && typeof value[1] === 'string') { const s = normalizeSymbol(value[1]); if (s) assetNames.set(Number(value[0]), s); }
      value.forEach(v => rememberAssets(v, depth + 1)); return;
    }
    if (typeof value === 'object') {
      const id = Number(value.id ?? value.assetId ?? value.asset_id), s = normalizeSymbol(value.symbol ?? value.name ?? value.asset ?? value.ticker);
      if (Number.isInteger(id) && id >= 0 && s) assetNames.set(id, s);
      Object.values(value).forEach(v => rememberAssets(v, depth + 1));
    }
  }
  function queueMarketSubscriptions() {
    if (!mainSocket || mainSocket.readyState !== NativeWebSocket.OPEN) return;
    if (subscribedSocket !== mainSocket) {
      subscribedSocket = mainSocket;
      subscribedAssets = new Set();
      subforQueue = [];
    }
    for (const symbol of scanAssets) {
      if (subscribedAssets.has(symbol)) continue;
      subscribedAssets.add(symbol);
      subforQueue.push(symbol);
    }
    const pump = () => {
      subforTimer = null;
      if (!mainSocket || mainSocket !== subscribedSocket || mainSocket.readyState !== NativeWebSocket.OPEN || !subforQueue.length) return;
      const symbol = subforQueue.shift();
      if (!sendPacket(mainSocket, 'subfor', symbol)) {
        subscribedAssets.delete(symbol);
        subforQueue.unshift(symbol);
        return;
      }
      subforTimer = setTimeout(pump, 65);
    };
    if (subforQueue.length && !subforTimer) subforTimer = setTimeout(pump, 0);
  }
  function collectSymbols() {
    scanAssets = [...new Set(assetNames.values())].filter(s => s.endsWith('_otc')).sort();
    if (scanIndex >= scanAssets.length) scanIndex = 0;
    diag('ptr-assets', 'OTC assets=' + scanAssets.length);
    queueMarketSubscriptions();
    if (scannerReady && !pendingAsset) scanNext();
  }
  function findSymbol(v, depth = 0) {
    if (depth > 8 || v == null) return '';
    if (Array.isArray(v)) { if (v.length >= 3 && typeof v[0] === 'string') { const direct = normalizeSymbol(v[0]); if (direct) return direct; } for (const item of v) { const found = findSymbol(item, depth + 1); if (found) return found; } return ''; }
    if (typeof v === 'object') {
      const own = normalizeSymbol(v.asset ?? v.symbol ?? v.ticker);
      if (own) return own;
      for (const item of Object.values(v)) { const found = findSymbol(item, depth + 1); if (found) return found; }
    }
    return '';
  }
  function forwardEvent(name, payload, fallback = '') {
    if (!ALLOWED.has(name)) return;
    const data = fallback && (name === 'updateHistoryNewFast' || name === 'updateHistoryNew') && !findSymbol(payload) ? { asset: fallback, history: payload } : payload;
    try { window.SenseiNative && window.SenseiNative.onMarketEvent(name, JSON.stringify(data)); } catch (_) {}
  }
  function sendPacket(socket, event, payload) {
    if (!socket || socket.readyState !== NativeWebSocket.OPEN) return false;
    try { socket.send(payload === undefined ? '42' + JSON.stringify([event]) : '42' + JSON.stringify([event, payload])); return true; } catch (_) { return false; }
  }
  function stopScanner() {
    if (scanTimer) clearTimeout(scanTimer); scanTimer = null;
    if (scannerTimer) clearTimeout(scannerTimer); scannerTimer = null;
    if (scannerSocket && scannerSocket.readyState < 2) { try { scannerSocket.close(1000, 'SENSEI scanner restart'); } catch (_) {} }
    scannerSocket = null; scannerReady = false; scannerAuthSent = false; scannerNamespaceSent = false; pendingAsset = null;
  }
  function scheduleScannerReconnect(delay = 1500) {
    if (scannerTimer) return;
    scannerTimer = setTimeout(() => { scannerTimer = null; ensureScanner(); }, delay);
  }
  function scannerPacket(raw) {
    if (raw === '2') { try { scannerSocket && scannerSocket.send('3'); } catch (_) {} return; }
    if (typeof raw !== 'string') return;
    if (raw.startsWith('0') && !scannerNamespaceSent) { scannerNamespaceSent = true; try { scannerSocket.send('40'); } catch (_) {} return; }
    if ((raw === '40' || raw.startsWith('40{')) && !scannerAuthSent) {
      if (!authPayload) return;
      const copy = JSON.parse(JSON.stringify(authPayload)); copy.isFastHistory = true; scannerAuthSent = true;
      try { scannerSocket.send('42' + JSON.stringify(['auth', copy])); } catch (_) { scannerAuthSent = false; }
      return;
    }
    const frame = parsePacket(raw); if (!frame) return;
    const hadPendingRequest = Boolean(pendingAsset);
    if (scannerAuthSent && !scannerReady && frame.event !== 'auth') {
      scannerReady = true;
      diag('ptr-scanner-ready', 'history socket authenticated');
      collectSymbols();
    }
    if (frame.event === 'updateAssets') { rememberAssets(frame.payload); collectSymbols(); return; }
    if (frame.event === 'updateHistoryNewFast' || frame.event === 'updateHistoryNew' || frame.event === 'updateStream') {
      const responseSymbol = findSymbol(frame.payload);
      const asset = hadPendingRequest ? (pendingAsset || '') : '';
      forwardEvent(frame.event, frame.payload, responseSymbol ? '' : asset);
      if (asset && (!responseSymbol || responseSymbol === asset)) { diag('ptr-history', asset + ' ' + frame.event); pendingAsset = null; if (scanTimer) clearTimeout(scanTimer); scanTimer = null; setTimeout(scanNext, 70); }
    }
  }
  function ensureScanner() {
    if (!mainUrl || !authPayload || (scannerSocket && scannerSocket.readyState < 2)) return;
    stopScanner();
    try {
      const socket = new NativeWebSocket(mainUrl); scannerSocket = socket;
      const scannerState = { pendingBinary: null, binaryQueue: Promise.resolve() };
      socket.addEventListener('message', e => {
        if (typeof e.data !== 'string') { handleBinary(scannerState, e.data); return; }
        const frame = parsePacket(e.data);
        if (frame && frame.attachments > 0) {
          scannerState.pendingBinary = { name: frame.event, payload: frame.payload, fallbackAsset: findSymbol(frame.payload) || pendingAsset || '', scanner: true };
          return;
        }
        scannerPacket(e.data);
      });
      socket.addEventListener('close', () => { if (scannerSocket !== socket) return; scannerSocket = null; scannerReady = false; pendingAsset = null; diag('ptr-scanner-close', 'history socket closed'); scheduleScannerReconnect(); });
      socket.addEventListener('error', () => diag('ptr-scanner-error', 'history socket error'));
      diag('ptr-scanner-open', 'dedicated history socket opening');
    } catch (e) { diag('ptr-scanner-create-error', e && e.message); scheduleScannerReconnect(2500); }
  }
  function scanNext() {
    if (!scannerReady || !scannerSocket || scannerSocket.readyState !== NativeWebSocket.OPEN || pendingAsset || !scanAssets.length) return;
    if (scanIndex >= scanAssets.length) scanIndex = 0;
    const symbol = scanAssets[scanIndex++]; pendingAsset = symbol;
    if (!sendPacket(scannerSocket, 'changeSymbol', { asset: symbol, period: HISTORY_PERIOD })) { pendingAsset = null; scheduleScannerReconnect(); return; }
    diag('ptr-history-request', symbol);
    scanTimer = setTimeout(() => { if (pendingAsset !== symbol) return; diag('ptr-history-timeout', symbol); pendingAsset = null; scanTimer = null; setTimeout(scanNext, 700); }, HISTORY_TIMEOUT_MS);
  }
  function handleBinary(state, data) {
    const pending = state.pendingBinary; if (!pending) return; state.pendingBinary = null;
    const convert = data instanceof ArrayBuffer ? Promise.resolve(data) : data instanceof Blob ? data.arrayBuffer() : Promise.reject(new Error('unsupported binary'));
    state.binaryQueue = state.binaryQueue.then(() => convert).then(buffer => {
      const bytes = new Uint8Array(buffer); let binary = '';
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      const metadata = JSON.stringify({ __senseiAsset: pending.fallbackAsset || '', original: pending.payload });
      try { window.SenseiNative && window.SenseiNative.onBinaryMarketEvent(pending.name, metadata, btoa(binary)); } catch (_) {}
      if (pending.name === 'updateAssets') { try { rememberAssets(JSON.parse(new TextDecoder().decode(bytes))); collectSymbols(); } catch (_) {} }
      if (pending.scanner && (pending.name === 'updateHistoryNewFast' || pending.name === 'updateHistoryNew' || pending.name === 'updateStream')
          && pendingAsset === pending.fallbackAsset) {
        pendingAsset = null;
        if (scanTimer) clearTimeout(scanTimer);
        scanTimer = null;
        setTimeout(scanNext, 70);
      }
      diag('binary-attachment', pending.name + ' ' + bytes.length + ' bytes');
    }).catch(() => diag('binary-attachment-error', pending.name));
  }
  function decodeMainFrame(state, socket, text) {
    if (text === '2') { try { socket.send('3'); } catch (_) {} return; }
    const frame = parsePacket(text); if (!frame) return;
    if (frame.event === 'auth' && frame.payload && typeof frame.payload === 'object') {
      state.authPayload = frame.payload; authPayload = frame.payload; mainUrl = state.url;
      if (mainSocket === socket) ensureScanner();
      diag('ptr-auth-captured', 'auth payload retained locally only'); return;
    }
    if (!ALLOWED.has(frame.event)) return;
    if (frame.event === 'updateAssets') { rememberAssets(frame.payload); collectSymbols(); }
    if (frame.event === 'updateStream' || frame.event === 'updateAssets') {
      if (mainSocket !== socket) {
        mainSocket = socket;
        subscribedSocket = null;
        subscribedAssets = new Set();
        subforQueue = [];
      }
      if (state.authPayload) { authPayload = state.authPayload; mainUrl = state.url; ensureScanner(); }
      queueMarketSubscriptions();
    }
    forwardEvent(frame.event, frame.payload, '');
    if (frame.attachments > 0) state.pendingBinary = { name: frame.event, payload: frame.payload, fallbackAsset: pendingAsset || '' };
  }
  const nativeSend = NativeWebSocket.prototype.send;
  NativeWebSocket.prototype.send = function(data) {
    const state = socketStates.get(this);
    if (state && typeof data === 'string') {
      const frame = parsePacket(data);
      if (frame && frame.event === 'auth' && frame.payload && typeof frame.payload === 'object') {
        state.authPayload = frame.payload;
        authPayload = frame.payload;
        mainUrl = state.url;
        diag('ptr-auth-captured', 'auth payload retained locally only');
        if (mainSocket === this) ensureScanner();
      }
    }
    return nativeSend.call(this, data);
  };
  function WrappedWebSocket(url, protocols) {
    const ws = protocols === undefined ? new NativeWebSocket(url) : new NativeWebSocket(url, protocols);
    let absolute = ''; try { absolute = new URL(String(url), location.href).href; } catch (_) { absolute = String(url || ''); }
    const state = { url: absolute, pendingBinary: null, binaryQueue: Promise.resolve(), authPayload: null };
    socketStates.set(ws, state);
    diag('ws-created', (() => { try { return new URL(absolute).host; } catch (_) { return absolute; } })());
    ws.addEventListener('open', () => diag('ws-open', absolute));
    ws.addEventListener('error', () => diag('ws-error', absolute));
    ws.addEventListener('close', () => { if (mainSocket === ws) { mainSocket = null; stopScanner(); } });
    ws.addEventListener('message', e => { diag(typeof e.data === 'string' ? 'ws-message' : 'ws-binary', absolute); if (typeof e.data === 'string') decodeMainFrame(state, ws, e.data); else handleBinary(state, e.data); });
    return ws;
  }
  WrappedWebSocket.prototype = NativeWebSocket.prototype; Object.setPrototypeOf(WrappedWebSocket, NativeWebSocket); window.WebSocket = WrappedWebSocket;
  diag('ptr-bridge-installed', 'Pocket Trade Robot scanner port');
})();
        """
    }
}
