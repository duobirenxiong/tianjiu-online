/**
 * 天九 · 服务端权威游戏服务器 (Koyeb 公网版)
 *
 * 架构：牌局状态 + AI 计时器全部跑在本服务器上。
 *   - 玩家（包括创建者）都只是客户端，发动作、收状态
 *   - 没有"主机"角色：锁屏/掉线/刷新都不影响牌局
 *   - 房间码制：创建房间得 4 位码，朋友输码进房，多群可同时玩
 *
 * 协议（与原网页客户端的消息类型保持一致，前端改动最小）：
 *   客户端 → 服务器：
 *     create-room {name}
 *     join        {name, roomCode}
 *     reconnect   {name, roomCode, originalSeat}
 *     start | lead-play {cardIds} | follow-play {cardIds} | fold-play {cardIds?}
 *     next-round | select-seat {seatIndex} | request-replace-seat {seatIndex}
 *     leave | app-ping
 *   服务器 → 客户端：
 *     room-created {roomCode}
 *     join-accepted {seatIndex, hostSeatIndex, spectator, roomCode}
 *     game-state {state, yourSeatIndex, cumScores, hostSeatIndex, yourQueuePosition?}
 *     join-error | play-error {message}
 *     replace-approved {seatIndex, state, yourSeatIndex, cumScores, hostSeatIndex}
 *     lobby-update {players, gamePhase} | app-pong | host-disconnected {message}
 *
 * 环境变量：
 *   PORT        监听端口（Koyeb 自动注入，默认 8000）
 *   MAX_ROOMS   房间数上限，默认 100
 */

const G = require('./server-dist/game.js');

const PORT = Number(globalThis.process?.env?.PORT) || 8000;
const MAX_ROOMS = Number(globalThis.process?.env?.MAX_ROOMS) || 100;

/** AI玩家名字，按座位号索引（与前端 page.tsx 保持一致） */
const AI_NAMES = ['小红', '小明', '小丽', '小刚'];

// ==================== 工具 ====================
function isOpen(ws) {
  return ws && ws.readyState === 1;
}

function maskStateForClient(state, seatIndex) {
  if (state.phase === 'lipai' || (state.phase === 'game_over' && state.lipaiResult)) {
    return state;
  }
  const masked = JSON.parse(JSON.stringify(state));
  masked.players.forEach((p, i) => {
    if (i !== seatIndex) {
      p.handCount = p.hand.length;
      p.hand = [];
    }
  });
  return masked;
}

function maskStateForSpectator(state) {
  if (state.phase === 'lipai' || (state.phase === 'game_over' && state.lipaiResult)) {
    return state;
  }
  const masked = JSON.parse(JSON.stringify(state));
  masked.players.forEach((p) => {
    p.handCount = p.hand.length;
    p.hand = [];
  });
  return masked;
}

function newRoomCode() {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-6);
}

// ==================== 房间 ====================
const rooms = new Map(); // roomCode -> Room

function createRoom(code, ownerConnId) {
  const room = {
    code,
    ownerConnId,
    state: G.createInitialState(),
    cumScores: [0, 0, 0, 0],
    players: new Map(),        // connId -> { ws, name, seatIndex }
    confirmedSeats: new Set(),
    spectatorPromoted: false,
    decisiveApplied: false,
    timers: { trick: null, lipai: null, ai: null },
    createdAt: Date.now(),
  };
  rooms.set(code, room);
  return room;
}

function seatHasConnection(room, seatIndex) {
  for (const info of room.players.values()) {
    if (info.seatIndex === seatIndex && isOpen(info.ws)) return true;
  }
  return false;
}

function connectedSeats(room) {
  const seats = new Set([hostSeatOf(room)]);
  room.players.forEach((info) => {
    if (info.seatIndex >= 0) seats.add(info.seatIndex);
  });
  return seats;
}

function hostSeatOf(room) {
  const owner = room.players.get(room.ownerConnId);
  return owner && owner.seatIndex >= 0 ? owner.seatIndex : 0;
}

function clearTimers(room) {
  if (room.timers.trick) { clearTimeout(room.timers.trick); room.timers.trick = null; }
  if (room.timers.lipai) { clearTimeout(room.timers.lipai); room.timers.lipai = null; }
  if (room.timers.ai) { clearTimeout(room.timers.ai); room.timers.ai = null; }
}

