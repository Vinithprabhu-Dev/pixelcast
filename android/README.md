Pixelcast for Android 2.15

The full Kotlin source of the 2.15 build: the core renderer (pure JVM, draws every
shape into an int array), the app module (activity, widgets, places, weather
fetch), the preview module (renders the same shapes to PNG off-device), the
Gradle files and the resources.

pixelcast-android-2.15-src.tar.gz is the same tree as an archive.

Build: set ANDROID_HOME and JAVA_HOME to a JDK 17 and an Android SDK with
platform 34, then run gradle :app:assembleRelease. The release build needs a
keystore; its location and passwords are read from keystore.properties, which is
not in this repository.

The APK and public download page live in the `download/` directory at the repository root; this folder contains the Android source only.

## Widget picker previews

Each widget provider declares `android:previewImage` (a static PNG, used on
Android 8 to 11) and `android:previewLayout` (used from Android 12). The preview
layouts in `res/layout/widget_*_preview.xml` are the shipped widget layouts with
one addition: the ImageView carries `android:src="@drawable/preview_*"` instead of
receiving a bitmap from code. The TextClocks are the same widgets in the same
places, so the tile in the picker and the widget on the home screen are laid out
by the same XML. The static PNGs are drawn with `liveClock = true`, so they carry
no painted date or clock; the tile's TextClocks draw those, live, exactly once.

## Signing

The signing keystore is kept in the Vault and deliberately not included in this repository. A release build reads its password from the `PIXELCAST_STORE_PASSWORD` and `PIXELCAST_KEY_PASSWORD` environment variables, or the matching Gradle properties. `keystore.properties` is ignored by Git; `keystore.properties.example` is only a local template.
