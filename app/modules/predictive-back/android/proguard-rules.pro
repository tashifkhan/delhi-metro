# PredictiveBackModule reads this private field by name.
-keepclassmembers class com.facebook.react.ReactActivity {
  private androidx.activity.OnBackPressedCallback mBackPressedCallback;
}
