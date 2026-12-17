# PredictiveBackModule finds ReactActivity's back callback by type.
-keepclassmembers class com.facebook.react.ReactActivity {
    private final androidx.activity.OnBackPressedCallback *;
}
