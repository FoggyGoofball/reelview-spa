import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.reelview.app',
  appName: 'ReelView',
  webDir: 'www',
  server: {
    url: 'https://foggygoofball.github.io/reelview-spa/',
    cleartext: false,
    androidScheme: 'https'
  }
};

export default config;
