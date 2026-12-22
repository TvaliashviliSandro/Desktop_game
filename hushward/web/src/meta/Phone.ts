// Phone integration: the Android back button opens / closes the pause menu (Capacitor App plugin),
// and the game pauses when the app goes to the background (visibilitychange covers both the
// WebView and browsers; the App plugin's appStateChange is a second signal on Android).
import { Capacitor } from '@capacitor/core';

export interface PhoneHooks {
  back(): void;
  background(): void;
  foreground(): void;
}

export function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function installPhone(h: PhoneHooks): Promise<void> {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') h.background();
    else h.foreground();
  });
  window.addEventListener('pagehide', () => h.background());
  if (!isNative()) return;
  try {
    const { App } = await import('@capacitor/app');
    await App.addListener('backButton', () => h.back());
    await App.addListener('appStateChange', ({ isActive }) => (isActive ? h.foreground() : h.background()));
  } catch (e) {
    console.warn('Capacitor App plugin unavailable', e);
  }
}

export async function exitApp(): Promise<void> {
  if (!isNative()) return;
  try {
    const { App } = await import('@capacitor/app');
    await App.exitApp();
  } catch {
    /* ignore */
  }
}