// ==================== 发送 ====================
function sendTo(ws, msg) {
  if (isOpen(ws)) {
    try { ws.send(JSON.stringify(msg)); } catch {}
  }
}

function sendGameState(room, info, connId) {
  const isPureSpectator = info.seatIndex === -1;
  const isWaitingSpectator = info.seatIndex >= 0 && !room.state.players[info.seatIndex]?.isHuman;
  const maskedState = (isPureSpectator || isWaitingSpectator)
    ? maskStateForSpectator(room.state)
    : maskStateForClient(room.state, info.seatIndex);

  // 纯观战者排队顺位
  let queuePosition;
  if (isPureSpectator) {
    let idx = 0;
    for (const p of room.players.values()) {
      if (p.seatIndex === -1) idx++;
      if (p === info) { queuePosition = idx; break; }
    }
  }

  sendTo(info.ws, {
    type: 'game-state',
    data: {
      state: maskedState,
      yourSeatIndex: info.seatIndex,
      cumScores: room.cumScores,
      hostSeatIndex: hostSeatOf(room),
      yourQueuePosition: queuePosition,
    },
  });
}

function broadcastState(room) {
  room.players.forEach((info, connId) => {
    sendGameState(room, info, connId);
  });
}

function broadcastLobbyUpdate(room) {
  const s = room.state;
  const players = s.players.map((p, i) => ({
    name: p.name,
    seatIndex: i,
    isHuman: p.isHuman,
  }));
  room.players.forEach((info) => {
    sendTo(info.ws, {
      type: 'lobby-update',
      data: { players, gamePhase: s.phase },
    });
  });
}

// ==================== 游戏循环（权威驱动） ====================

/** 每次状态变更后调用：结算加分 + 调度下一步 */
function afterMutation(room, prev) {
  const s = room.state;

  // 回合结束：尊钱/贺钱累计（进入 trick_end 时一次性加上）
  if (s.phase === 'trick_end' && prev.phase !== 'trick_end') {
    if (s.lastTrickBonus.some(v => v !== 0)) {
      room.cumScores = room.cumScores.map((v, i) => v + s.lastTrickBonus[i]);
    }
  }

  // 例牌：进入 lipai 时累计例牌分（动画结束后由 lipai 计时器推进到 game_over）
  if (s.phase === 'lipai' && s.lipaiResult && prev.phase !== 'lipai') {
    room.cumScores = room.cumScores.map((v, i) => v + s.lipaiResult.scores[i]);
  }

  // 普通游戏结束：决胜分累计（一次性）
  if (s.phase === 'game_over' && !s.lipaiResult && !room.decisiveApplied) {
    room.decisiveApplied = true;
    const deltas = G.calculateDecisiveTotalScores(G.calculateDecisiveScores(s), s.decisiveRoundWinner);
    room.cumScores = room.cumScores.map((v, i) => v + deltas[i]);
  }
}

/** 调度下一个游戏步骤（对应原 page.tsx 的各个 useEffect） */
function kick(room) {
  clearTimers(room);
  const s = room.state;

  // 回合结束过渡：800ms 后进入下一墩
  if (s.phase === 'trick_end') {
    room.timers.trick = setTimeout(() => {
      const winner = room.state.lastTrickWinnerIndex;
      const prev = room.state;
      room.state = {
        ...room.state,
        phase: 'leading',
        currentPlayerIndex: winner,
        trickNumber: room.state.trickNumber + 1,
        leadPlay: null,
        currentBestPlay: null,
        trickPlays: [],
        chainType: 'none',
        chainState: 'notOpened',
        chainRank: null,
        suppressionCount: 0,
        isDecisiveRound: false,
        lastTrickBonus: [0, 0, 0, 0],
        message: `${room.state.players[winner].name}领出`,
      };
      afterMutation(room, prev);
      broadcastState(room);
      kick(room);
    }, 800);
    return;
  }

  // 例牌动画：按等级延迟后进入 game_over
  if (s.phase === 'lipai' && s.lipaiResult) {
    const level = s.lipaiResult.lipai.animationLevel;
    const delay = level === 0 ? 500 : level === 1 ? 1500 : level === 2 ? 2500 : 3500;
    room.timers.lipai = setTimeout(() => {
      const prev = room.state;
      const winner = room.state.lipaiResult.playerIndex;
      room.state = {
        ...room.state,
        phase: 'game_over',
        decisiveRoundWinner: winner,
        message: `例牌天胡！${room.state.players[winner].name}【${room.state.lipaiResult.lipai.name}】${room.state.lipaiResult.lipai.multiplier}分`,
      };
      afterMutation(room, prev);
      broadcastState(room);
      kick(room);
    }, delay);
    return;
  }

  // AI 自动出牌（人类座位但已断线时也代打）
  if (s.phase === 'leading' || s.phase === 'following') {
    const player = s.players[s.currentPlayerIndex];
    const seatTaken = player.isHuman && seatHasConnection(room, s.currentPlayerIndex);
    if (!seatTaken) {
      room.timers.ai = setTimeout(() => aiMove(room), 100);
    }
    return;
  }

  // 游戏结束：游戏结束时自动将观战者升级为玩家
  if (s.phase === 'game_over') {
    promoteSpectators(room);
  }
}

