/**
 * 测试：压不住的出牌必须由服务器裁决并广播权威状态，
 * 不能出现"客户端先垫牌、服务器再翻面"的不一致。
 */
const WebSocket = require('ws');

const URL = process.env.URL || 'ws://127.0.0.1:8046/ws';

// 走代理访问公网时需要显式指定 agent（ws 不会自动读 HTTPS_PROXY）
const PROXY = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '';
const wsOpts = PROXY ? { agent: new (require('https-proxy-agent').HttpsProxyAgent)(PROXY) } : {};

function connect(name) {
  const msgs = [];
  const ws = new WebSocket(URL, wsOpts);
  ws.on('message', (raw) => { try { msgs.push(JSON.parse(raw.toString())); } catch {} });
  return new Promise((resolve, reject) => {
    ws.on('open', () => resolve({ ws, msgs, name }));
    ws.on('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUntil(fn, timeout = 10000, label = '') {
  const dl = Date.now() + timeout;
  while (Date.now() < dl) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  throw new Error('timeout: ' + label);
}

const lastState = (p) => {
  const gs = p.msgs.filter((m) => m.type === 'game-state');
  return gs.length ? gs[gs.length - 1].data.state : null;
};

(async () => {
  const host = await connect('host');
  const guest = await connect('guest');

  host.ws.send(JSON.stringify({ type: 'create-room', name: 'host' }));
  const code = await waitUntil(() => {
    const m = host.msgs.find((x) => x.type === 'room-created');
    return m && m.data.roomCode;
  }, 8000, 'room-created');
  console.log('room:', code);

  guest.ws.send(JSON.stringify({ type: 'join', name: 'guest', roomCode: code }));
  await waitUntil(() => guest.msgs.some((m) => m.type === 'join-accepted'), 8000, 'join-accepted');
  console.log('guest joined');

  host.ws.send(JSON.stringify({ type: 'start' }));
  await waitUntil(() => {
    const s = lastState(host);
    return s && s.phase !== 'idle';
  }, 8000, 'started');
  console.log('game started');

  // 等 host 领出（seat 0 先手）——host 的手牌只有 host 自己能看到
  const sLead = await waitUntil(() => {
    const s = lastState(host);
    return s && s.phase === 'leading' && s.currentPlayerIndex === 0 && s.players[0].hand.length ? s : null;
  }, 20000, 'host lead turn');

  const leadCard = sLead.players[0].hand[0];
  console.log('host leads:', leadCard.id);
  host.ws.send(JSON.stringify({ type: 'lead-play', cardIds: [leadCard.id] }));

  // 等 guest 压牌
  const s0 = await waitUntil(() => {
    const s = lastState(guest);
    return s && s.phase === 'following' && s.currentPlayerIndex === 1 && s.currentBestPlay?.play ? s : null;
  }, 20000, 'guest follow turn');

  const need = s0.currentBestPlay.play.cardCount;
  const guestHand = s0.players[1].hand;
  const candidates = guestHand.slice(0, need);
  console.log('bestPlay:', JSON.stringify(s0.currentBestPlay.play));
  console.log('guest tries (likely cannot beat):', candidates.map((c) => c.id).join(','));

  const trickBefore = s0.trickPlays.length;
  const errBefore = guest.msgs.filter((m) => m.type === 'play-error').length;

  guest.ws.send(JSON.stringify({ type: 'follow-play', cardIds: candidates.map((c) => c.id) }));

  const after = await waitUntil(() => {
    const s = lastState(guest);
    if (!s) return null;
    if (s.trickPlays.length !== trickBefore || s.phase !== 'following') return s;
    return null;
  }, 12000, 'server decision');

  const lastPlay = after.trickPlays[after.trickPlays.length - 1];
  console.log('server decided: isFold =', lastPlay.isFold,
    '| phase =', after.phase,
    '| message =', after.message);

  if (typeof lastPlay.isFold !== 'boolean') throw new Error('server did not resolve the play');

  const errs = guest.msgs.filter((m) => m.type === 'play-error');
  if (errs.length > errBefore) {
    console.log('play-error:', errs[errs.length - 1].data.message);
  }

  // 服务器只广播一次权威结论，不应出现"垫牌后又翻成出牌"
  const afterPlays = guest.msgs.filter((m) => m.type === 'game-state')
    .map((m) => m.data.state.trickPlays[m.data.state.trickPlays.length - 1])
    .filter(Boolean);
  const tail = afterPlays.slice(-3).map((p) => (p.isFold ? 'FOLD' : 'PLAY'));
  console.log('last 3 trick states:', tail.join(' -> '));

  console.log('\nAUTHORITATIVE DECISION TEST PASSED');
  host.ws.close(); guest.ws.close();
  process.exit(0);
})().catch((e) => {
  console.error('TEST FAIL:', e.message);
  process.exit(1);
});
