// 天九扑克牌 - 网络抽象层
// 安卓: Capacitor原生插件 (Java-WebSocket + UDP广播)
// Windows浏览器: Node.js中继服务器 (WebSocket + UDP广播)
// 主机: 原生LanGame.startServer 或 浏览器WebSocket连接Node.js服务器(register-host)
// 客户端: 浏览器WebSocket连接主机/ws服务器

import LanGame from './capacitor-plugins';

export type NetworkMode = 'offline' | 'host' | 'client';
export type HostSource = 'native' | 'browser';  // v27: 主机来源

export interface HostInfo {
  ip: string;
  port: number;
  hostName: string;
  /** v29: 完整 WebSocket 地址（公网中继） */
  wsUrl?: string;
}

function isNative(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as any).Capacitor;
  if (!cap) return false;
  // @capacitor/core 在普通浏览器里也会注入 window.Capacitor，需检查平台
  if (typeof cap.isNativePlatform === 'function') return !!cap.isNativePlatform();
  if (typeof cap.getPlatform === 'function') return cap.getPlatform() !== 'web';
  return false;
}

/**
 * 读取中继服务器地址，优先级：
 * 1. 运行时 window.__TIANJIU_RELAY_URL__（可在部署后通过额外脚本覆盖）
 * 2. 构建时写入 <meta name="tianjiu-relay-url">（Cloudflare Pages 环境变量）
 * 3. 构建时 NEXT_PUBLIC_RELAY_URL
 */
function getConfiguredRelayUrl(): string {
  if (typeof window !== 'undefined') {
    const runtimeUrl = (window as any).__TIANJIU_RELAY_URL__;
    if (typeof runtimeUrl === 'string' && runtimeUrl.trim()) {
      return runtimeUrl.trim().replace(/\/+$/, '');
    }
    const meta = document.querySelector('meta[name="tianjiu-relay-url"]');
    const content = meta?.getAttribute('content')?.trim();
    if (content) return content.replace(/\/+$/, '');
  }
  const envUrl = (process.env.NEXT_PUBLIC_RELAY_URL || '').trim().replace(/\/+$/, '');
  return envUrl;
}

/**
 * GameNetwork - 局域网对战网络层
 * v27: 新增浏览器主机模式（WebSocket连接Node.js中继服务器）
 */
export class GameNetwork {
  private mode: NetworkMode = 'offline';
  private hostSource: HostSource = 'native';  // v27
  private hostIp: string = '';
  private hostPort: number = 3003;
  private myNickname: string = '';
  private myConnectionId: string = '';
  private deviceIp: string = '';

  // 客户端模式的浏览器WebSocket
  private clientWs: WebSocket | null = null;
  private clientWsConnected: boolean = false;

  // v27: 浏览器主机模式的WebSocket（连接到Node.js中继服务器）
  private browserHostWs: WebSocket | null = null;
  private browserHostConnected: boolean = false;
  private browserHostConnId: string = '';

  // 主机模式：监听器回调
  private onClientConnectedCb: ((connectionId: string) => void) | null = null;
  private onClientDisconnectedCb: ((connectionId: string) => void) | null = null;
  private onClientMessageCb: ((connectionId: string, message: string) => void) | null = null;

  // 客户端模式：状态接收回调
  private onStateUpdateCb: ((data: any) => void) | null = null;
  private onLobbyUpdateCb: ((data: any) => void) | null = null;
  private onJoinResultCb: ((data: any) => void) | null = null;
  private onErrorCb: ((message: string) => void) | null = null;
  private onDisconnectedCb: (() => void) | null = null;

  // ==================== Host Mode (Native Capacitor) ====================

