/**
 * 天九 · Cloudflare Worker 入口
 *
 * - 静态页面：Next.js 导出的 out/（通过 assets 绑定）
 * - /health、/api/stats
 * - /ws：WebSocket 升级，转发给 Durable Object（全部房间状态都在 DO 里）
 *
 * 同一域名同时提供页面和 WebSocket，前端用同源 wss:// 连接。
 */

import { GameServer, type Env } from './game-do';

export type { Env };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/health' || url.pathname === '/healthz') {
      return new Response('ok', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }

    if (url.pathname === '/api/stats') {
      const stub = env.GAME_SERVER.get(env.GAME_SERVER.idFromName('main'));
      return stub.fetch(new Request('https://do/api/stats'));
    }

    // WebSocket：前端连 /ws
    if (url.pathname === '/ws') {
      const stub = env.GAME_SERVER.get(env.GAME_SERVER.idFromName('main'));
      return stub.fetch(request);
    }

    // 兼容：根路径带 upgrade 头也当 WebSocket
    if (request.headers.get('upgrade') === 'websocket') {
      const stub = env.GAME_SERVER.get(env.GAME_SERVER.idFromName('main'));
      return stub.fetch(request);
    }

    // 其它路径交给静态资源
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

export { GameServer };