/** AI 出一步（对应原 page.tsx 的 AI useEffect） */
function aiMove(room) {
  const s = room.state;
  const player = s.players[s.currentPlayerIndex];
  if (player.isHuman && seatHasConnection(room, s.currentPlayerIndex)) return;
  const prev = s;

  if (s.phase === 'leading') {
    const allScores = s.players.map(p => p.score);
    const ctx = G.buildGameContext(
      player.hand, s.playedCards, player.score,
      s.isDecisiveRound, s.wenZunAppeared,
      allScores, s.chainOpenCount, s.totalDecisiveRounds,
      s.decisiveParticipation, s.currentPlayerIndex,
    );
    const cards = G.aiSelectLeadCards(player.hand, s.isDecisiveRound, s.wenZunAppeared, ctx, s.trickNumber);
    room.state = G.handleLeadPlay(s, cards, 'traditional');
  } else if (s.phase === 'following' && s.currentBestPlay?.play) {
    const allScores = s.players.map(p => p.score);
    const ctx = G.buildGameContext(
      player.hand, s.playedCards, player.score,
      s.isDecisiveRound, s.wenZunAppeared,
      allScores, s.chainOpenCount, s.totalDecisiveRounds,
      s.decisiveParticipation, s.currentPlayerIndex,
    );
    const result = G.aiSelectFollowCards(
      player.hand, s.currentBestPlay.play,
      s.chainType, s.chainState, s.chainRank,
      player.score, s.isDecisiveRound, s.wenZunAppeared, ctx,
    );
    room.state = result.fold
      ? G.handleFold(s, result.cards.length > 0 ? result.cards : undefined)
      : G.handleFollowPlay(s, result.cards, 'traditional');
  } else {
    return;
  }

  afterMutation(room, prev);
  broadcastState(room);
  kick(room);
}

/** 游戏结束时自动将观战者升级为玩家（FIFO，按序分配座位） */
function promoteSpectators(room) {
  if (room.spectatorPromoted) return;
  const s = room.state;

  const pureSpectators = [];      // seatIndex === -1
  const waitingSpectators = [];   // 已占座但 AI 在打
  room.players.forEach((info, connId) => {
    if (info.seatIndex === -1) pureSpectators.push([connId, info]);
    else if (info.seatIndex >= 0 && info.seatIndex < s.players.length && !s.players[info.seatIndex]?.isHuman) {
      waitingSpectators.push([connId, info]);
    }
  });

  if (pureSpectators.length === 0 && waitingSpectators.length === 0) return;

  const promotedNames = new Map(); // seat -> name
  const promotedConns = new Set();

  waitingSpectators.forEach(([connId, info]) => {
    promotedNames.set(info.seatIndex, info.name);
    promotedConns.add(connId);
  });

  if (pureSpectators.length > 0) {
    const usedSeats = new Set([hostSeatOf(room)]);
    room.players.forEach((info) => {
      if (info.seatIndex >= 0) usedSeats.add(info.seatIndex);
    });
    const availableSeats = [];
    for (let i = 0; i <= 3; i++) {
      if (i === hostSeatOf(room)) continue;
      if (!usedSeats.has(i)) availableSeats.push(i);
    }

    pureSpectators.forEach(([connId, info], idx) => {
      if (idx >= availableSeats.length) return;
      const assignedSeat = availableSeats[idx];
      info.seatIndex = assignedSeat;
      promotedNames.set(assignedSeat, info.name);
      promotedConns.add(connId);
    });
  }

  if (promotedNames.size === 0) return;
  room.spectatorPromoted = true;

  room.state = {
    ...room.state,
    players: room.state.players.map((p, i) => {
      if (promotedNames.has(i)) return { ...p, isHuman: true, name: promotedNames.get(i) };
      return p;
    }),
    cumulativeScores: room.cumScores,
  };

  // 通知晋升的玩家
  room.players.forEach((info, connId) => {
    if (!promotedConns.has(connId)) return;
    sendTo(info.ws, {
      type: 'join-accepted',
      data: { seatIndex: info.seatIndex, hostSeatIndex: hostSeatOf(room), spectator: false, roomCode: room.code },
    });
    sendGameState(room, info, connId);
  });

  broadcastLobbyUpdate(room);
  kick(room);
}