  async startHost(nickname: string): Promise<string> {
    this.mode = 'host';
    this.hostSource = 'native';
    this.myNickname = nickname;

    if (!isNative()) return '';

    try {
      const { port } = await LanGame.startServer({ port: 3003 });
      this.hostPort = port;
      console.log('[Network] WS server started on port', port);

      await LanGame.startBroadcast({ port, name: nickname, discoveryPort: 3004 });
      console.log('[Network] UDP broadcast started');

      const { ip } = await LanGame.getLocalIp();
      this.deviceIp = ip;
      console.log('[Network] Device IP:', ip);

      await LanGame.addListener('onClientConnected', (event) => {
        console.log('[Network] Client connected:', event.connectionId);
        if (this.onClientConnectedCb) this.onClientConnectedCb(event.connectionId);
      });

      await LanGame.addListener('onClientDisconnected', (event) => {
        console.log('[Network] Client disconnected:', event.connectionId);
        if (this.onClientDisconnectedCb) this.onClientDisconnectedCb(event.connectionId);
      });

      await LanGame.addListener('onClientMessage', (event) => {
        if (this.onClientMessageCb) this.onClientMessageCb(event.connectionId, event.message);
      });

      return ip;
    } catch (e) {
      console.error('[Network] Start host failed:', e);
      this.mode = 'offline';
      return '';
    }
  }

  // ==================== Host Mode (Browser WebSocket to Relay) ====================

