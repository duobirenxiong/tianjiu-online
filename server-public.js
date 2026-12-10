/**
 * 天九 公网中继服务器 (Koyeb / Cloudflare 部署版)
 *
 * 与 server.js 的区别：
 *   - 只监听一个端口（Koyeb 注入的 process.env.PORT）
 *   - HTTP 与 WebSocket 共用同一个端口，自动支持 Cloudflare / Koyeb 的 HTTPS/WSS
 *   - 不再使用 UDP 广播（公网无法广播），改为 GET /api/host-info 供浏览器轮询
 *   - 可选：如果存在 out/ 静态导出目录，也直接提供前端页面（单服务部署）
 *
 * 环境变量：
 *   PORT              Koyeb 自动注入，默认 8000
 *   PUBLIC_BASE_URL   可选，例如 https://tianjiu-relay.koyeb.app
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 8000;
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
const STATIC_DIR = path.join(__dirname, 'out');

// ==================== 房主 / 客户端状态 ====================
let hostConnection = null; // { ws, name, connId }
let hostName = '';
const clients = new Map(); // connId -> { ws, name }
let nextConnId = 1;

function newConnId() {
  return `conn-${nextConnId++}`;
}

function isOpen(ws) {
  return ws && ws.readyState === 1;
}

// ==================== HTTP ====================
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

function getPublicWsUrl(req) {
  if (PUBLIC_BASE_URL) {
    return PUBLIC_BASE_URL.replace(/^http/i, 'ws');
  }
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim()
    || (req.socket.encrypted ? 'https' : 'http');
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  return `${proto === 'https' ? 'wss' : 'ws'}://${host}`;
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function serveStatic(req, res) {
  if (!fs.existsSync(STATIC_DIR)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found (frontend is served by Cloudflare Pages)');
    return;
  }

  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  let filePath = path.normalize(path.join(STATIC_DIR, urlPath === '/' ? 'index.html' : urlPath));
  if (!filePath.startsWith(STATIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  const tryRead = (p, fallback) => {
    fs.readFile(p, (err, data) => {
      if (!err) {
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[path.extname(p)] || 'application/octet-stream',
          'Cache-Control': p.endsWith('.html') ? 'no-cache' : 'public, max-age=31536000, immutable',
        });
        res.end(data);
        return;
      }
      if (fallback) fallback();
      else {
        res.writeHead(404);
        res.end('Not Found');
      }
    });
  };

  tryRead(filePath, () => {
    // Next.js 静态导出：/foo -> /foo.html，未知路径回落 index.html
    tryRead(`${filePath}.html`, () => tryRead(path.join(STATIC_DIR, '404.html'), () => tryRead(path.join(STATIC_DIR, 'index.html'))));
  });
}

const httpServer = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  if (url === '/health' || url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('ok');
    return;
  }

  if (url === '/api/host-info') {
    // 只有房主 WebSocket 真正还活着才算在线，避免进程异常后仍显示房间
    if (isOpen(hostConnection && hostConnection.ws)) {
      sendJson(res, 200, {
        online: true,
        hostName,
        connectionId: hostConnection.connId,
        wsUrl: getPublicWsUrl(req),
      });
    } else {
      sendJson(res, 200, { online: false, hostName: null, wsUrl: getPublicWsUrl(req) });
    }
    return;
  }

  if (url === '/api/stats') {
    sendJson(res, 200, {
      online: isOpen(hostConnection && hostConnection.ws),
      hostName: hostName || null,
      clients: clients.size,
    });
    return;
  }

  serveStatic(req, res);
});

// ==================== WebSocket ====================
const wss = new WebSocketServer({ server: httpServer });

wss.on('connection', (ws, req) => {
  const connId = newConnId();
  ws.isAlive = true;
  console.log(`[WS] New connection: ${connId}`);

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  const forwardToHost = (msg) => {
    if (!isOpen(hostConnection && hostConnection.ws)) return false;
    hostConnection.ws.send(JSON.stringify({
      type: 'client-message',
      connectionId: connId,
      message: JSON.stringify(msg),
    }));
    return true;
  };

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch (e) {
      return;
    }

    // ---- 房主 -> 客户端 ----
    if (hostConnection && ws === hostConnection.ws) {
      switch (msg.type) {
        case 'send-to-client': {
          const client = clients.get(msg.target);
          if (client && isOpen(client.ws)) {
            client.ws.send(JSON.stringify(msg.payload));
          }
          break;
        }
        case 'broadcast': {
          const payload = JSON.stringify(msg.payload);
          clients.forEach((client) => {
            if (isOpen(client.ws)) client.ws.send(payload);
          });
          break;
        }
        case 'stop-host': {
          unregisterHost('房主已关闭房间', ws);
          break;
        }
        default:
          console.log(`[WS] Unknown host message type: ${msg.type}`);
      }
      return;
    }

    // ---- 客户端 / 房主注册 ----
    switch (msg.type) {
      case 'register-host': {
        if (isOpen(hostConnection && hostConnection.ws)) {
          ws.send(JSON.stringify({ type: 'host-error', message: '已有房主在线，请稍后再试' }));
          return;
        }
        hostConnection = { ws, name: msg.name || 'Host', connId };
        hostName = msg.name || 'Host';
        console.log(`[WS] Host registered: ${hostName} (${connId})`);
        ws.send(JSON.stringify({
          type: 'host-registered',
          connectionId: connId,
          ip: req.headers.host || '',
          wsUrl: getPublicWsUrl(req),
        }));
        break;
      }
      case 'stop-host': {
        if (hostConnection && ws === hostConnection.ws) unregisterHost('房主已关闭房间', ws);
        break;
      }
      case 'join':
      case 'reconnect': {
        const isNew = !clients.has(connId);
        clients.set(connId, { ws, name: msg.name || 'Player' });
        console.log(`[WS] ${msg.type}: ${msg.name} (${connId}) seat=${msg.originalSeat ?? '-'}`);

        if (!isOpen(hostConnection && hostConnection.ws)) {
          // 房主不在线时明确告知客户端，避免一直停在牌桌等待
          ws.send(JSON.stringify({
            type: 'host-disconnected',
            data: { message: '房主不在线，请回到大厅重新加入' },
          }));
          break;
        }

        if (isNew) {
          hostConnection.ws.send(JSON.stringify({ type: 'client-connected', connectionId: connId }));
        }
        forwardToHost(msg);
        break;
      }
      default: {
        // 客户端游戏消息（lead-play / follow-play / app-ping ...）全部转发给房主
        forwardToHost(msg);
        break;
      }
    }
  });

  ws.on('close', () => {
    console.log(`[WS] Connection closed: ${connId}`);
    if (hostConnection && ws === hostConnection.ws) {
      unregisterHost('房主已断开连接', ws);
      return;
    }
    if (clients.has(connId)) {
      clients.delete(connId);
      if (isOpen(hostConnection && hostConnection.ws)) {
        hostConnection.ws.send(JSON.stringify({ type: 'client-disconnected', connectionId: connId }));
      }
    }
  });

  ws.on('error', (err) => {
    console.warn(`[WS] Error on ${connId}:`, err.message);
  });
});

function unregisterHost(reason, ws) {
  if (!hostConnection || hostConnection.ws !== ws) return;
  const stoppedName = hostName;
  hostConnection = null;
  hostName = '';
  clients.forEach((client) => {
    if (isOpen(client.ws)) {
      client.ws.send(JSON.stringify({ type: 'host-disconnected', data: { message: reason } }));
    }
  });
  console.log(`[WS] Host stopped: ${stoppedName} (${reason})`);
}

// 心跳：清理 Cloudflare / 负载均衡器留下的半开连接
const heartbeat = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) {
      ws.terminate();
      return;
    }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  });
}, 30000);

wss.on('close', () => clearInterval(heartbeat));

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`[Server] HTTP + WebSocket listening on 0.0.0.0:${PORT}`);
  console.log(`[Server] Health check: http://localhost:${PORT}/health`);
});

function shutdown() {
  console.log('[Server] Shutting down...');
  clearInterval(heartbeat);
  wss.close();
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