/** 座位空缺处理（对应原 handleSeatVacancy） */
function handleSeatVacancy(room, vacatedSeat) {
  const s = room.state;
  const isBetweenRounds = s.phase === 'idle' || s.phase === 'game_over';

  let firstPureSpectatorConnId = null;
  let firstPureSpectatorInfo = null;
  room.players.forEach((info, connId) => {
    if (info.seatIndex === -1 && !firstPureSpectatorConnId) {
      firstPureSpectatorConnId = connId;
      firstPureSpectatorInfo = info;
    }
  });

  if (isBetweenRounds && firstPureSpectatorConnId) {
    // 局间 → 纯观战第一位直接上位当真人玩家
    firstPureSpectatorInfo.seatIndex = vacatedSeat;
    s.players = s.players.map((p, i) =>
      i === vacatedSeat ? { ...p, isHuman: true, name: firstPureSpectatorInfo.name } : p
    );
    sendTo(firstPureSpectatorInfo.ws, {
      type: 'join-accepted',
      data: { seatIndex: vacatedSeat, hostSeatIndex: hostSeatOf(room), spectator: false, roomCode: room.code },
    });
    sendGameState(room, firstPureSpectatorInfo, firstPureSpectatorConnId);
  } else if (!isBetweenRounds && firstPureSpectatorConnId) {
    // 局中 → AI接替，纯观战第一位补入替补观战位
    s.players = s.players.map((p, i) =>
      i === vacatedSeat ? { ...p, isHuman: false, name: AI_NAMES[vacatedSeat] } : p
    );
    firstPureSpectatorInfo.seatIndex = vacatedSeat;
    sendTo(firstPureSpectatorInfo.ws, {
      type: 'join-accepted',
      data: { seatIndex: vacatedSeat, hostSeatIndex: hostSeatOf(room), spectator: true, roomCode: room.code },
    });
    sendGameState(room, firstPureSpectatorInfo, firstPureSpectatorConnId);
  } else {
    // 没有纯观战者递补 → 直接设AI
    s.players = s.players.map((p, i) =>
      i === vacatedSeat ? { ...p, isHuman: false, name: AI_NAMES[vacatedSeat] } : p
    );
  }

  broadcastLobbyUpdate(room);
  kick(room);
}

/** 所有人确认后开始下一局（对应原 handleAllConfirmed / next-round） */
function startNextRound(room) {
  const s = room.state;
  if (s.phase !== 'game_over') return;
  const prev = s;

  const { dealerIndex, dealerStreak, chiQianMultiplier, liPaiMultiplier } = G.calculateNextDealer(s);
  const fresh = G.createInitialState();

  const updatedPlayers = s.players.map((p, i) => {
    if (i === hostSeatOf(room)) return p;
    let connInfo = null;
    room.players.forEach((info) => {
      if (info.seatIndex === i) connInfo = info;
    });
    if (connInfo) return { ...p, isHuman: true, name: connInfo.name };
    if (p.isHuman) return { ...p, isHuman: false, name: AI_NAMES[i] };
    return p;
  });

  const cs = room.cumScores;
  room.state = G.startRound({
    ...fresh,
    dealerIndex,
    dealerStreak,
    roundNumber: s.roundNumber + 1,
    players: fresh.players.map((p, i) => ({
      ...p,
      name: updatedPlayers[i].name,
      isHuman: updatedPlayers[i].isHuman,
    })),
    cumulativeScores: cs,
    chainOpenCount: s.chainOpenCount,
    totalDecisiveRounds: s.totalDecisiveRounds,
    decisiveParticipation: s.decisiveParticipation,
    chiQianMultiplier,
    liPaiMultiplier,
  });

  room.confirmedSeats.clear();
  room.spectatorPromoted = false;
  room.decisiveApplied = false;

  afterMutation(room, prev);
  broadcastState(room);
  kick(room);
}

