/** 重连专项：房主刷新、局中重连恢复座位 */
const WebSocket = require('ws');
const URL = process.env.URL || 'ws://127.0.0.1:8020';

// 走代理访问公网时需要显式指定 agent（ws 不会自动读 HTTPS_PROXY）
const PROXY = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '';
const wsOpts = PROXY ? { agent: new (require('https-proxy-agent').HttpsProxyAgent)(PROXY) } : {};
const sleep = ms => new Promise(r => setTimeout(r, ms));

function raw(label) {
  const ws = new WebSocket(URL, wsOpts);
  const inbox = [];
  let cursor = 0;
  const waiters = [];
  ws.on('message', rawMsg => {
    const m = JSON.parse(rawMsg.toString());
    inbox.push(m);
    for (let i = waiters.length - 1; i >= 0; i--) {
      const w = waiters[i];
      for (let j = cursor; j < inbox.length; j++) {
        if (w.type === undefined || inbox[j].type === w.type) {
          cursor = j + 1;
          waiters.splice(i, 1);
          w.resolve(inbox[j]);
          break;
        }
      }
    }
  });
  const send = o => ws.send(JSON.stringify(o));
  const wait = (type, timeout = 8000) => new Promise((resolve, reject) => {
    for (let i = cursor; i < inbox.length; i++) {
      if (type === undefined || inbox[i].type === type) { cursor = i + 1; resolve(inbox[i]); return; }
    }
    const t = setTimeout(() => reject(new Error(`${label} timeout ${type}; recent: ${inbox.slice(-6).map(m => m.type)}`)), timeout);
    waiters.push({ type, resolve: m => { clearTimeout(t); resolve(m); } });
  });
  const open = () => new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  return { ws, send, wait, open, label };
}

(async () => {
  // ---- 场景 A：房主在大厅刷新，房间不能消失 ----
  const a1 = raw('a1');
  await a1.open();
  a1.send({ type: 'create-room', name: '房主' });
  const created = await a1.wait('room-created');
  const codeA = created.data.roomCode;
  const accA = await a1.wait('join-accepted');
  console.log('A: room', codeA, 'seat', accA.data.seatIndex);
  a1.ws.close();
  await sleep(700);

  const a2 = raw('a2');
  await a2.open();
  a2.send({ type: 'reconnect', name: '房主', roomCode: codeA, originalSeat: 0 });
  const accA2 = await a2.wait('join-accepted');
  console.log('A: reconnect after host refresh → seat', accA2.data.seatIndex, 'spectator', accA2.data.spectator);
  if (accA2.data.seatIndex !== 0 || accA2.data.spectator !== false) throw new Error('host refresh lost seat 0');
  // 回来后应重新成为房主：能开局
  a2.send({ type: 'start' });
  let startedA = false;
  const dlA = Date.now() + 8000;
  while (Date.now() < dlA && !startedA) {
    const m = await a2.wait('game-state', 2000).catch(() => null);
    if (m && m.data.state.phase !== 'idle') startedA = true;
  }
  if (!startedA) throw new Error('reconnected host cannot start');
  console.log('A: reconnected host can start');
  a2.ws.close();

  // ---- 场景 B：局中掉线重连，座位恢复为真人 ----
  const b1 = raw('b1');
  const c1 = raw('c1');
  await b1.open(); await c1.open();
  b1.send({ type: 'create-room', name: '老王' });
  const cb = await b1.wait('room-created');
  const codeB = cb.data.roomCode;
  await b1.wait('join-accepted');
  c1.send({ type: 'join', name: '小李', roomCode: codeB });
  const accC = await c1.wait('join-accepted');
  console.log('B: room', codeB, '小李 seat', accC.data.seatIndex);

  b1.send({ type: 'start' });
  let started = false;
  const dl = Date.now() + 8000;
  while (Date.now() < dl && !started) {
    const m = await b1.wait('game-state', 2000).catch(() => null);
    if (m && m.data.state.phase !== 'idle') started = true;
  }
  if (!started) throw new Error('B: game did not start');
  console.log('B: started, 小李 disconnects mid-round');
  c1.ws.close();
  await sleep(600);

  const c2 = raw('c2');
  await c2.open();
  c2.send({ type: 'reconnect', name: '小李', roomCode: codeB, originalSeat: accC.data.seatIndex });
  const accC2 = await c2.wait('join-accepted');
  console.log('B: mid-round reconnect → seat', accC2.data.seatIndex, 'spectator', accC2.data.spectator);
  if (accC2.data.seatIndex !== accC.data.seatIndex) throw new Error('mid-round reconnect lost seat');
  if (accC2.data.spectator) throw new Error('mid-round reconnect degraded to spectator');

  // 重连玩家应收到自己的完整手牌（非观战遮罩）
  const gsC = await c2.wait('game-state');
  const mySeat = accC2.data.seatIndex;
  const others = gsC.data.state.players.filter((_, i) => i !== mySeat);
  const anyOtherHand = others.some(p => p.hand && p.hand.length > 0 && p.hand[0].id !== undefined);
  console.log('B: my hand size', gsC.data.state.players[mySeat].hand.length, '| masked others:', !anyOtherHand ? 'yes' : 'NO');
  if (anyOtherHand) throw new Error('masking broken: other hands visible');

  console.log('\nRECONNECT TESTS PASSED');
  b1.ws.close(); c2.ws.close();
  process.exit(0);
})().catch(e => { console.error('TEST FAIL:', e.message); process.exit(1); });
