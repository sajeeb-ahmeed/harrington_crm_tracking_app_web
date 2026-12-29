package expo.modules.harringtonaudio

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.PowerManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DeviceAudioModule : Module() {
  private var ringtone: Ringtone? = null
  private var earLock: PowerManager.WakeLock? = null

  override fun definition() = ModuleDefinition {
    Name("HarringtonDeviceAudio")

    Function("beginAudioCall") { speaker: Boolean ->
      val context = appContext.reactContext ?: return@Function false
      val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      audio.mode = AudioManager.MODE_IN_COMMUNICATION
      routeAudio(audio, speaker)
      true
    }

    Function("setSpeakerphone") { speaker: Boolean ->
      val context = appContext.reactContext ?: return@Function false
      val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      routeAudio(audio, speaker)
      true
    }

    Function("endAudioCall") {
      val context = appContext.reactContext ?: return@Function false
      val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audio.clearCommunicationDevice()
      @Suppress("DEPRECATION")
      run { audio.isSpeakerphoneOn = false }
      audio.mode = AudioManager.MODE_NORMAL
      true
    }

    // Android itself switches the screen off while something is close to the
    // sensor next to the earpiece, and on again when it moves away.
    Function("setProximityScreenOff") { on: Boolean ->
      if (!on) {
        releaseEarLock()
        return@Function true
      }
      val context = appContext.reactContext ?: return@Function false
      val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      if (!power.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) return@Function false
      if (earLock?.isHeld != true) {
        earLock = power.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "harrington:call-ear").apply {
          setReferenceCounted(false)
          acquire(LONGEST_CALL_MS)
        }
      }
      true
    }

    Function("startRingtone") {
      val context = appContext.reactContext ?: return@Function false
      ringtone?.stop()
      ringtone = RingtoneManager.getRingtone(context, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
      ringtone?.play()
      true
    }

    Function("stopRingtone") {
      ringtone?.stop()
      ringtone = null
      true
    }

    OnDestroy {
      ringtone?.stop()
      ringtone = null
      releaseEarLock()
      val context = appContext.reactContext ?: return@OnDestroy
      val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audio.clearCommunicationDevice()
      audio.mode = AudioManager.MODE_NORMAL
    }
  }

  private fun releaseEarLock() {
    // Waits until the phone has left the ear, so ending a call cannot light the
    // screen against the cheek.
    earLock?.let { if (it.isHeld) it.release(PowerManager.RELEASE_FLAG_WAIT_FOR_NO_PROXIMITY) }
    earLock = null
  }

  private fun routeAudio(audio: AudioManager, speaker: Boolean) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val desiredType = if (speaker) AudioDeviceInfo.TYPE_BUILTIN_SPEAKER else AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
      val device = audio.availableCommunicationDevices.firstOrNull { it.type == desiredType }
      if (device != null) audio.setCommunicationDevice(device)
    } else {
      @Suppress("DEPRECATION")
      run { audio.isSpeakerphoneOn = speaker }
    }
  }

  private companion object {
    /** Lets go by itself if a call never reports its end. */
    const val LONGEST_CALL_MS = 4 * 60 * 60 * 1000L
  }
}
