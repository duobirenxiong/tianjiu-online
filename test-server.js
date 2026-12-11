/** 服务端权威逻辑压测：创建房间 → 加入 → 开局 → 引擎驱动打完整局 → 下一局 → 断线 */
const WebSocket = require('ws');
const G = require('./server-dist/game.js');
const URL = process.env.URL || 'ws://127.0.0.1:8020';

// 走代理访问公网时需要显式指定 agent（ws 不会自动读 HTTPS_PROXY）
const PROXY = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '';
const wsOpts = PROXY ? { agent: new (require('https-proxy-agent').HttpsProxyAgent)(PROXY) } : {};
const DEBUG = !!process.env.DEBUG_STATES;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function engineMove(st, seat) {
  const me = st.players[seat];
  if (!me || !me.isHuman) return null;
  const allScores = st.players.map(p => p.score);
  const ctx = G.buildGameContext(
    me.hand, st.playedCards, me.score,
    st.isDecisiveRound, st.wenZunAppeared,
    allScores, st.chainOpenCount, st.totalDecisiveRounds,
    st.decisiveParticipation, seat,
  );
  if (st.phase === 'leading') {
    const cards = G.aiSelectLeadCards(me.hand, st.isDecisiveRound, st.wenZunAppeared, ctx, st.trickNumber);
    if (!cards || cards.length === 0) return null;
    return { type: 'lead-play', cardIds: cards.map(c => c.id) };
  }
  if (st.phase === 'following' && st.currentBestPlay && st.currentBestPlay.play) {
    const r = G.aiSelectFollowCards(
      me.hand, st.currentBestPlay.play,
      st.chainType, st.chainState, st.chainRank,
      me.score, st.isDecisiveRound, st.wenZunAppeared, ctx,
    );
    if (r.fold) {
      return { type: 'fold-play', cardIds: r.cards && r.cards.length ? r.cards.map(c => c.id) : undefined };
    }
    return { type: 'follow-play', cardIds: r.cards.map(c => c.id) };
  }
  return null;
}

/**
 * 客户端：自动识别自己座位，轮到自己出牌时立即用引擎动作响应。
 * onState 可选回调（用于主线判断）。
 */
function bot(label, { autoPlay = true } = {}) {
  const ws = new WebSocket(URL, wsOpts);
  const inbox = [];
  let cursor = 0;
  const waiters = [];
  let seat = null;
  let latestGs = null;
  let lastActedKey = '';

  const resolveWaiters = () => {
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
  };

  ws.on('message', raw => {
    const m = JSON.parse(raw.toString());
    inbox.push(m);
    if (m.type === 'join-accepted') seat = m.data.seatIndex;
    if (m.type === 'game-state') {
      latestGs = m;
      const st = m.data.state;
      if (DEBUG) {
        console.log(`[${label}] state phase=${st.phase} cur=${st.currentPlayerIndex} trick=${st.trickNumber} myHand=${seat != null && st.players[seat] ? st.players[seat].hand.length : '?'}`);
      }
      if (autoPlay && seat != null && (st.phase === 'leading' || st.phase === 'following') && st.currentPlayerIndex === seat) {
        const key = `${st.phase}:${st.trickNumber}:${st.currentPlayerIndex}:${st.players[seat].hand.length}`;
        if (key !== lastActedKey) {
          lastActedKey = key;
          const act = engineMove(st, seat);
          if (act) {
            if (DEBUG) console.log(`[${label}] seat${seat} → ${act.type} (${act.cardIds ? act.cardIds.length : 0})`);
            ws.send(JSON.stringify(act));
          } else if (DEBUG) {
            console.log(`[${label}] seat${seat} → engine returned no move`);
          }
        }
      }
    }
    resolveWaiters();
  });

  const send = o => ws.send(JSON.stringify(o));
  const wait = (type, timeout = 10000) => new Promise((resolve, reject) => {
    for (let i = cursor; i < inbox.length; i++) {
      if (type === undefined || inbox[i].type === type) {
        cursor = i + 1;
        resolve(inbox[i]);
        return;
      }
    }
    const t = setTimeout(() => reject(new Error(`${label} timeout waiting ${type}; recent: ${inbox.slice(-6).map(m => m.type).join(',')}`)), timeout);
    waiters.push({ type, resolve: m => { clearTimeout(t); resolve(m); } });
  });
  const next = (timeout = 15000) => wait(undefined, timeout);
  const open = () => new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  const isOver = () => latestGs && latestGs.data.state.phase === 'game_over';
  const getLatest = () => latestGs;
  return { ws, send, wait, next, open, label, isOver, getLatest, getSeat: () => seat };
}

