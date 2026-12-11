// 快速探测：验证线上服务器已启用"服务器权威裁决"（压不住自动垫牌）
const WebSocket = require('ws');
const URL = process.env.URL || 'wss://tianjiu.duobirenxiong.cc.cd/ws';
const PROXY = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '';
const wsOpts = PROXY ? { agent: new (require('https-proxy-agent').HttpsProxyAgent)(PROXY) } : {};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connect() {
  const msgs = [];
  const ws = new WebSocket(URL, wsOpts);
  ws.on('message', (raw) => { try { msgs.push(JSON.parse(raw.toString())); } catch {} });
  return new Promise((resolve, reject) => {
    ws.on('open', () => resolve({ ws, msgs }));
    ws.on('error', reject);
  });
}

const lastState = (p) => {
  const gs = p.msgs.filter((m) => m.type === 'game-state');
  return gs.length ? gs[gs.length - 1].data.state : null;
};

async function waitUntil(fn, timeout = 15000, label = '') {
  const dl = Date.now() + timeout;
  while (Date.now() < dl) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  console.error('DEBUG last msgs:', JSON.stringify(global.__lastMsgs || []).slice(0, 400));
  throw new Error('timeout: ' + label);
}

(async () => {
  const host = await connect();
  const guest = await connect();

  host.ws.send(JSON.stringify({ type: 'create-room', name: 'probe-h' }));
  global.__lastMsgs = host.msgs;
  const code = await waitUntil(() => {
    const m = host.msgs.find((x) => x.type === 'room-created');
    return m && m.data.roomCode;
  }, 15000, 'room');
  guest.ws.send(JSON.stringify({ type: 'join', name: 'probe-g', roomCode: code }));
  await waitUntil(() => guest.msgs.some((m) => m.type === 'join-accepted'), 10000, 'join');
  host.ws.send(JSON.stringify({ type: 'start' }));
  await waitUntil(() => {
    const s = lastState(host);
    return s && s.phase === 'leading' && s.currentPlayerIndex === 0;
  }, 15000, 'lead turn');

  // host 领出一张
  const s0 = lastState(host);
  const lead = s0.players[0].hand[0];
  host.ws.send(JSON.stringify({ type: 'lead-play', cardIds: [lead.id] }));

  // 等 guest 压牌回合
  const s1 = await waitUntil(() => {
    const s = lastState(guest);
    return s && s.phase === 'following' && s.currentPlayerIndex === 1 && s.currentBestPlay?.play ? s : null;
  }, 15000, 'guest turn');

  const need = s1.currentBestPlay.play.cardCount;
  const picks = s1.players[1].hand.slice(0, need).map((c) => c.id);
  const trickBefore = s1.trickPlays.length;
  const errBefore = guest.msgs.filter((m) => m.type === 'play-error').length;

  guest.ws.send(JSON.stringify({ type: 'follow-play', cardIds: picks }));

  const after = await waitUntil(() => {
    const s = lastState(guest);
    if (!s) return null;
    if (s.trickPlays.length !== trickBefore || s.phase !== 'following') return s;
    return null;
  }, 15000, 'decision');

  const last = after.trickPlays[after.trickPlays.length - 1];
  const errs = guest.msgs.filter((m) => m.type === 'play-error');
  const gotErr = errs.length > errBefore;

  console.log('lead        :', s1.currentBestPlay.play.cards.map((c) => c.id).join(','));
  console.log('guest tried :', picks.join(','));
  console.log('server says : isFold =', last.isFold, '| phase =', after.phase);
  console.log('play-error  :', gotErr ? errs[errs.length - 1].data.message : '(none)');

  // 新逻辑特征：压不住时服务器会发 play-error（"已自动垫牌"）
  if (gotErr && /已自动垫牌/.test(errs[errs.length - 1].data.message)) {
    console.log('\nONLINE SERVER HAS NEW AUTHORITATIVE LOGIC ✔');
  } else {
    console.log('\n(no auto-fold notice this run — may simply have been beatable)');
  }
  host.ws.close();
  guest.ws.close();
  process.exit(0);
})().catch((e) => {
  console.error('PROBE FAIL:', e.message);
  process.exit(1);
});
