@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package app.chezzflix.client

import android.app.Activity
import android.graphics.Color
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.Drawable
import android.content.Context
import android.graphics.Typeface
import android.hardware.display.DisplayManager
import android.os.Handler
import android.os.Looper
import android.view.Display
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.session.MediaSession
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.SubtitleView
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject
import kotlin.math.pow

@InvokeArg class SubArg { var url: String = ""; var lang: String? = null; var name: String? = null }
@InvokeArg class LoadArgs { var url: String = ""; var startMs: Long = 0; var pause: Boolean = true; var subs: Array<SubArg>? = null; var title: String? = null; var subtitle: String? = null; var artwork: String? = null }
@InvokeArg class BoolArg { var value: Boolean = false }
@InvokeArg class SubStyleArg { var size: Double = 1.0; var font: String = "sans"; var color: String = "white"; var edge: String = "outline"; var background: Boolean = false; var lift: Double = 0.0 }
@InvokeArg class NumArg { var value: Double = 0.0 }
@InvokeArg class NameArg { var name: String = "" }

/**
 * Chezzflix's Android video engine: Media3 ExoPlayer drawing into a surface BEHIND the (transparent) web view, like the Mac app's mpv.
 * It plays the original file (MKV, HEVC, Dolby/DTS passthrough where the device allows) and reports progress back to the page,
 * speaking the same small vocabulary as the mpv bridge (time-pos, duration, pause, paused-for-cache, eof-reached...).
 */
@TauriPlugin
class PlayerPlugin(private val activity: Activity) : Plugin(activity) {
  private val ui = Handler(Looper.getMainLooper())
  private var web: WebView? = null
  private var player: ExoPlayer? = null
  private var session: MediaSession? = null   // lets the system (media keys, Assistant, the now-playing card) see and control the player
  private var view: PlayerView? = null
  private var gain = GainProcessor()
  private var swapToken = 0   // bumped when a hot swap starts or the video is stopped, so a swap that is still preparing knows it is no longer wanted
  private var subStyle: SubStyleArg? = null
  private var loadedFired = false
  private var userVolume = 1.0
  private var muted = false
  private var gainDb = 0.0
  private var watchdogToken = 0
  private var nudges = 0

  override fun load(webView: WebView) { web = webView }