/** 等待某客户端看到的局面达到 game_over */
async function waitGameOver(cl, timeoutMs = 180000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (cl.isOver()) return cl.getLatest();
    await sleep(100);
  }
  throw new Error(`${cl.label} game did not end within ${timeoutMs}ms; latest phase=${cl.getLatest()?.data.state.phase}`);
}

(async () => {
  const alice = bot('alice');
  const bob = bot('bob');
  await alice.open(); await bob.open();

  // 1. 创建房间
  alice.send({ type: 'create-room', name: '房主' });
  const created = await alice.wait('room-created');
  const code = created.data.roomCode;
  console.log('room created:', code);
  const accepted = await alice.wait('join-accepted');
  console.log('alice seat:', accepted.data.seatIndex, 'spectator:', accepted.data.spectator, 'roomCode in ack:', accepted.data.roomCode);

  // 2. 朋友加入
  bob.send({ type: 'join', name: '小明', roomCode: code });
  const bAcc = await bob.wait('join-accepted');
  console.log('bob seat:', bAcc.data.seatIndex, 'spectator:', bAcc.data.spectator);

  // 3. 错误房间码
  const bad = bot('bad', { autoPlay: false });
  await bad.open();
  bad.send({ type: 'join', name: '路人', roomCode: '9999' });
  const err = await bad.wait('join-error');
  console.log('bad code rejected:', err.data.message);
  bad.ws.close();

  // 4. 开局权限：只有房主能开
  bob.send({ type: 'start' });
  const deny = await bob.wait('play-error');
  console.log('non-owner start denied:', deny.data.message);

  alice.send({ type: 'start' });
  let gs1 = null;
  const startDeadline = Date.now() + 10000;
  while (Date.now() < startDeadline) {
    gs1 = alice.getLatest();
    if (gs1 && gs1.data.state.phase !== 'idle') break;
    await sleep(80);
  }
  console.log('game started, phase:', gs1 && gs1.data.state.phase);
  if (!gs1 || gs1.data.state.phase === 'idle') throw new Error('start did not begin round');

  // 5. 两个机器人自动打完整局
  const done1 = await waitGameOver(alice);
  console.log('round 1 done | round:', done1.data.state.roundNumber, '| cumScores:', JSON.stringify(done1.data.cumScores));

  // 6. 下一局：双方确认后服务器自动开新局
  alice.send({ type: 'next-round' });
  bob.send({ type: 'next-round' });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const st = bob.getLatest() && bob.getLatest().data.state;
    if (st && st.roundNumber === 2 && st.phase !== 'game_over' && st.phase !== 'idle') break;
    await sleep(100);
  }
  const st2 = bob.getLatest().data.state;
  console.log('next round:', st2.roundNumber, st2.phase, '| cumScores:', JSON.stringify(bob.getLatest().data.cumScores));
  if (st2.roundNumber !== 2) throw new Error('next round did not start');

  // 7. bob 断线 → 服务器把座位转 AI 继续打，alice 单机也要能打完
  bob.ws.close();
  const done2 = await waitGameOver(alice, 180000);
  console.log('after bob left: round', done2.data.state.roundNumber, 'phase', done2.data.state.phase, '| cumScores:', JSON.stringify(done2.data.cumScores));

  // 8. 重连：用房间码回到原座位
  const bob2 = bot('bob2', { autoPlay: false });
  await bob2.open();
  bob2.send({ type: 'reconnect', name: '小明', roomCode: code, originalSeat: bAcc.data.seatIndex });
  const back = await bob2.wait('join-accepted');
  console.log('bob reconnected: seat', back.data.seatIndex, 'spectator', back.data.spectator);

  console.log('\nALL SERVER TESTS PASSED');
  alice.ws.close(); bob2.ws.close();
  process.exit(0);
})().catch(e => { console.error('TEST FAIL:', e.message); process.exit(1); });