// ==================== 连接处理 ====================
function handleConnection(ws) {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  let connRoom = null; // 该连接当前所在房间
  let connId = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    // ---------- 不依赖房间的消息 ----------
    switch (msg.type) {
      case 'app-ping':
        sendTo(ws, { type: 'app-pong' });
        return;
      case 'create-room': {
        if (connRoom) leaveRoom(connRoom, connId, ws);
        if (rooms.size >= MAX_ROOMS) {
          sendTo(ws, { type: 'join-error', data: { message: '服务器房间已满，请稍后再试' } });
          return;
        }
        const name = (msg.name || 'Player').slice(0, 8);
        const code = newRoomCode();
        const room = createRoom(code, connId);
        room.players.set(connId, { ws, name, seatIndex: 0 });
        connRoom = room;
        console.log(`[Room ${code}] created by ${name}`);
        sendTo(ws, { type: 'room-created', data: { roomCode: code } });
        sendTo(ws, {
          type: 'join-accepted',
          data: { seatIndex: 0, hostSeatIndex: 0, spectator: false, roomCode: code },
        });
        sendGameState(room, room.players.get(connId), connId);
        return;
      }
      case 'join':
      case 'reconnect': {
        if (connRoom) leaveRoom(connRoom, connId, ws);
        const code = String(msg.roomCode || '').trim();
        const room = rooms.get(code);
        if (!room) {
          sendTo(ws, { type: 'join-error', data: { message: '房间不存在或已结束，请核对房间码' } });
          return;
        }
        connRoom = room;
        handleJoin(room, connId, ws, msg);
        return;
      }
    }

    // ---------- 依赖房间的消息 ----------
    const room = connRoom;
    if (!room) return;
    const info = room.players.get(connId);
    if (!info) return;
    room.lastActivity = Date.now();

    switch (msg.type) {
      case 'start': {
        // 只有房间创建者能开始游戏
        if (connId !== room.ownerConnId) {
          sendTo(ws, { type: 'play-error', data: { message: '只有房主能开始游戏' } });
          return;
        }
        if (room.state.phase !== 'idle') return;
        const prev = room.state;
        const updatedPlayers = room.state.players.map((p, i) => {
          let connInfo = null;
          room.players.forEach((x) => { if (x.seatIndex === i) connInfo = x; });
          if (connInfo) return { ...p, isHuman: true, name: connInfo.name };
          return p;
        });
        room.state = G.startRound({ ...room.state, players: updatedPlayers });
        room.confirmedSeats.clear();
        room.spectatorPromoted = false;
        room.decisiveApplied = false;
        afterMutation(room, prev);
        broadcastState(room);
        kick(room);
        return;
      }

      case 'lead-play': {
        if (room.state.phase !== 'leading' || room.state.currentPlayerIndex !== info.seatIndex) {
          console.log(`[Room ${room.code}] lead-play IGNORED (phase=${room.state.phase} cur=${room.state.currentPlayerIndex} sender=${info.seatIndex})`);
          return;
        }
        if (!room.state.players[info.seatIndex]?.isHuman) return;
        const prev = room.state;
        const cards = Array.isArray(msg.cardIds)
          ? msg.cardIds.map(id => room.state.players[info.seatIndex].hand.find(c => c.id === id)).filter(Boolean)
          : [];
        if (cards.length === 0) {
          console.log(`[Room ${room.code}] lead-play IGNORED (no valid cards)`);
          return;
        }
        // 服务器权威校验：牌型非法就明确报错让玩家重选
        const check = G.validatePlay(cards, 'leading', null, room.state.chainType, room.state.chainState, room.state.chainRank, room.state.isDecisiveRound);
        if (!check.valid) {
          // 先回权威状态，再发提示，避免提示被 game-state 里的 message 冲掉
          sendGameState(room, info, connId);
          sendTo(ws, { type: 'play-error', data: { message: check.error || '无效牌型，请重新选择' } });
          return;
        }
        room.state = G.handleLeadPlay(room.state, cards, 'traditional');
        afterMutation(room, prev);
        broadcastState(room);
        kick(room);
        return;
      }

      case 'follow-play': {
        if (room.state.phase !== 'following' || room.state.currentPlayerIndex !== info.seatIndex) {
          console.log(`[Room ${room.code}] follow-play IGNORED (phase=${room.state.phase} cur=${room.state.currentPlayerIndex} sender=${info.seatIndex})`);
          return;
        }
        if (!room.state.players[info.seatIndex]?.isHuman) return;
        const prev = room.state;
        const cards = Array.isArray(msg.cardIds)
          ? msg.cardIds.map(id => room.state.players[info.seatIndex].hand.find(c => c.id === id)).filter(Boolean)
          : [];
        if (cards.length === 0) {
          console.log(`[Room ${room.code}] follow-play IGNORED (no valid cards)`);
          return;
        }
        // 决胜轮零分锁死：只能垫牌。客户端会显示"自动垫牌中"并发 fold-play，
        // 这里兜底处理万一收到 follow-play 的情况。
        const player = room.state.players[info.seatIndex];
        if (room.state.isDecisiveRound && player.score === 0) {
          const leadCount0 = room.state.leadPlay?.cards.length ?? cards.length;
          room.state = G.handleFold(room.state, cards.length === leadCount0 ? cards : undefined);
          afterMutation(room, prev);
          broadcastState(room);
          sendTo(ws, { type: 'play-error', data: { message: '零分锁死！只能垫牌' } });
          kick(room);
          return;
        }
        // 服务器权威校验。客户端状态可能比服务器旧一帧，自行判定会导致
        // "先垫牌后翻面"的闪烁，所以压/垫一律由服务器决定。
        const check = G.validatePlay(
          cards, 'following', room.state.currentBestPlay?.play ?? null,
          room.state.chainType, room.state.chainState, room.state.chainRank, room.state.isDecisiveRound,
        );
        if (!check.valid) {
          // 压不住：服务器直接改判为垫牌并广播权威状态（客户端不会闪两次）
          const leadCount = room.state.leadPlay?.cards.length ?? cards.length;
          const foldCards = cards.length === leadCount ? cards : undefined;
          room.state = G.handleFold(room.state, foldCards);
          afterMutation(room, prev);
          broadcastState(room);
          sendTo(ws, {
            type: 'play-error',
            data: { message: `${check.error || '无法压过当前最大牌'}，已自动垫牌` },
          });
          kick(room);
          return;
        }
        room.state = G.handleFollowPlay(room.state, cards, 'traditional');
        afterMutation(room, prev);
        broadcastState(room);
        kick(room);
        return;
      }

      case 'fold-play': {
        if (room.state.phase !== 'following' || room.state.currentPlayerIndex !== info.seatIndex) return;
        if (!room.state.players[info.seatIndex]?.isHuman) return;
        const prev = room.state;
        const cards = Array.isArray(msg.cardIds)
          ? msg.cardIds.map(id => room.state.players[info.seatIndex].hand.find(c => c.id === id)).filter(Boolean)
          : undefined;
        // 垫牌在决胜轮零分锁死时也是合法动作（那时只能垫牌），不加额外限制。
        room.state = G.handleFold(room.state, cards && cards.length > 0 ? cards : undefined);
        afterMutation(room, prev);
        broadcastState(room);
        kick(room);
        return;
      }

      case 'next-round': {
        room.confirmedSeats.add(info.seatIndex);
        const seats = connectedSeats(room);
        const allConfirmed = Array.from(seats).every(seat => room.confirmedSeats.has(seat));
        if (allConfirmed) {
          startNextRound(room);
        }
        return;
      }

      case 'select-seat': {
        const requestedSeat = msg.seatIndex;
        if (typeof requestedSeat !== 'number' || requestedSeat < 1 || requestedSeat > 3) return;
        const seatTaken = Array.from(room.players.values()).some(
          x => x.seatIndex === requestedSeat && x !== info
        );
        if (seatTaken) return;
        const oldSeat = info.seatIndex;
        info.seatIndex = requestedSeat;

        const s = room.state;
        const canChange = s.phase === 'idle' || s.phase === 'game_over';
        if (canChange) {
          s.players = s.players.map((p, i) => {
            if (i === requestedSeat) return { ...p, isHuman: true, name: info.name };
            if (i === oldSeat) return { ...p, isHuman: false, name: AI_NAMES[oldSeat] };
            return p;
          });
          room.confirmedSeats.delete(oldSeat);
          room.confirmedSeats.delete(requestedSeat);
        }
        sendTo(ws, {
          type: 'join-accepted',
          data: { seatIndex: requestedSeat, hostSeatIndex: hostSeatOf(room), spectator: !canChange, roomCode: room.code },
        });
        broadcastLobbyUpdate(room);
        broadcastState(room);
        kick(room);
        return;
      }

      case 'request-replace-seat': {
        const requestedSeat = msg.seatIndex;
        if (typeof requestedSeat !== 'number' || requestedSeat < 1 || requestedSeat > 3) return;
        const s = room.state;
        if (s.players[requestedSeat].isHuman) return;
        const oldSeat = info.seatIndex;
        info.seatIndex = requestedSeat;

        const canChange = s.phase === 'idle' || s.phase === 'game_over';
        if (canChange) {
          s.players = s.players.map((p, i) => {
            if (i === requestedSeat) return { ...p, isHuman: true, name: info.name };
            if (i === oldSeat) return { ...p, isHuman: false, name: AI_NAMES[oldSeat] };
            return p;
          });
        }
        sendTo(ws, {
          type: 'replace-approved',
          data: {
            seatIndex: requestedSeat,
            state: maskStateForClient(room.state, requestedSeat),
            yourSeatIndex: requestedSeat,
            cumScores: room.cumScores,
            hostSeatIndex: hostSeatOf(room),
          },
        });
        broadcastLobbyUpdate(room);
        broadcastState(room);
        kick(room);
        return;
      }

      case 'leave': {
        leaveRoom(room, connId, ws);
        connRoom = null;
        return;
      }
    }
  });

  ws.on('close', () => {
    if (connRoom) leaveRoom(connRoom, connId, ws);
  });

  ws.on('error', () => {});
}

