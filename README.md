# Pixelcast

Pixelcast is a pixel-art weather app with an interactive web card and Android home-screen widgets.

- Web app: [castpixel.vercel.app](https://castpixel.vercel.app/)
- Android download page and install notes: [`download/`](download/)
- Android 2.15 APK: [`download/pixelcast-2.15.apk`](download/pixelcast-2.15.apk)

## Build the Android release

The 2.15 source is in [`android/pixelcast-android-2.15-src.tar.gz`](android/pixelcast-android-2.15-src.tar.gz). It includes the Gradle project and `keystore.properties.example`.

You need JDK 17 and Android SDK Platform 34. From the repository root, extract the archive and enter its project directory:

```sh
tar -xzf android/pixelcast-android-2.15-src.tar.gz
cd pixelcast-android-2.15
```

Set `JAVA_HOME` and `ANDROID_HOME` for your local JDK and SDK. A signed release also needs the Pixelcast signing keystore and passwords. The keystore is kept in the Vault and is not included in the repository or source archive. Keep your local keystore out of Git. The build reads passwords from `PIXELCAST_STORE_PASSWORD` and `PIXELCAST_KEY_PASSWORD` environment variables, or the matching Gradle properties. `keystore.properties` is ignored; `keystore.properties.example` is a local template. Put the keystore at its default path, `keystore/pixelcast.jks`, or set `storeFile` in the local properties file.

Build from the extracted Android project directory:

```sh
gradle :app:assembleRelease
```

## Windows build

- App: [`Pixelcast-windows-x64.zip`](Pixelcast-windows-x64.zip)
- Source: [`pixelcast-desktop-src.zip`](pixelcast-desktop-src.zip)

The repository uses the [MIT License](LICENSE). The Android signing key is excluded from the repository.
