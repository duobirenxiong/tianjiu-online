/**
 * Durable Objects 的 WebSocket Hibernation API 类型补充。
 *
 * wrangler 生成的 worker-configuration.d.ts 里只有 acceptWebSocket/getWebSockets，
 * 没有 onWebSocketMessage / onWebSocketClose / onWebSocketError 这三个 handler，
 * 这里补上声明（运行时是官方支持的 API）。
 */

declare global {
  interface DurableObjectState {
    onWebSocketMessage(
      handler: (ws: WebSocket, message: string | ArrayBuffer) => void | Promise<void>,
    ): void;
    onWebSocketClose(
      handler: (ws: WebSocket, code: number, reason: string) => void | Promise<void>,
    ): void;
    onWebSocketError(
      handler: (ws: WebSocket) => void | Promise<void>,
    ): void;
  }
}

export {};