/** 加入房间（对应原 page.tsx 的 'join' / 'reconnect' 处理） */
function handleJoin(room, connId, ws, msg) {
  const s = room.state;
  const name = (msg.name || 'Player').slice(0, 8);
  const isReconnectMsg = msg.type === 'reconnect';
  const originalSeat = typeof msg.originalSeat === 'number' ? msg.originalSeat : -1;

  // 同名旧连接（断线重连）→ 顶替
  let existingConnId = null;
  room.players.forEach((x, cid) => {
    if (x.name === name && cid !== connId) existingConnId = cid;
  });
  if (existingConnId) room.players.delete(existingConnId);

  // 空房间（所有人掉线后保留 2 分钟）：首个回来的人直接接管房主和 0 号座位
  const wasEmpty = room.players.size === 0;
  if (wasEmpty) room.ownerConnId = connId;

  const usedSeats = new Set([hostSeatOf(room)]);
  room.players.forEach((x) => {
    if (x.seatIndex >= 0) usedSeats.add(x.seatIndex);
  });

  let seatIndex;
  if (wasEmpty) {
    seatIndex = 0;
  } else if (isReconnectMsg && originalSeat >= 0 && originalSeat <= 3 && !usedSeats.has(originalSeat)) {
    seatIndex = originalSeat;
  } else {
    const availableSeats = [];
    for (let i = 0; i <= 3; i++) {
      if (i === hostSeatOf(room)) continue;
      if (!usedSeats.has(i)) availableSeats.push(i);
    }
    seatIndex = availableSeats.length > 0 ? availableSeats[0] : -1;
  }

  const info = { ws, name, seatIndex };
  room.players.set(connId, info);
  console.log(`[Room ${room.code}] ${isReconnectMsg ? 'reconnect' : 'join'}: ${name} seat=${seatIndex}`);
  const isReconnectSeat = isReconnectMsg && seatIndex === originalSeat;

  const isSpectatorSeat = seatIndex >= 0 && !s.players[seatIndex]?.isHuman;
  const isBetweenRounds = s.phase === 'idle' || s.phase === 'game_over';

  // 重连回到原座位必须恢复真人控制（即使掉线瞬间已被 AI 接管、或正处于局中）
  if (seatIndex >= 0 && (isBetweenRounds || !isSpectatorSeat || isReconnectSeat)) {
    s.players = s.players.map((p, i) =>
      i === seatIndex ? { ...p, isHuman: true, name } : p
    );
  }

  const shouldSpectate = isSpectatorSeat && !isBetweenRounds && !isReconnectSeat;
  sendTo(ws, {
    type: 'join-accepted',
    data: { seatIndex, hostSeatIndex: hostSeatOf(room), spectator: shouldSpectate, roomCode: room.code },
  });
  sendGameState(room, info, connId);
  broadcastLobbyUpdate(room);
  kick(room);
}

