// Capacitor LanGame Plugin - TypeScript interface
// 照搬成功APK的Java-WebSocket + UDP广播方案
// 插件名: LanGame, 方法与成功APK完全一致

import { registerPlugin } from '@capacitor/core';

export interface HostDiscoveredEvent {
  hostIp: string;
  hostPort: number;
  hostName: string;
}

export interface ClientConnectedEvent {
  connectionId: string;
}

export interface ClientDisconnectedEvent {
  connectionId: string;
}

export interface ClientMessageEvent {
  connectionId: string;
  message: string;
}

export interface LanGamePlugin {
  // 服务器管理
  startServer(options: { port?: number }): Promise<{ port: number }>;
  stopServer(): Promise<void>;
  sendToClient(options: { connectionId: string; message: string }): Promise<void>;
  broadcastToClients(options: { message: string }): Promise<void>;

  // 发现机制（UDP广播）
  startDiscovery(options: { discoveryPort?: number }): Promise<void>;
  stopDiscovery(): Promise<void>;
  startBroadcast(options: { port?: number; name?: string; discoveryPort?: number }): Promise<void>;
  stopBroadcast(): Promise<void>;

  // 网络信息
  getLocalIp(): Promise<{ ip: string }>;

  // v28: 线下版防掉线锁（WiFi锁+亮屏锁）
  acquireLocks(): Promise<{ wifiLocked: boolean; screenLocked: boolean }>;
  releaseLocks(): Promise<void>;

  // 事件监听
  addListener(eventName: 'onHostDiscovered', listenerFunc: (event: HostDiscoveredEvent) => void): Promise<any>;
  addListener(eventName: 'onClientConnected', listenerFunc: (event: ClientConnectedEvent) => void): Promise<any>;
  addListener(eventName: 'onClientDisconnected', listenerFunc: (event: ClientDisconnectedEvent) => void): Promise<any>;
  addListener(eventName: 'onClientMessage', listenerFunc: (event: ClientMessageEvent) => void): Promise<any>;
}

const LanGame = registerPlugin<LanGamePlugin>('LanGame');

export default LanGame;