  // ---- setup ----
  private fun build(g: GainProcessor): ExoPlayer {
    val gainChain = DefaultAudioSink.DefaultAudioProcessorChain(g)
    val factory = object : DefaultRenderersFactory(activity) {
      override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioTrackPlaybackParams: Boolean): AudioSink =
        DefaultAudioSink.Builder(context).setEnableFloatOutput(enableFloatOutput).setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams).setAudioProcessorChain(gainChain).build()
    }.setEnableDecoderFallback(true).setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
    // A dropped connection is re-requested from where it stopped (Range), and the buffer is deep enough to play on through the gap, so a server closing the connection isn't seen.
    val http = DefaultHttpDataSource.Factory().setConnectTimeoutMs(15_000).setReadTimeoutMs(20_000).setAllowCrossProtocolRedirects(true)
    val sources = DefaultMediaSourceFactory(DefaultDataSource.Factory(activity, http)).setLoadErrorHandlingPolicy(DefaultLoadErrorHandlingPolicy(8))
    val loads = DefaultLoadControl.Builder().setBufferDurationsMs(30_000, 60_000, 2_500, 5_000).build()
    val p = ExoPlayer.Builder(activity, factory).setMediaSourceFactory(sources).setLoadControl(loads).build()
    p.setSeekParameters(SeekParameters.CLOSEST_SYNC)   // jump to the nearest keyframe: avoids the picture freezing while the decoder catches up to an exact spot
    return p
  }

  private fun makeView(p: ExoPlayer, visible: Boolean): PlayerView = PlayerView(activity).apply {
    useController = false
    resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
    setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER)
    setBackgroundColor(Color.BLACK)
    // Never take part in D-pad focus: a focused view gets the system's thin white focus outline, which showed as bars down the sides.
    isFocusable = false
    descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
    if (android.os.Build.VERSION.SDK_INT >= 26) defaultFocusHighlightEnabled = false
    visibility = if (visible) View.VISIBLE else View.GONE
    player = p
  }

  /**
   * The thin white frame some TVs show around the picture once the app has been open a while. The likely cause is a focus outline, drawn on
   * whatever picked up focus while the app sat idle. So: every view loses the system outline (turning it off doesn't take away one that is
   * already drawn, so focus is given up and taken again), and while a video plays a thin black frame sits on top of everything in the window,
   * which hides a line at the very edge whichever view it comes from.
   */
  private fun noOutlines() {
    val decor = web?.rootView ?: activity.window.decorView   // (the window the page is in now)
    if (android.os.Build.VERSION.SDK_INT >= 26) {
      fun walk(v: View) { v.defaultFocusHighlightEnabled = false; if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i)) }
      walk(decor)
    }
    val w = web
    val f = activity.currentFocus
    if (w != null && f !== w) { f?.clearFocus(); w.requestFocus() }
    decor.overlay.remove(edge)
    edge.setBounds(0, 0, decor.width, decor.height)
    decor.overlay.add(edge)
    decor.removeOnLayoutChangeListener(edgeFollows); decor.addOnLayoutChangeListener(edgeFollows)
  }
  private fun dropEdge() {
    val decor = web?.rootView ?: activity.window.decorView   // (the window the page is in now)
    decor.removeOnLayoutChangeListener(edgeFollows)
    decor.overlay.remove(edge)
  }
  private val edgeFollows = View.OnLayoutChangeListener { _, l, t, r, b, _, _, _, _ -> edge.setBounds(0, 0, r - l, b - t) }
  private val edge = object : Drawable() {
    private val thick = 3 * activity.resources.displayMetrics.density   // 6 of a 1080p screen's 1920 dots
    private val black = Paint().apply { color = Color.BLACK }
    override fun draw(c: Canvas) {
      val w = bounds.width().toFloat(); val h = bounds.height().toFloat()
      c.drawRect(0f, 0f, w, thick, black); c.drawRect(0f, h - thick, w, h, black)
      c.drawRect(0f, 0f, thick, h, black); c.drawRect(w - thick, 0f, w, h, black)
    }
    override fun setAlpha(alpha: Int) {}
    override fun setColorFilter(filter: ColorFilter?) {}
    @Deprecated("Deprecated in Java") override fun getOpacity() = PixelFormat.TRANSLUCENT
  }

  private fun ensure(): ExoPlayer {
    player?.let { return it }
    val p = build(gain)
    p.addListener(listener)
    player = p
    session = MediaSession.Builder(activity, p).build()
    val v = makeView(p, false)
    view = v
    // Behind the web view (which is transparent): the page shows through where it has no content.
    val parent = web?.parent as? ViewGroup
    parent?.addView(v, 0, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    web?.setBackgroundColor(Color.TRANSPARENT)
    applySubStyle()
    ui.post(ticker)
    return p
  }

  private val ticker = object : Runnable {
    override fun run() {
      val p = player ?: return
      if (p.playbackState == Player.STATE_READY || p.playbackState == Player.STATE_BUFFERING) {
        emit("time-pos", p.currentPosition / 1000.0)
        emit("demuxer-cache-time", p.bufferedPosition / 1000.0)
        if (p.duration != C.TIME_UNSET) emit("duration", p.duration / 1000.0)
      }
      gain.loudness()?.let { emit("loudness", it) }
      ui.postDelayed(this, 500)
    }
  }

  private fun emit(name: String, value: Any?) {
    trigger("prop", JSObject().put("name", name).put("value", value ?: JSONObject.NULL))
  }
  private fun event(name: String, vararg extra: Pair<String, Any?>) {
    val o = JSObject().put("event", name)
    for ((k, v) in extra) o.put(k, v ?: JSONObject.NULL)
    trigger("event", o)
  }

  private val listener = object : Player.Listener {
    override fun onPlaybackStateChanged(state: Int) {
      val p = player ?: return
      emit("paused-for-cache", state == Player.STATE_BUFFERING)
      if (state == Player.STATE_READY) {
        if (p.duration != C.TIME_UNSET) emit("duration", p.duration / 1000.0)
        emit("time-pos", p.currentPosition / 1000.0)
        if (!loadedFired) { loadedFired = true; event("loaded"); if (p.playWhenReady) armWatchdog() }   // (the guide loads already playing: no "play" press to arm it)
      }
      if (state == Player.STATE_ENDED) { emit("eof-reached", true); event("end", "reason" to 0) }
    }
    override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) { emit("pause", !playWhenReady) }
    override fun onPlayerError(error: PlaybackException) {
      event("end", "reason" to 4)
      event("error", "message" to "${error.errorCodeName}: ${error.message ?: "playback failed"}")
    }
  }

  /**
   * Some TV decoders show the first frame and then stop drawing while the audio carries on (it cures itself with a seek).
   * A moment after playback starts, if time moved but almost no new frames were drawn, nudge the player exactly as a seek would.
   */
  private fun armWatchdog() {
    val token = ++watchdogToken
    val p = player ?: return
    val frames0 = p.videoDecoderCounters?.renderedOutputBufferCount ?: -1
    val pos0 = p.currentPosition
    ui.postDelayed({
      val pl = player ?: return@postDelayed
      if (token != watchdogToken || !pl.playWhenReady || pl.playbackState != Player.STATE_READY) return@postDelayed
      val frames1 = pl.videoDecoderCounters?.renderedOutputBufferCount ?: -1
      // Only for real video (not audio-only files), and never more than a few nudges per title.
      if (pl.videoFormat != null && frames0 >= 0 && nudges < 3 && pl.currentPosition - pos0 > 900 && frames1 - frames0 <= 2) {
        nudges++
        pl.seekTo(pl.currentPosition)
        armWatchdog()   // check again after the nudge
      }
    }, 1600)
  }

  private fun applySubStyle() {
    val st = subStyle ?: return
    val sv = view?.subtitleView ?: return
    val fg = if (st.color == "yellow") Color.rgb(255, 230, 0) else Color.WHITE
    val edge = when (st.edge) { "shadow" -> CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW; "none" -> CaptionStyleCompat.EDGE_TYPE_NONE; else -> CaptionStyleCompat.EDGE_TYPE_OUTLINE }
    val face = when (st.font) { "serif" -> Typeface.SERIF; "mono" -> Typeface.MONOSPACE; else -> Typeface.SANS_SERIF }
    sv.setApplyEmbeddedStyles(true)   // styled subtitles (.ass) keep their own look; this applies to plain text ones (.srt etc.)
    sv.setBottomPaddingFraction((SubtitleView.DEFAULT_BOTTOM_PADDING_FRACTION + st.lift.toFloat() / 100f).coerceIn(0f, 0.6f))   // (percent of the screen height, up from the usual place)
    sv.setFractionalTextSize(SubtitleView.DEFAULT_TEXT_SIZE_FRACTION * st.size.toFloat())
    sv.setStyle(CaptionStyleCompat(fg, if (st.background) Color.argb(190, 0, 0, 0) else Color.TRANSPARENT, Color.TRANSPARENT, edge, Color.BLACK, face))
  }
  private fun applyVolume() {
    // The boost (up or down) is applied to the samples themselves; this is just the volume setting.
    player?.volume = if (muted) 0f else userVolume.coerceIn(0.0, 1.0).toFloat()
  }

  private fun onUi(invoke: Invoke, work: () -> Unit) {
    activity.runOnUiThread { try { work(); invoke.resolve() } catch (e: Exception) { invoke.reject(e.message ?: "player error") } }
  }

  // ---- commands ----
  @Command fun loadMedia(invoke: Invoke) {
    val a = invoke.parseArgs(LoadArgs::class.java)
    onUi(invoke) {
      val p = ensure()
      loadedFired = false; nudges = 0
      gain.resetMeasure()
      view?.visibility = View.VISIBLE
      activity.window.setBackgroundDrawable(ColorDrawable(Color.BLACK))   // anything the picture doesn't cover shows black while a video plays
      noOutlines()
      val item = MediaItem.Builder().setUri(a.url).setMediaMetadata(MediaMetadata.Builder().setTitle(a.title).setArtist(a.subtitle).setArtworkUri(a.artwork?.let { android.net.Uri.parse(it) }).build()).apply {
        val subs = a.subs?.map { s ->
          MediaItem.SubtitleConfiguration.Builder(android.net.Uri.parse(s.url)).setMimeType(guessSubMime(s.url)).setLanguage(s.lang).setLabel(s.name).build()
        }
        if (!subs.isNullOrEmpty()) setSubtitleConfigurations(subs)
      }.build()
      // Let go of the last file's decoders first. Loading straight over it (a channel change in the guide) lets the video decoder be reused,
      // and some TVs then draw nothing for a very different picture (HD to 4K HDR) while the sound plays on.
      watchdogToken++
      if (p.playbackState != Player.STATE_IDLE) p.stop()
      p.setMediaItem(item, a.startMs)
      p.playWhenReady = !a.pause
      p.prepare()
      emit("pause", a.pause)
    }
  }

  private fun guessSubMime(url: String) = when {
    url.contains(".srt", true) -> MimeTypes.APPLICATION_SUBRIP
    url.contains(".vtt", true) -> MimeTypes.TEXT_VTT
    url.contains(".ass", true) || url.contains(".ssa", true) -> MimeTypes.TEXT_SSA
    else -> MimeTypes.APPLICATION_SUBRIP
  }

  /**
   * Hot swap: the same program is asked for again by a SECOND player that loads out of sight (underneath the picture now playing, muted).
   * Once it has a picture and sits at the same point in the program, it takes over and the first player is let go: a blink at most, no loading screen.
   * Resolves when the swap is done; rejects if the second player can't get going (a device with one video decoder, a dead connection), so the page can fall back.
   */
  @Command fun prepareSwap(invoke: Invoke) {
    val a = invoke.parseArgs(LoadArgs::class.java)
    activity.runOnUiThread {
      val old = player
      val oldView = view
      val parent = oldView?.parent as? ViewGroup
      if (old == null || oldView == null || parent == null) { invoke.reject("nothing is playing"); return@runOnUiThread }
      val token = ++swapToken
      val g = GainProcessor().also { it.linear = gain.linear }
      val b = build(g)
      val bView = makeView(b, true)
      parent.addView(bView, parent.indexOfChild(oldView), FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
      b.volume = 0f
      b.setMediaItem(MediaItem.Builder().setUri(a.url).setMediaMetadata(MediaMetadata.Builder().setTitle(a.title).setArtist(a.subtitle).setArtworkUri(a.artwork?.let { android.net.Uri.parse(it) }).build()).apply {
        val subs = a.subs?.map { s ->
          MediaItem.SubtitleConfiguration.Builder(android.net.Uri.parse(s.url)).setMimeType(guessSubMime(s.url)).setLanguage(s.lang).setLabel(s.name).build()
        }
        if (!subs.isNullOrEmpty()) setSubtitleConfigurations(subs)
      }.build(), a.startMs)
      b.playWhenReady = true
      var done = false
      var frame = false
      var seeking = false
      var tries = 0
      var seekAt = 0L
      var lag = 500L   // how long a seek takes to land; learned from the first one
      lateinit var timeout: Runnable
      val abort = { why: String ->
        if (!done) { done = true; ui.removeCallbacks(timeout); b.release(); parent.removeView(bView); invoke.reject(why) }
      }
      val commit = {
        if (!done) {
          done = true; ui.removeCallbacks(timeout)
          old.volume = 0f
          b.volume = if (muted) 0f else userVolume.coerceIn(0.0, 1.0).toFloat()
          gain = g
          b.addListener(listener)
          loadedFired = true; nudges = 0
          session?.player = b
          player = b; view = bView
          applySubStyle()
          old.removeListener(listener)
          parent.removeView(oldView)
          old.release()
          invoke.resolve()
        }
      }
      timeout = Runnable { abort("the second player took too long") }
      ui.postDelayed(timeout, 15000)
      fun check() {
        if (done) return
        if (token != swapToken || player !== old) { abort("cancelled"); return }
        if (!frame || b.playbackState != Player.STATE_READY) return
        if (seeking) return
        // Same file, same point in the program: line the new player up with the one on screen (a little ahead, for the time the jump takes), and check again after each jump.
        val drift = old.currentPosition - b.currentPosition
        if (kotlin.math.abs(drift) > 120 && tries < 4) { tries++; seeking = true; seekAt = android.os.SystemClock.uptimeMillis(); b.seekTo(old.currentPosition + lag); return }
        commit()
      }
      b.addListener(object : Player.Listener {
        override fun onRenderedFirstFrame() { frame = true; check() }
        override fun onPlaybackStateChanged(state: Int) { if (state == Player.STATE_READY) { if (seeking) { seeking = false; lag = (android.os.SystemClock.uptimeMillis() - seekAt).coerceIn(150L, 1500L) }; check() } }
        override fun onPlayerError(error: PlaybackException) { abort("${error.errorCodeName}: ${error.message ?: "playback failed"}") }
      })
      b.prepare()
    }
  }

  @Command fun setPause(invoke: Invoke) { val a = invoke.parseArgs(BoolArg::class.java); onUi(invoke) { player?.playWhenReady = !a.value; if (!a.value) armWatchdog() } }
  @Command fun seek(invoke: Invoke) { val a = invoke.parseArgs(NumArg::class.java); onUi(invoke) { player?.seekTo((a.value * 1000).toLong()) } }
  @Command fun setVolume(invoke: Invoke) { val a = invoke.parseArgs(NumArg::class.java); onUi(invoke) { userVolume = a.value; applyVolume(); emit("volume", userVolume * 100) } }
  @Command fun exitApp(invoke: Invoke) { activity.runOnUiThread { invoke.resolve(); activity.finishAndRemoveTask(); android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ android.os.Process.killProcess(android.os.Process.myPid()) }, 400) } }   // a real close: the next launch starts completely fresh
  @Command fun setSpeed(invoke: Invoke) { val a = invoke.parseArgs(NumArg::class.java); onUi(invoke) { player?.playbackParameters = PlaybackParameters(a.value.toFloat().coerceIn(0.25f, 4f), 1f) } }   // speed with the pitch kept
  @Command fun setMute(invoke: Invoke) { val a = invoke.parseArgs(BoolArg::class.java); onUi(invoke) { muted = a.value; applyVolume(); emit("mute", muted) } }
  // 0 dB is exactly off: the samples pass through untouched.
  @Command fun setGain(invoke: Invoke) { val a = invoke.parseArgs(NumArg::class.java); onUi(invoke) { gainDb = a.value; gain.linear = if (kotlin.math.abs(gainDb) < 0.05) 1.0f else 10.0.pow(gainDb.coerceIn(-12.0, 15.0) / 20.0).toFloat() } }
  // Match the TV's refresh rate to the video: film (23.976 fps) on a 60 Hz screen shows some frames longer than others, a visible stutter in slow
  // pans. Picks a mode of the SAME resolution that shows every frame for equally long. `value` is the video's frame rate; 0 hands the choice back
  // to the system. Answers once the TV has settled in the new mode (it goes black while it switches), so the video starts after that and not during it.
  @Command fun matchRate(invoke: Invoke) {
    val fps = invoke.parseArgs(NumArg::class.java).value
    activity.runOnUiThread {
      var answered = false
      val answer = { changed: Boolean -> if (!answered) { answered = true; invoke.resolve(JSObject().put("changed", changed)) } }
      try {
        @Suppress("DEPRECATION") val display = activity.windowManager.defaultDisplay
        val now = display.mode
        val target = if (fps <= 0) 0 else rateMode(display.supportedModes, now, fps)
        val lp = activity.window.attributes
        if (lp.preferredDisplayModeId != target) { lp.preferredDisplayModeId = target; activity.window.attributes = lp }
        if (target == 0 || target == now.modeId) { answer(false); return@runOnUiThread }
        val dm = activity.getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
        val listener = object : DisplayManager.DisplayListener {
          override fun onDisplayAdded(id: Int) {}
          override fun onDisplayRemoved(id: Int) {}
          override fun onDisplayChanged(id: Int) {
            if (id != display.displayId || display.mode.modeId != target) return
            dm.unregisterDisplayListener(this)
            ui.postDelayed({ answer(true) }, 700)   // (the picture takes a moment to come back after the switch)
          }
        }
        dm.registerDisplayListener(listener, ui)
        ui.postDelayed({ dm.unregisterDisplayListener(listener); answer(false) }, 2600)   // the TV refused, or never said: play anyway
      } catch (e: Exception) { answer(false) }
    }
  }
  /** The mode to use for a frame rate, or 0 to leave things alone. */
  private fun rateMode(modes: Array<Display.Mode>, now: Display.Mode, fps: Double): Int {
    // How far the screen's rate is from a whole number of refreshes per frame.
    fun off(m: Display.Mode): Double { val n = Math.round(m.refreshRate / fps); return if (n < 1) 1.0 else kotlin.math.abs(m.refreshRate / fps / n - 1) }
    if (off(now) < 0.0015) return now.modeId   // already fine: never blank the screen for nothing
    val fit = modes.filter { it.physicalWidth == now.physicalWidth && it.physicalHeight == now.physicalHeight && off(it) < 0.0015 }
    return fit.minWithOrNull(compareBy({ if (off(it) < 0.0004) 0 else 1 }, { it.refreshRate }))?.modeId ?: 0
  }

  @Command fun setKeepAwake(invoke: Invoke) { val a = invoke.parseArgs(BoolArg::class.java); onUi(invoke) { web?.keepScreenOn = a.value } }   // no screensaver while watching
  @Command fun setSubStyle(invoke: Invoke) { val a = invoke.parseArgs(SubStyleArg::class.java); onUi(invoke) { subStyle = a; applySubStyle() } }

  @Command fun stop(invoke: Invoke) {
    onUi(invoke) {
      swapToken++
      player?.stop(); player?.clearMediaItems()
      view?.visibility = View.GONE
      dropEdge()
      activity.window.setBackgroundDrawable(ColorDrawable(0xFF0A0A0D.toInt()))   // back to the app's dark background
      loadedFired = false
    }
  }

  @Command fun getProp(invoke: Invoke) {
    val a = invoke.parseArgs(NameArg::class.java)
    activity.runOnUiThread {
      val p = player
      val out = JSObject()
      when (a.name) {
        "time-pos" -> out.put("value", (p?.currentPosition ?: 0L) / 1000.0)
        "duration" -> out.put("value", if (p == null || p.duration == C.TIME_UNSET) JSONObject.NULL else p.duration / 1000.0)
        "af-metadata/m/lavfi.r128.I" -> out.put("value", gain.loudness() ?: JSONObject.NULL)   // same name the desktop engine uses, so auto leveling is shared
        "audio-params/hr-channels" -> {
          val n = p?.audioFormat?.channelCount ?: 0
          out.put("value", when (n) { 0 -> JSONObject.NULL; 1 -> "mono"; 2 -> "stereo"; 6 -> "5.1"; 8 -> "7.1"; else -> "${n}ch" })
        }
        else -> out.put("value", JSONObject.NULL)
      }
      invoke.resolve(out)
    }
  }

  // ---- tracks ----
  private data class Ref(val group: Tracks.Group, val type: Int)
  private fun groups(): List<Pair<Int, Tracks.Group>> {
    val t = player?.currentTracks ?: return emptyList()
    var a = 0; var s = 0
    return t.groups.mapNotNull { g ->
      when (g.type) { C.TRACK_TYPE_AUDIO -> (++a) to g; C.TRACK_TYPE_TEXT -> (++s) to g; else -> null }
    }
  }
  private fun channelsLabel(n: Int) = when (n) { 1 -> "1.0"; 2 -> "2.0"; 6 -> "5.1"; 8 -> "7.1"; 0 -> "" else -> "${n}ch" }

  @Command fun tracks(invoke: Invoke) {
    activity.runOnUiThread {
      val list = JSArray()
      val t = player?.currentTracks
      if (t != null) {
        var a = 0; var s = 0
        for (g in t.groups) {
          if (g.type != C.TRACK_TYPE_AUDIO && g.type != C.TRACK_TYPE_TEXT) continue
          val isAudio = g.type == C.TRACK_TYPE_AUDIO
          val f = g.getTrackFormat(0)
          val id = if (isAudio) ++a else ++s
          list.put(JSObject()
            .put("id", id).put("type", if (isAudio) "audio" else "sub")
            .put("title", f.label ?: JSONObject.NULL).put("lang", f.language ?: JSONObject.NULL)
            .put("codec", (f.sampleMimeType ?: f.codecs ?: "").substringAfter('/').substringAfter("x-").uppercase())
            .put("channels", if (isAudio) channelsLabel(f.channelCount) else JSONObject.NULL)
            .put("selected", g.isSelected)
            .put("default", (f.selectionFlags and C.SELECTION_FLAG_DEFAULT) != 0)
            .put("forced", (f.selectionFlags and C.SELECTION_FLAG_FORCED) != 0)
            .put("external", false))
        }
      }
      invoke.resolve(JSObject().put("tracks", list))
    }
  }

  @Command fun selectAudio(invoke: Invoke) {
    val a = invoke.parseArgs(NumArg::class.java)
    onUi(invoke) {
      val g = groups().firstOrNull { it.second.type == C.TRACK_TYPE_AUDIO && it.first == a.value.toInt() }?.second ?: return@onUi
      val p = player ?: return@onUi
      p.trackSelectionParameters = p.trackSelectionParameters.buildUpon().setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0)).build()
    }
  }

  /** id <= 0 turns subtitles off. */
  @Command fun selectSubtitle(invoke: Invoke) {
    val a = invoke.parseArgs(NumArg::class.java)
    onUi(invoke) {
      val p = player ?: return@onUi
      val b = p.trackSelectionParameters.buildUpon()
      if (a.value <= 0) b.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
      else {
        val g = groups().firstOrNull { it.second.type == C.TRACK_TYPE_TEXT && it.first == a.value.toInt() }?.second ?: return@onUi
        b.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false).setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0))
      }
      p.trackSelectionParameters = b.build()
    }
  }

  override fun onPause() { activity.runOnUiThread { player?.playWhenReady = false } }
  override fun onDestroy() { activity.runOnUiThread { ui.removeCallbacksAndMessages(null); session?.release(); session = null; player?.release(); player = null } }
}
