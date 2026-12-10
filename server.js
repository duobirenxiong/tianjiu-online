/**
 * 天九 Node.js LAN Server - Windows局域网测试版
 * 
 * 功能：
 *   - HTTP服务 (port 3000): 提供前端静态页面
 *   - WebSocket服务 (port 3003): 游戏通信中继（房主↔客户端）
 *   - UDP广播 (port 3004): 房主发现广播（安卓客户端也能发现）
 * 
 * 使用：
 *   1. 安装依赖: npm install
 *   2. 启动: node server.js
 *   3. 浏览器打开: http://localhost:3000
 *   4. 其他机器打开: http://<本机IP>:3000
 * 
 * 架构：
 *   - 房主通过浏览器WebSocket连接到本服务(register-host)
 *   - 客户端通过浏览器WebSocket连接到本服务(join/reconnect)
 *   - 服务中继消息：房主→客户端、客户端→房主
 *   - 对客户端而言，消息格式与安卓版完全一致
 *   - UDP广播格式与安卓版一致，安卓手机也能发现此服务器
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const dgram = require('dgram');
const { WebSocketServer } = require('ws');

// ==================== 配置 ====================
const HTTP_PORT = 3000;
const WS_PORT = 3003;
const DISCOVERY_PORT = 3004;
const BROADCAST_INTERVAL = 2000; // 2秒一次UDP广播
const STATIC_DIR = path.join(__dirname, 'out');

// ==================== 获取本机LAN IP ====================
function getLanIp() {
  const interfaces = require('os').networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      // 跳过内部/非IPv4/虚拟网卡
      if (iface.internal || iface.family !== 'IPv4') continue;
      if (name.startsWith('veth') || name.startsWith('docker') || name.startsWith('br-') || name.startsWith('virbr')) continue;
      return iface.address;
    }
  }
  return '127.0.0.1';
}

const LAN_IP = getLanIp();
console.log(`[Server] LAN IP: ${LAN_IP}`);

// ==================== HTTP静态服务 ====================
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

const httpServer = http.createServer((req, res) => {
  // CORS for development
  res.setHeader('Access-Control-Allow-Origin', '*');
  
  // v27: API endpoints for browser discovery
  if (req.url === '/api/host-info') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(hostConnection ? 
      { ip: LAN_IP, port: WS_PORT, hostName: hostName } : 
      { ip: null, port: null, hostName: null }
    ));
    return;
  }
  
  let filePath = req.url === '/' ? '/index.html' : req.url;
  filePath = path.join(STATIC_DIR, filePath);
  
  // Security: prevent directory traversal
  if (!filePath.startsWith(STATIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  
  fs.readFile(filePath, (err, data) => {
    if (err) {
      // Try with .html extension for Next.js routes
      const htmlPath = filePath + '.html';
      fs.readFile(htmlPath, (err2, data2) => {
        if (err2) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(data2);
      });
      return;
    }
    const ext = path.extname(filePath);
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(data);
  });
});

httpServer.listen(HTTP_PORT, () => {
  console.log(`[Server] HTTP server: http://localhost:${HTTP_PORT}`);
  console.log(`[Server] LAN access:  http://${LAN_IP}:${HTTP_PORT}`);
});

// ==================== WebSocket中继服务 ====================
let hostConnection = null;     // 房主的WebSocket连接
let hostName = '';             // 房主名称
let clients = new Map();       // connectionId → { ws, name }
let nextConnId = 1;            // 连接ID计数器

const wss = new WebSocketServer({ port: WS_PORT });

wss.on('connection', (ws) => {
  const connId = `conn-${nextConnId++}`;
  console.log(`[WS] New connection: ${connId}`);

  ws.on('message', (rawData) => {
    let msg;
    try {
      msg = JSON.parse(rawData.toString());
    } catch (e) {
      console.warn(`[WS] Parse error from ${connId}:`, e);
      return;
    }

    // ---- 房主发送的消息 ----
    if (ws === hostConnection) {
      switch (msg.type) {
        case 'send-to-client': {
          // 房主发给特定客户端: { type:'send-to-client', target:'conn-1', payload:{...} }
          const target = msg.target;
          const client = clients.get(target);
          if (client && client.ws.readyState === 1) {
            client.ws.send(JSON.stringify(msg.payload));
          }
          break;
        }
        case 'broadcast': {
          // 房主广播给所有客户端: { type:'broadcast', payload:{...} }
          const payloadStr = JSON.stringify(msg.payload);
          clients.forEach((client) => {
            if (client.ws.readyState === 1) {
              client.ws.send(payloadStr);
            }
          });
          break;
        }
        default:
          console.log(`[WS] Unknown host message type: ${msg.type}`);
      }
      return;
    }

    // ---- 客户端/房主注册的消息 ----
    switch (msg.type) {
      case 'register-host': {
        // 浏览器房主注册: { type:'register-host', name:'xxx' }
        if (hostConnection && hostConnection.readyState === 1) {
          ws.send(JSON.stringify({ type: 'host-error', message: '已有房主在线，请先等房主退出' }));
          return;
        }
        hostConnection = ws;
        hostName = msg.name || 'Host';
        console.log(`[WS] Host registered: ${hostName} (${connId})`);
        ws.send(JSON.stringify({ type: 'host-registered', connectionId: connId, ip: LAN_IP }));
        startBroadcast(hostName);
        break;
      }
      case 'stop-host': {
        // 房主主动停止
        if (ws === hostConnection) {
          console.log(`[WS] Host stopped: ${hostName}`);
          hostConnection = null;
          hostName = '';
          stopBroadcast();
          // 通知所有客户端房主已退出
          clients.forEach((client) => {
            if (client.ws.readyState === 1) {
              client.ws.send(JSON.stringify({ type: 'host-disconnected' }));
            }
          });
        }
        break;
      }
      case 'join': {
        // 客户端加入: { type:'join', name:'xxx' }
        clients.set(connId, { ws, name: msg.name || 'Player' });
        console.log(`[WS] Client joined: ${msg.name} (${connId})`);
        // 转发给房主
        if (hostConnection && hostConnection.readyState === 1) {
          hostConnection.send(JSON.stringify({
            type: 'client-message',
            connectionId: connId,
            message: JSON.stringify(msg)
          }));
        }
        break;
      }
      case 'reconnect': {
        // 客户端重连: { type:'reconnect', name:'xxx', originalSeat:N }
        clients.set(connId, { ws, name: msg.name || 'Player' });
        console.log(`[WS] Client reconnect: ${msg.name} (${connId}) seat=${msg.originalSeat}`);
        if (hostConnection && hostConnection.readyState === 1) {
          hostConnection.send(JSON.stringify({
            type: 'client-message',
            connectionId: connId,
            message: JSON.stringify(msg)
          }));
        }
        break;
      }
      default: {
        // 其他游戏消息，转发给房主
        if (hostConnection && hostConnection.readyState === 1) {
          hostConnection.send(JSON.stringify({
            type: 'client-message',
            connectionId: connId,
            message: JSON.stringify(msg)
          }));
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    console.log(`[WS] Connection closed: ${connId}`);
    if (ws === hostConnection) {
      hostConnection = null;
      hostName = '';
      stopBroadcast();
      // 通知所有客户端房主已断开
      clients.forEach((client) => {
        if (client.ws.readyState === 1) {
          client.ws.send(JSON.stringify({ type: 'host-disconnected' }));
        }
      });
      console.log('[WS] Host disconnected, broadcast stopped');
    } else if (clients.has(connId)) {
      clients.delete(connId);
      // 通知房主客户端断开
      if (hostConnection && hostConnection.readyState === 1) {
        hostConnection.send(JSON.stringify({
          type: 'client-disconnected',
          connectionId: connId
        }));
      }
    }
  });

  ws.on('error', (err) => {
    console.warn(`[WS] Error on ${connId}:`, err.message);
  });
});

console.log(`[Server] WebSocket server on port ${WS_PORT}`);

// ==================== UDP广播（安卓发现机制兼容） ====================
let broadcastSocket = null;
let broadcastTimer = null;

function startBroadcast(name) {
  if (broadcastSocket) return; // 已在广播
  
  try {
    broadcastSocket = dgram.createSocket('udp4');
    broadcastSocket.bind(() => {
      broadcastSocket.setBroadcast(true);
      
      const msg = JSON.stringify({ hostIp: LAN_IP, hostPort: WS_PORT, hostName: name });
      const msgBuf = Buffer.from(msg);
      
      broadcastTimer = setInterval(() => {
        // 广播到255.255.255.255和子网广播地址
        broadcastSocket.send(msgBuf, DISCOVERY_PORT, '255.255.255.255', (err) => {
          if (err) console.warn('[UDP] Broadcast error:', err.message);
        });
        // 子网广播（192.168.x.x/24 → 192.168.x.255）
        const parts = LAN_IP.split('.');
        if (parts.length === 4) {
          const subnetBroadcast = `${parts[0]}.${parts[1]}.${parts[2]}.255`;
          broadcastSocket.send(msgBuf, DISCOVERY_PORT, subnetBroadcast);
        }
      }, BROADCAST_INTERVAL);
      
      console.log(`[UDP] Broadcast started: ${name} @ ${LAN_IP}:${WS_PORT}`);
    });
  } catch (e) {
    console.warn('[UDP] Broadcast start error:', e.message);
  }
}

function stopBroadcast() {
  if (broadcastTimer) {
    clearInterval(broadcastTimer);
    broadcastTimer = null;
  }
  if (broadcastSocket) {
    try { broadcastSocket.close(); } catch {}
    broadcastSocket = null;
  }
  console.log('[UDP] Broadcast stopped');
}

// ==================== 启动完成 ====================
console.log('\n========================================');
console.log('  天九 LAN Server - Windows局域网测试版');
console.log('========================================');
console.log(`  本机浏览器: http://localhost:${HTTP_PORT}`);
console.log(`  其他机器:   http://${LAN_IP}:${HTTP_PORT}`);
console.log(`  WebSocket:  ws://${LAN_IP}:${WS_PORT}`);
console.log(`  UDP广播:    port ${DISCOVERY_PORT} (安卓可发现)`);
console.log('========================================\n');
