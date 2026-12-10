import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.tianjiu.poker213',
  appName: '天九2.21',
  webDir: 'out',
  server: {
    androidScheme: 'http',  // WebView用http加载，避免混合内容拦截LAN的HTTP请求
  },
  plugins: {
    CapacitorHttp: {
      enabled: true,  // fetch走原生HTTP栈，绕过WebView限制
    },
  },
};

export default config;
