# Toolchain for building the Android app. Use: `source mobile/env.sh` (from any folder).
# JDK 17 comes from mise; the Android SDK is the one Android Studio installed.

export JAVA_HOME="$(mise where java@temurin-17)"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
# The phone emulator made for this app (see README.md).
export HCV_AVD="hcv-phone"
