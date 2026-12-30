// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore -- install with: npm install && npx cap add android && npx cap add ios
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.mediward.app',
  appName: 'MediWard',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    // From Android 15 on, apps are drawn behind the phone's own bars. This keeps
    // every screen between them. (Off by default until Capacitor 8.)
    adjustMarginsForEdgeToEdge: 'auto',
  },
  plugins: {
    // The only place that sets the look of the phone's top bar: light icons on dark.
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#1e293b',
    },
    SplashScreen: {
      launchShowDuration: 2000,
      backgroundColor: '#1e293b',
      showSpinner: false,
    },
    Keyboard: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      resize: 'body' as any,    // KeyboardResize.Body — WebView body shrinks; CSS handles remaining layout
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      style: 'dark' as any,     // KeyboardStyle.Dark
      resizeOnFullScreen: true,
    },
  },
};

export default config;
