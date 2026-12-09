// app.json holds the config; this file only adds settings that need a comment (JSON has none).
import type { ConfigContext, ExpoConfig } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  android: {
    ...config.android,
    // Predictive back stays off. React Native 0.88 registers its back handler only on Android 16+
    // (targetSdk 36 and device SDK 36), so with this on, back on Android 13-15 skips the app's own
    // navigation and closes the app from any chat or sheet. React Native's handler gives no
    // predictive animation either, so turning it on would gain nothing on Android 16.
    predictiveBackGestureEnabled: false,
  },
});
