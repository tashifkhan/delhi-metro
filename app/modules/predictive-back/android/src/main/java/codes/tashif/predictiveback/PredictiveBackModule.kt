package codes.tashif.predictiveback

import android.os.Build
import androidx.activity.OnBackPressedCallback
import com.facebook.react.ReactActivity
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.reflect.Field

/**
 * Hands the back gesture to Android when JS has nothing to pop.
 *
 * On targetSdk 36 ReactActivity registers an OnBackPressedCallback that is
 * always enabled. While any callback is enabled, Android sends the gesture to
 * the app and skips the back-to-home preview. Turning React Native's callback
 * off at the root lets the system play that animation and move the task back.
 *
 * The field is private, so this reads it by reflection. If a React Native
 * upgrade renames it, the lookup fails quietly and back works as before,
 * just without the preview.
 */
class PredictiveBackModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PredictiveBack")

    Function("setAppHandlesBack") { handled: Boolean ->
      // Below Android 13 the key event calls Activity.onBackPressed, which
      // ReactActivity sends to JS without consulting this callback.
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return@Function
      val activity = appContext.currentActivity as? ReactActivity ?: return@Function
      activity.runOnUiThread {
        backCallback(activity)?.isEnabled = handled
      }
    }
  }
}

private val callbackField: Field? by lazy {
  runCatching {
    ReactActivity::class.java.getDeclaredField("mBackPressedCallback").apply { isAccessible = true }
  }.getOrNull()
}

private fun backCallback(activity: ReactActivity): OnBackPressedCallback? =
  runCatching { callbackField?.get(activity) as? OnBackPressedCallback }.getOrNull()