/** 离开房间：座位空缺 + 房主移交 + 空房回收 */
function leaveRoom(room, connId, ws) {
  const info = room.players.get(connId);
  if (!info) return;
  room.players.delete(connId);
  console.log(`[Room ${room.code}] leave: ${info.name} seat=${info.seatIndex}`);

  const vacatedSeat = info.seatIndex;
  if (vacatedSeat >= 0 && !seatHasConnection(room, vacatedSeat)) {
    handleSeatVacancy(room, vacatedSeat);
  }
  room.confirmedSeats.delete(vacatedSeat);

  // 房主移交：优先有座位的玩家
  if (room.ownerConnId === connId) {
    let next = null;
    for (const [cid, x] of room.players) {
      if (x.seatIndex >= 0) { next = [cid, x]; break; }
    }
    if (!next) {
      for (const [cid, x] of room.players) { next = [cid, x]; break; }
    }
    if (next) {
      room.ownerConnId = next[0];
      console.log(`[Room ${room.code}] owner -> ${next[1].name}`);
      broadcastLobbyUpdate(room);
      broadcastState(room);
    } else {
      // 房间暂时空了：保留 2 分钟，方便刷新/掉线的人用房间码回来
      room.ownerConnId = null;
      clearTimers(room);
      console.log(`[Room ${room.code}] empty (retained 2min)`);
    }
  }

  kick(room);

  // 通知该连接房间已退出
  sendTo(ws, { type: 'host-disconnected', data: { message: '已退出房间' } });
  room.lastActivity = Date.now();
}