  async startBrowserHost(nickname: string, serverUrl?: string): Promise<string> {
    this.mode = 'host';
    this.hostSource = 'browser';
    this.myNickname = nickname;

    // v29: 支持传入完整 ws(s):// 地址；兼容旧的 ip:port 形式
    const fallbackHost = typeof window !== 'undefined' ? (window.location.hostname || 'localhost') : 'localhost';
    const wsUrl = serverUrl && /^wss?:\/\//i.test(serverUrl)
      ? serverUrl
      : `ws://${serverUrl || fallbackHost}:3003`;
    this.hostIp = wsUrl;
    this.hostPort = 3003;
    this.deviceIp = wsUrl;

    console.log('[Network-Browser] Host connecting to', wsUrl);

    return new Promise((resolve, reject) => {
      try {
        this.browserHostWs = new WebSocket(wsUrl);
      } catch (e) {
        this.mode = 'offline';
        reject(new Error('WebSocket创建失败'));
        return;
      }

      const timeout = setTimeout(() => {
        if (!this.browserHostConnected && this.browserHostWs) {
          this.browserHostWs.close();
          this.browserHostWs = null;
          this.mode = 'offline';
          reject(new Error('连接超时'));
        }
      }, 10000);

      this.browserHostWs.onopen = () => {
        clearTimeout(timeout);
        this.browserHostConnected = true;
        console.log('[Network-Browser] Host WS connected');
        // 发送register-host消息
        this.browserHostWs!.send(JSON.stringify({ type: 'register-host', name: nickname }));
      };

      this.browserHostWs.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          this.handleBrowserHostMessage(msg);
        } catch (e) {
          console.warn('[Network-Browser] Parse error:', e);
        }
      };

      this.browserHostWs.onclose = () => {
        clearTimeout(timeout);
        this.browserHostConnected = false;
        this.browserHostWs = null;
        console.log('[Network-Browser] Host WS closed');
        if (this.mode === 'host' && this.hostSource === 'browser') {
          this.mode = 'offline';
          if (this.onDisconnectedCb) this.onDisconnectedCb();
        }
      };

      this.browserHostWs.onerror = () => {
        clearTimeout(timeout);
        if (!this.browserHostConnected) {
          this.browserHostWs = null;
          this.mode = 'offline';
          reject(new Error('无法连接到Node.js服务器'));
        }
      };

      // 等待host-registered确认后resolve
      const checkRegistered = setInterval(() => {
        if (this.browserHostConnId) {
          clearInterval(checkRegistered);
          resolve(this.deviceIp);
        }
      }, 100);

      // 5秒超时（如果没收到host-registered）
      setTimeout(() => {
        clearInterval(checkRegistered);
        if (!this.browserHostConnId) {
          reject(new Error('注册房主超时'));
        }
      }, 5000);
    });
  }

  private handleBrowserHostMessage(msg: any) {
    switch (msg.type) {
      case 'host-registered': {
        // Node.js服务器确认房主注册
        this.browserHostConnId = msg.connectionId;
        this.deviceIp = msg.ip || this.hostIp;
        console.log('[Network-Browser] Host registered, connId:', this.browserHostConnId, 'ip:', this.deviceIp);
        break;
      }
      case 'host-error': {
        console.error('[Network-Browser] Host error:', msg.message);
        if (this.onErrorCb) this.onErrorCb(msg.message);
        break;
      }
      case 'client-connected': {
        // 新客户端连接（Node.js服务器转发）
        console.log('[Network-Browser] Client connected:', msg.connectionId);
        if (this.onClientConnectedCb) this.onClientConnectedCb(msg.connectionId);
        // 客户端连接后，Node.js服务器会把客户端的join/reconnect消息作为client-message转发
        // 所以不需要在这里额外处理join消息
        break;
      }
      case 'client-disconnected': {
        console.log('[Network-Browser] Client disconnected:', msg.connectionId);
        if (this.onClientDisconnectedCb) this.onClientDisconnectedCb(msg.connectionId);
        break;
      }
      case 'client-message': {
        // 客户端游戏消息（Node.js服务器转发）
        if (this.onClientMessageCb) this.onClientMessageCb(msg.connectionId, msg.message);
        break;
      }
    }
  }

  // ==================== Host Mode - Common ====================

  async stopHost(): Promise<void> {
    if (this.hostSource === 'browser' && this.browserHostWs) {
      try {
        this.browserHostWs.send(JSON.stringify({ type: 'stop-host' }));
      } catch {}
      const ws = this.browserHostWs;
      // 给 stop-host 留一点发送时间，再关闭连接
      setTimeout(() => { try { ws.close(); } catch {} }, 100);
      this.browserHostWs = null;
      this.browserHostConnected = false;
      this.browserHostConnId = '';
    } else if (isNative()) {
      try {
        await LanGame.stopBroadcast();
        await LanGame.stopServer();
      } catch (e) {
        console.warn('[Network] Stop host error:', e);
      }
    }
    this.mode = 'offline';
    this.hostSource = 'native';
  }

  async sendToClient(connectionId: string, message: object): Promise<void> {
    if (this.mode !== 'host') return;
    
    if (this.hostSource === 'browser' && this.browserHostWs && this.browserHostConnected) {
      try {
        this.browserHostWs.send(JSON.stringify({ 
          type: 'send-to-client', 
          target: connectionId, 
          payload: message 
        }));
      } catch (e) {
        console.warn('[Network-Browser] sendToClient error:', e);
      }
    } else if (isNative()) {
      try {
        await LanGame.sendToClient({ connectionId, message: JSON.stringify(message) });
      } catch (e) {
        console.warn('[Network] sendToClient error:', e);
      }
    }
  }

  async broadcastToClients(message: object): Promise<void> {
    if (this.mode !== 'host') return;
    
    if (this.hostSource === 'browser' && this.browserHostWs && this.browserHostConnected) {
      try {
        this.browserHostWs.send(JSON.stringify({ 
          type: 'broadcast', 
          payload: message 
        }));
      } catch (e) {
        console.warn('[Network-Browser] broadcast error:', e);
      }
    } else if (isNative()) {
      try {
        await LanGame.broadcastToClients({ message: JSON.stringify(message) });
      } catch (e) {
        console.warn('[Network] broadcast error:', e);
      }
    }
  }

  // ==================== Client Mode ====================

  async joinHost(hostIp: string, hostPort: number, nickname: string): Promise<void> {
    this.mode = 'client';
    this.myNickname = nickname;
    this.hostIp = hostIp;
    this.hostPort = hostPort;

    return new Promise((resolve, reject) => {
      const wsUrl = /^wss?:\/\//i.test(hostIp)
        ? hostIp
        : typeof window !== 'undefined' && window.location.protocol === 'https:'
          ? `wss://${hostIp}${hostPort && hostPort !== 443 ? `:${hostPort}` : ''}`
          : `ws://${hostIp}:${hostPort}`;
      console.log('[Network] Client connecting to', wsUrl);

      try {
        this.clientWs = new WebSocket(wsUrl);
      } catch (e) {
        reject(new Error('WebSocket创建失败'));
        return;
      }

      const timeout = setTimeout(() => {
        if (!this.clientWsConnected && this.clientWs) {
          this.clientWs.close();
          reject(new Error('连接超时'));
        }
      }, 10000);

      this.clientWs.onopen = () => {
        clearTimeout(timeout);
        this.clientWsConnected = true;
        console.log('[Network] Client WS connected');
        this.clientWs!.send(JSON.stringify({ type: 'join', name: nickname }));
        resolve();
      };

      this.clientWs.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          this.handleClientMessage(msg);
        } catch (e) {
          console.warn('[Network] Parse message error:', e);
        }
      };

      this.clientWs.onclose = () => {
        clearTimeout(timeout);
        this.clientWsConnected = false;
        console.log('[Network] Client WS closed');
        if (this.onDisconnectedCb) this.onDisconnectedCb();
      };

      this.clientWs.onerror = () => {
        clearTimeout(timeout);
        if (!this.clientWsConnected) {
          reject(new Error('无法连接到主机'));
        }
      };
    });
  }

  private handleClientMessage(msg: any) {
    switch (msg.type) {
      case 'lobby-update':
        if (this.onLobbyUpdateCb) this.onLobbyUpdateCb(msg.data);
        break;
      case 'game-state':
        if (this.onStateUpdateCb) this.onStateUpdateCb(msg.data);
        break;
      case 'replace-approved':
        if (this.onStateUpdateCb) this.onStateUpdateCb(msg.data);
        break;
      case 'join-error':
        if (this.onErrorCb) this.onErrorCb(msg.data?.message || '加入失败');
        break;
      case 'play-error':
        if (this.onErrorCb) this.onErrorCb(msg.data?.message || '出牌错误');
        break;
      case 'host-disconnected':
        // v27: Node.js服务器通知房主已退出
        console.log('[Network] Host disconnected');
        if (this.onDisconnectedCb) this.onDisconnectedCb();
        break;
    }
  }

  sendClientMessage(message: object): void {
    if (this.clientWs && this.clientWsConnected) {
      this.clientWs.send(JSON.stringify(message));
    }
  }

  disconnectClient(): void {
    if (this.clientWs) {
      try { this.clientWs.close(); } catch {}
      this.clientWs = null;
      this.clientWsConnected = false;
    }
    this.mode = 'offline';
  }

  // ==================== Discovery ====================

  private discoveryListener: any = null;

  async startDiscovery(onHostFound: (host: HostInfo) => void): Promise<void> {
    if (isNative()) {
      try {
        this.discoveryListener = await LanGame.addListener('onHostDiscovered', (event) => {
          onHostFound({
            ip: event.hostIp,
            port: event.hostPort,
            hostName: event.hostName,
          });
        });
        await LanGame.startDiscovery({ discoveryPort: 3004 });
        console.log('[Network] Discovery started');
      } catch (e) {
        console.warn('[Network] Discovery failed:', e);
      }
    }
    // v27: 浏览器模式不做UDP发现，由page.tsx的HTTP发现机制处理
  }

  async stopDiscovery(): Promise<void> {
    if (isNative()) {
      try {
        if (this.discoveryListener) {
          (this.discoveryListener as any).remove?.();
          this.discoveryListener = null;
        }
        await LanGame.stopDiscovery();
      } catch (e) {
        console.warn('[Network] Stop discovery error:', e);
      }
    }
  }

  // ==================== Browser Discovery (HTTP) ====================

  /**
   * v29: 中继服务器 HTTP 地址。
   * - 公网部署：构建时注入 NEXT_PUBLIC_RELAY_URL（Koyeb 应用地址）
   * - 同源部署：页面是 https 时直接使用当前域名
   * - 局域网：沿用原来的 http://<ip>:3000
   */
  static getRelayBaseUrl(): string {
    const envUrl = getConfiguredRelayUrl();
    if (envUrl) return envUrl;
    if (typeof window === 'undefined') return '';
    if (window.location.protocol === 'https:') return window.location.origin;
    // 同源 HTTP 部署（例如 server-public.js 的 8000 端口）
    if (window.location.port && window.location.port !== '3000') return window.location.origin;
    // 兼容原来的局域网 server.js（HTTP 3000 + WS 3003）
    return `http://${window.location.hostname || 'localhost'}:3000`;
  }

  /** v29: 中继服务器 WebSocket 地址（HTTPS 页面自动使用 wss://） */
  static getRelayWsUrl(): string {
    const envUrl = getConfiguredRelayUrl();
    if (envUrl) return envUrl.replace(/^http/i, 'ws');
    if (typeof window === 'undefined') return '';
    if (window.location.protocol === 'https:') return `wss://${window.location.host}`;
    if (window.location.port && window.location.port !== '3000') return `ws://${window.location.host}`;
    return `ws://${window.location.hostname || 'localhost'}:3003`;
  }

  /** 兼容旧调用：返回中继服务器主机名 */
  static getBrowserServerIp(): string {
    if (typeof window === 'undefined') return '';
    return window.location.hostname || 'localhost';
  }

  /**
   * v29: 查询中继服务器当前是否有房主在线。
   * 公网部署时不再依赖 UDP 广播，任何能打开网页的人都能发现房间。
   */
  static async checkBrowserHost(_serverIp?: string): Promise<HostInfo | null> {
    const base = GameNetwork.getRelayBaseUrl();
    if (!base) return null;
    try {
      const response = await fetch(`${base}/api/host-info`, { cache: 'no-store' });
      if (!response.ok) return null;
      const data = await response.json();
      if (data && (data.online || data.hostName)) {
        return {
          ip: '',
          port: 443,
          hostName: data.hostName || 'Host',
          wsUrl: data.wsUrl || GameNetwork.getRelayWsUrl(),
        };
      }
      return null;
    } catch (e) {
      console.warn('[Discovery-Browser] Check failed:', e);
      return null;
    }
  }

  // ==================== Callback Setters ====================

  setOnClientConnected(cb: (connectionId: string) => void) { this.onClientConnectedCb = cb; }
  setOnClientDisconnected(cb: (connectionId: string) => void) { this.onClientDisconnectedCb = cb; }
  setOnClientMessage(cb: (connectionId: string, message: string) => void) { this.onClientMessageCb = cb; }
  setOnStateUpdate(cb: (data: any) => void) { this.onStateUpdateCb = cb; }
  setOnLobbyUpdate(cb: (data: any) => void) { this.onLobbyUpdateCb = cb; }
  setOnError(cb: (message: string) => void) { this.onErrorCb = cb; }
  setOnDisconnected(cb: () => void) { this.onDisconnectedCb = cb; }

  // ==================== Getters ====================

  getMode(): NetworkMode { return this.mode; }
  isHost(): boolean { return this.mode === 'host'; }
  isClient(): boolean { return this.mode === 'client'; }
  isOffline(): boolean { return this.mode === 'offline'; }
  getHostSource(): HostSource { return this.hostSource; }  // v27
  getDeviceIp(): string { return this.deviceIp; }
  getMyNickname(): string { return this.myNickname; }
}
