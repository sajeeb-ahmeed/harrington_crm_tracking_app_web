package expo.modules.harringtonaudio

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DeviceAudioModule : Module() {
  private var ringtone: Ringtone? = null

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
      val context = appContext.reactContext ?: return@OnDestroy
      val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audio.clearCommunicationDevice()
      audio.mode = AudioManager.MODE_NORMAL
    }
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
}
