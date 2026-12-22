import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.hushward.web',
  appName: 'Hushward',
  webDir: 'dist',
  backgroundColor: '#0b1020',
  android: {
    // Game is landscape-only; orientation + immersive mode are set natively
    // (AndroidManifest sensorLandscape, MainActivity hides system bars).
    allowMixedContent: false,
    captureInput: false,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
