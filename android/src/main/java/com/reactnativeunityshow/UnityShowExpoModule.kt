package com.reactnativeunityshow

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.webrtc.audio.PlayoutPcmBridge
import java.io.ByteArrayOutputStream

class UnityShowExpoModule : Module(), PlayoutPcmBridge.Listener {
  private val mainHandler = Handler(Looper.getMainLooper())
  private val pcmLock = Any()
  private val pcmBuffer = ByteArrayOutputStream()
  private var pcmEnabled = false
  private var sequence = 0L
  private var pcmSampleRate = 0
  private var pcmChannels = 0
  private val eventListener: UnityShowEventListener = { eventName, body ->
    sendEvent(eventName, body)
  }

  override fun definition() = ModuleDefinition {
    Name("UnityShowExpo")

    Events("ready", "message", "stateChange", "error")

    OnStartObserving {
      UnityShowEventBus.addListener(eventListener)
    }

    OnStopObserving {
      UnityShowEventBus.removeListener(eventListener)
    }

    OnActivityEntersBackground {
      runIgnoringMissingRuntime {
        UnityShowRuntime.pause()
      }
    }

    OnActivityEntersForeground {
      runIgnoringMissingRuntime {
        appContext.currentActivity?.let(UnityShowRuntime::resume)
      }
    }

    OnActivityDestroys {
      UnityShowRuntime.destroy()
    }

    OnDestroy {
      UnityShowEventBus.removeListener(eventListener)
      pcmEnabled = false
      PlayoutPcmBridge.setUnityOwnsPlayout(false)
      PlayoutPcmBridge.setListener(null)
    }

    AsyncFunction("multiply") { a: Double, b: Double ->
      a * b
    }

    AsyncFunction("load") { source: Map<String, Any?>? ->
      val activity = appContext.currentActivity
        ?: throw UnityShowActivityUnavailableException()

      UnityShowRuntime.load(activity, source)
    }

    AsyncFunction("unload") {
      UnityShowRuntime.unload()
    }

    AsyncFunction("pause") {
      UnityShowRuntime.pause()
    }

    AsyncFunction("resume") {
      val activity = appContext.currentActivity
        ?: throw UnityShowActivityUnavailableException()
      UnityShowRuntime.resume(activity)
    }

    AsyncFunction("sendMessage") { message: Map<String, Any?> ->
      UnityShowRuntime.sendMessage(message)
    }

    AsyncFunction("setCommunicationSpeaker") { enabled: Boolean ->
      val context = appContext.reactContext
        ?: throw UnityShowRuntimeException("Android context is unavailable.")
      val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        if (enabled) {
          val speaker = audioManager.availableCommunicationDevices.firstOrNull {
            it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
          } ?: throw UnityShowRuntimeException("The built-in speaker is unavailable.")
          if (!audioManager.setCommunicationDevice(speaker)) {
            throw UnityShowRuntimeException("Android rejected the speaker audio route.")
          }
        } else {
          audioManager.clearCommunicationDevice()
        }
      } else {
        @Suppress("DEPRECATION")
        audioManager.isSpeakerphoneOn = enabled
      }
    }

    AsyncFunction("beginRemotePcm") {
      synchronized(pcmLock) {
        sequence = 0L
        pcmBuffer.reset()
        pcmSampleRate = 0
        pcmChannels = 0
        pcmEnabled = true
      }
      PlayoutPcmBridge.setListener(this@UnityShowExpoModule)
      PlayoutPcmBridge.setUnityOwnsPlayout(true)
      sendUnityPcmMessage("BeginWebRtcPcm", "")
    }

    AsyncFunction("endRemotePcm") { interrupted: Boolean ->
      synchronized(pcmLock) {
        if (!interrupted) flushPcmLocked()
        pcmEnabled = false
        pcmBuffer.reset()
      }
      PlayoutPcmBridge.setUnityOwnsPlayout(false)
      sendUnityPcmMessage(if (interrupted) "CancelWebRtcPcm" else "EndWebRtcPcm", "")
    }

    View(UnityShowView::class) {
      Events("onUnityReady", "onUnityMessage", "onUnityStateChange", "onUnityError")

      Prop("source") { view: UnityShowView, source: Map<String, Any?>? ->
        view.setSource(source)
      }

      Prop("paused") { view: UnityShowView, paused: Boolean ->
        view.setPaused(paused)
      }

      OnViewDestroys { view: UnityShowView ->
        view.onViewDestroys()
      }
    }
  }

  override fun onPcm(pcm16: ByteArray, sampleRate: Int, channels: Int) {
    synchronized(pcmLock) {
      if (!pcmEnabled) return
      if (pcmSampleRate != sampleRate || pcmChannels != channels) {
        flushPcmLocked()
        pcmSampleRate = sampleRate
        pcmChannels = channels
      }
      pcmBuffer.write(pcm16)
      val fortyMilliseconds = sampleRate * channels * 2 * 40 / 1000
      if (pcmBuffer.size() >= fortyMilliseconds) flushPcmLocked()
    }
  }

  private fun flushPcmLocked() {
    if (pcmBuffer.size() == 0 || pcmSampleRate <= 0 || pcmChannels <= 0) return
    val encoded = Base64.encodeToString(pcmBuffer.toByteArray(), Base64.NO_WRAP)
    pcmBuffer.reset()
    val payload = "{\"base64\":\"$encoded\",\"sampleRate\":$pcmSampleRate," +
      "\"channels\":$pcmChannels,\"bitsPerSample\":16,\"sequence\":${sequence++}}"
    sendUnityPcmMessage("PushWebRtcPcm", payload)
  }

  private fun sendUnityPcmMessage(methodName: String, payload: String) {
    mainHandler.post {
      runIgnoringMissingRuntime {
        UnityShowRuntime.sendMessage(mapOf(
          "gameObject" to "AvatarRoot",
          "methodName" to methodName,
          "payload" to payload,
        ))
      }
    }
  }

  private fun runIgnoringMissingRuntime(block: () -> Unit) {
    try {
      block()
    } catch (_: UnityShowRuntimeUnavailableException) {
    }
  }
}