function stats() {
  let playerCount = 0;
  rooms.forEach((room) => { playerCount += room.players.size; });
  return { rooms: rooms.size, players: playerCount };
}

// ==================== 空房回收（Node / Deno 共用） ====================
setInterval(() => {
  const now = Date.now();
  rooms.forEach((room, code) => {
    if (room.players.size === 0 && now - room.lastActivity > 120000) {
      clearTimers(room);
      rooms.delete(code);
      console.log(`[Room ${code}] deleted (idle)`);
    }
  });
}, 30000);

// ==================== Node 运行时（本地 / Docker） ====================
function createNodeServer() {
  const http = require('http');
  const fs = require('fs');
  const path = require('path');
  const { WebSocketServer } = require('ws');

  const STATIC_DIR = path.join(__dirname, 'out');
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

  function serveHttp(req, res) {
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

    if (url === '/api/stats') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(stats()));
      return;
    }

    // 静态文件
    if (!fs.existsSync(STATIC_DIR)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found (run: npm run build)');
      return;
    }
    const filePath = path.normalize(path.join(STATIC_DIR, url === '/' ? 'index.html' : decodeURIComponent(url)));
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
        if (p.startsWith(path.join(STATIC_DIR, '_next'))) {
          // 静态资源缺失直接 404，不要回落 index.html
          res.writeHead(404);
          res.end('Not Found');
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
      tryRead(`${filePath}.html`, () => tryRead(path.join(STATIC_DIR, 'index.html')));
    });
  }

  const httpServer = http.createServer(serveHttp);
  const wss = new WebSocketServer({ server: httpServer });
  wss.on('connection', handleConnection);

  // 心跳（仅 Node：ws 支持 ping/pong）
  setInterval(() => {
    wss.clients.forEach((ws) => {
      if (ws.isAlive === false) { ws.terminate(); return; }
      ws.isAlive = false;
      try { ws.ping(); } catch {}
    });
  }, 30000);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[Server] 天九 authoritative server on 0.0.0.0:${PORT}`);
    console.log(`[Server] Health: http://localhost:${PORT}/health  Stats: /api/stats`);
  });

  function shutdown() {
    console.log('[Server] Shutting down...');
    wss.close();
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000);
  }
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

if (typeof Deno === 'undefined') {
  createNodeServer();
}

module.exports = { handleConnection, rooms, stats, clearTimers };
