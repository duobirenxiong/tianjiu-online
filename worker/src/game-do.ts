/**
 * 天九 · Cloudflare Durable Object 游戏服务器
 *
 * 一个 DO 实例持有全部房间（房间码 4 位，最多 100 个），
 * 保证所有人连到同一个权威状态，不会出现房间分裂。
 *
 * 与 server-game.js 的房间逻辑一致，只是把 ws 库换成
 * Cloudflare 的 WebSocket Hibernation API。
 */

import * as G from '../../src/lib/game';
import { DurableObject } from 'cloudflare:workers';

export interface Env {
  GAME_SERVER: DurableObjectNamespace;
  ASSETS: Fetcher;
}

const AI_NAMES = ['小红', '小明', '小丽', '小刚'];
const MAX_ROOMS = 100;

interface PlayerInfo {
  name: string;
  seatIndex: number;
}

interface Room {
  code: string;
  ownerConnId: string | null;
  state: G.GameState;
  cumScores: number[];
  players: Map<string, PlayerInfo>;
  confirmedSeats: Set<number>;
  spectatorPromoted: boolean;
  decisiveApplied: boolean;
  timers: { trick: ReturnType<typeof setTimeout> | null; lipai: ReturnType<typeof setTimeout> | null; ai: ReturnType<typeof setTimeout> | null };
  createdAt: number;
  lastActivity: number;
}

// ==================== 工具 ====================

/** 掩码后给客户端的 Player（多一个牌数提示字段） */
type MaskedPlayer = G.Player & { handCount?: number };

function maskStateForClient(state: G.GameState, seatIndex: number): G.GameState {
  if (state.phase === 'lipai' || (state.phase === 'game_over' && state.lipaiResult)) return state;
  const masked = JSON.parse(JSON.stringify(state)) as G.GameState;
  masked.players.forEach((p, i) => {
    if (i !== seatIndex) {
      (p as MaskedPlayer).handCount = p.hand.length;
      p.hand = [];
    }
  });
  return masked;
}

function maskStateForSpectator(state: G.GameState): G.GameState {
  if (state.phase === 'lipai' || (state.phase === 'game_over' && state.lipaiResult)) return state;
  const masked = JSON.parse(JSON.stringify(state)) as G.GameState;
  masked.players.forEach((p) => {
    (p as MaskedPlayer).handCount = p.hand.length;
    p.hand = [];
  });
  return masked;
}

function hostSeatOf(room: Room): number {
  const owner = room.ownerConnId ? room.players.get(room.ownerConnId) : undefined;
  return owner && owner.seatIndex >= 0 ? owner.seatIndex : 0;
}

function clearTimers(room: Room) {
  if (room.timers.trick) { clearTimeout(room.timers.trick); room.timers.trick = null; }
  if (room.timers.lipai) { clearTimeout(room.timers.lipai); room.timers.lipai = null; }
  if (room.timers.ai) { clearTimeout(room.timers.ai); room.timers.ai = null; }
}

function connectedSeats(room: Room): Set<number> {
  const seats = new Set<number>([hostSeatOf(room)]);
  room.players.forEach((info) => {
    if (info.seatIndex >= 0) seats.add(info.seatIndex);
  });
  return seats;
}

// ==================== Durable Object ====================

export class GameServer extends DurableObject<Env> {
  private rooms = new Map<string, Room>();
  /** connId -> { roomCode, seatIndex, name } */
  private conns = new Map<string, { roomCode: string; seatIndex: number; name: string }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.env = env;

    // 恢复房间状态（DO 可能被驱逐）
    this.ctx.blockConcurrencyWhile(async () => {
      const saved = await this.ctx.storage.get<SerializedRooms>('rooms');
      if (saved) this.restore(saved);
    });
  }

  /** 新版 Workers Runtime：WebSocket 事件通过 handler 属性送达 */
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.onMessage(ws, String(message));
  }

  async webSocketClose(ws: WebSocket, _code: number, _reason: string): Promise<void> {
    await this.onClose(ws, _code, _reason);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.onClose(ws, 1006, 'error');
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return new Response('ok', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }

    if (url.pathname === '/api/stats') {
      let players = 0;
      this.rooms.forEach((r) => { players += r.players.size; });
      return Response.json({ rooms: this.rooms.size, players });
    }

    if (request.headers.get('upgrade') === 'websocket' || url.pathname === '/ws') {
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      const connId = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      // tag 用来按连接定位；attachment 存连接状态（DO 重启后依然有效）
      this.ctx.acceptWebSocket(server, [connId]);
      server.serializeAttachment({ connId });
      this.conns.set(connId, { roomCode: '', seatIndex: -1, name: '' });
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('Not Found', { status: 404 });
  }

  // ==================== 消息处理 ====================

  private connIdOf(ws: WebSocket): string {
    const att = ws.deserializeAttachment() as { connId?: string } | null;
    if (att && att.connId) return att.connId;
    return (ws as unknown as { __connId: string }).__connId || '';
  }

  private send(ws: WebSocket, msg: unknown) {
    try { ws.send(JSON.stringify(msg)); } catch { /* 已断开 */ }
  }

  private sendToConn(connId: string, msg: unknown) {
    this.ctx.getWebSockets(connId).forEach((ws) => this.send(ws, msg));
  }

  private async onMessage(ws: WebSocket, raw: string) {
    let msg: any;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    const connId = this.connIdOf(ws);

    // ---------- 不依赖房间的消息 ----------
    if (msg.type === 'app-ping') {
      this.send(ws, { type: 'app-pong' });
      return;
    }

    if (msg.type === 'create-room') {
      await this.leaveCurrentRoom(connId);
      if (this.rooms.size >= MAX_ROOMS) {
        this.send(ws, { type: 'join-error', data: { message: '服务器房间已满，请稍后再试' } });
        return;
      }
      const name = String(msg.name || 'Player').slice(0, 8);
      const code = this.newRoomCode();
      const room = this.createRoom(code, connId);
      room.players.set(connId, { name, seatIndex: 0 });
      this.conns.set(connId, { roomCode: code, seatIndex: 0, name });
      this.send(ws, { type: 'room-created', data: { roomCode: code } });
      this.send(ws, {
        type: 'join-accepted',
        data: { seatIndex: 0, hostSeatIndex: 0, spectator: false, roomCode: code },
      });
      this.sendGameState(room, connId);
      await this.persist();
      return;
    }

    if (msg.type === 'join' || msg.type === 'reconnect') {
      await this.leaveCurrentRoom(connId);
      const code = String(msg.roomCode || '').trim();
      const room = this.rooms.get(code);
      if (!room) {
        this.send(ws, { type: 'join-error', data: { message: '房间不存在或已结束，请核对房间码' } });
        return;
      }
      this.handleJoin(room, connId, msg);
      await this.persist();
      return;
    }

    // ---------- 依赖房间的消息 ----------
    const conn = this.conns.get(connId);
    if (!conn || !conn.roomCode) return;
    const room = this.rooms.get(conn.roomCode);
    if (!room) return;
    const info = room.players.get(connId);
    if (!info) return;
    room.lastActivity = Date.now();

    switch (msg.type) {
      case 'start': {
        if (connId !== room.ownerConnId) {
          this.send(ws, { type: 'play-error', data: { message: '只有房主能开始游戏' } });
          return;
        }
        if (room.state.phase !== 'idle') return;
        const prev = room.state;
        const updatedPlayers = room.state.players.map((p, i) => {
          let connInfo: PlayerInfo | undefined;
          room.players.forEach((x) => { if (x.seatIndex === i) connInfo = x; });
          if (connInfo) return { ...p, isHuman: true, name: connInfo!.name };
          return p;
        });
        room.state = G.startRound({ ...room.state, players: updatedPlayers });
        room.confirmedSeats.clear();
        room.spectatorPromoted = false;
        room.decisiveApplied = false;
        this.afterMutation(room, prev);
        this.broadcastState(room);
        this.kick(room);
        await this.persist();
        return;
      }

      case 'lead-play': {
        if (room.state.phase !== 'leading' || room.state.currentPlayerIndex !== info.seatIndex) return;
        if (!room.state.players[info.seatIndex]?.isHuman) return;
        const prev = room.state;
        const cards = this.pickCards(room, info.seatIndex, msg.cardIds);
        if (cards.length === 0) return;
        // 服务器权威校验：牌型非法就明确报错让玩家重选（客户端不再自行猜测）
        const check = G.validatePlay(cards, 'leading', null, room.state.chainType, room.state.chainState, room.state.chainRank, room.state.isDecisiveRound);
        if (!check.valid) {
          // 先回权威状态，再发提示，避免提示被 game-state 里的 message 冲掉
          this.sendGameState(room, connId);
          this.sendToConn(connId, { type: 'play-error', data: { message: check.error || '无效牌型，请重新选择' } });
          return;
        }
        room.state = G.handleLeadPlay(room.state, cards, 'traditional');
        this.afterMutation(room, prev);
        this.broadcastState(room);
        this.kick(room);
        await this.persist();
        return;
      }

      case 'follow-play': {
        if (room.state.phase !== 'following' || room.state.currentPlayerIndex !== info.seatIndex) return;
        if (!room.state.players[info.seatIndex]?.isHuman) return;
        const prev = room.state;
        const cards = this.pickCards(room, info.seatIndex, msg.cardIds);
        if (cards.length === 0) return;
        // 决胜轮零分锁死：只能垫牌。客户端会显示"自动垫牌中"并发 fold-play，
        // 这里兜底处理万一收到 follow-play 的情况。
        const player = room.state.players[info.seatIndex];
        if (room.state.isDecisiveRound && player.score === 0) {
          const leadCount0 = room.state.leadPlay?.cards.length ?? cards.length;
          room.state = G.handleFold(room.state, cards.length === leadCount0 ? cards : undefined);
          this.afterMutation(room, prev);
          this.broadcastState(room);
          this.sendToConn(connId, { type: 'play-error', data: { message: '零分锁死！只能垫牌' } });
          this.kick(room);
          await this.persist();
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
          this.afterMutation(room, prev);
          this.broadcastState(room);
          this.sendToConn(connId, {
            type: 'play-error',
            data: { message: `${check.error || '无法压过当前最大牌'}，已自动垫牌` },
          });
          this.kick(room);
          await this.persist();
          return;
        }
        room.state = G.handleFollowPlay(room.state, cards, 'traditional');
        this.afterMutation(room, prev);
        this.broadcastState(room);
        this.kick(room);
        await this.persist();
        return;
      }

      case 'fold-play': {
        if (room.state.phase !== 'following' || room.state.currentPlayerIndex !== info.seatIndex) return;
        if (!room.state.players[info.seatIndex]?.isHuman) return;
        const prev = room.state;
        const cards = this.pickCards(room, info.seatIndex, msg.cardIds);
        // 垫牌在决胜轮零分锁死时也是合法动作（那时只能垫牌），不加额外限制。
        room.state = G.handleFold(room.state, cards.length > 0 ? cards : undefined);
        this.afterMutation(room, prev);
        this.broadcastState(room);
        this.kick(room);
        await this.persist();
        return;
      }

      case 'next-round': {
        room.confirmedSeats.add(info.seatIndex);
        const seats = connectedSeats(room);
        const allConfirmed = Array.from(seats).every((seat) => room.confirmedSeats.has(seat));
        if (allConfirmed) {
          this.startNextRound(room);
          await this.persist();
        }
        return;
      }

      case 'select-seat': {
        const requestedSeat = msg.seatIndex;
        if (typeof requestedSeat !== 'number' || requestedSeat < 1 || requestedSeat > 3) return;
        const seatTaken = Array.from(room.players.values()).some(
          (x) => x.seatIndex === requestedSeat && x !== info,
        );
        if (seatTaken) return;
        const oldSeat = info.seatIndex;
        info.seatIndex = requestedSeat;
        this.conns.get(connId)!.seatIndex = requestedSeat;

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
        this.send(ws, {
          type: 'join-accepted',
          data: { seatIndex: requestedSeat, hostSeatIndex: hostSeatOf(room), spectator: !canChange, roomCode: room.code },
        });
        this.broadcastLobbyUpdate(room);
        this.broadcastState(room);
        this.kick(room);
        await this.persist();
        return;
      }

      case 'request-replace-seat': {
        const requestedSeat = msg.seatIndex;
        if (typeof requestedSeat !== 'number' || requestedSeat < 1 || requestedSeat > 3) return;
        const s = room.state;
        if (s.players[requestedSeat].isHuman) return;
        const oldSeat = info.seatIndex;
        info.seatIndex = requestedSeat;
        this.conns.get(connId)!.seatIndex = requestedSeat;

        const canChange = s.phase === 'idle' || s.phase === 'game_over';
        if (canChange) {
          s.players = s.players.map((p, i) => {
            if (i === requestedSeat) return { ...p, isHuman: true, name: info.name };
            if (i === oldSeat) return { ...p, isHuman: false, name: AI_NAMES[oldSeat] };
            return p;
          });
        }
        this.send(ws, {
          type: 'replace-approved',
          data: {
            seatIndex: requestedSeat,
            state: maskStateForClient(room.state, requestedSeat),
            yourSeatIndex: requestedSeat,
            cumScores: room.cumScores,
            hostSeatIndex: hostSeatOf(room),
          },
        });
        this.broadcastLobbyUpdate(room);
        this.broadcastState(room);
        this.kick(room);
        await this.persist();
        return;
      }

      case 'leave': {
        await this.leaveCurrentRoom(connId);
        return;
      }
    }
  }

  private pickCards(room: Room, seatIndex: number, cardIds: any): G.Card[] {
    if (!Array.isArray(cardIds)) return [];
    const hand = room.state.players[seatIndex]?.hand || [];
    return cardIds.map((id: string) => hand.find((c) => c.id === id)).filter(Boolean) as G.Card[];
  }

  // ==================== 房间 ====================

  private newRoomCode(): string {
    for (let attempt = 0; attempt < 1000; attempt++) {
      const code = String(Math.floor(1000 + Math.random() * 9000));
      if (!this.rooms.has(code)) return code;
    }
    return String(Date.now()).slice(-6);
  }

  private createRoom(code: string, ownerConnId: string): Room {
    const room: Room = {
      code,
      ownerConnId,
      state: G.createInitialState(),
      cumScores: [0, 0, 0, 0],
      players: new Map(),
      confirmedSeats: new Set(),
      spectatorPromoted: false,
      decisiveApplied: false,
      timers: { trick: null, lipai: null, ai: null },
      createdAt: Date.now(),
      lastActivity: Date.now(),
    };
    this.rooms.set(code, room);
    return room;
  }

  private handleJoin(room: Room, connId: string, msg: any) {
    const s = room.state;
    const name = String(msg.name || 'Player').slice(0, 8);
    const isReconnectMsg = msg.type === 'reconnect';
    const originalSeat = typeof msg.originalSeat === 'number' ? msg.originalSeat : -1;

    // 同名旧连接（断线重连）→ 顶替
    let existingConnId: string | null = null;
    room.players.forEach((x, cid) => {
      if (x.name === name && cid !== connId) existingConnId = cid;
    });
    if (existingConnId) {
      room.players.delete(existingConnId);
      this.conns.delete(existingConnId);
    }

    const wasEmpty = room.players.size === 0;
    if (wasEmpty) room.ownerConnId = connId;

    const usedSeats = new Set<number>([hostSeatOf(room)]);
    room.players.forEach((x) => {
      if (x.seatIndex >= 0) usedSeats.add(x.seatIndex);
    });

    let seatIndex: number;
    if (wasEmpty) {
      seatIndex = 0;
    } else if (isReconnectMsg && originalSeat >= 0 && originalSeat <= 3 && !usedSeats.has(originalSeat)) {
      seatIndex = originalSeat;
    } else {
      const availableSeats: number[] = [];
      for (let i = 0; i <= 3; i++) {
        if (i === hostSeatOf(room)) continue;
        if (!usedSeats.has(i)) availableSeats.push(i);
      }
      seatIndex = availableSeats.length > 0 ? availableSeats[0] : -1;
    }

    room.players.set(connId, { name, seatIndex });
    this.conns.set(connId, { roomCode: room.code, seatIndex, name });
    const isReconnectSeat = isReconnectMsg && seatIndex === originalSeat;

    const isSpectatorSeat = seatIndex >= 0 && !s.players[seatIndex]?.isHuman;
    const isBetweenRounds = s.phase === 'idle' || s.phase === 'game_over';

    if (seatIndex >= 0 && (isBetweenRounds || !isSpectatorSeat || isReconnectSeat)) {
      s.players = s.players.map((p, i) =>
        i === seatIndex ? { ...p, isHuman: true, name } : p,
      );
    }

    const shouldSpectate = isSpectatorSeat && !isBetweenRounds && !isReconnectSeat;
    this.sendToConn(connId, {
      type: 'join-accepted',
      data: { seatIndex, hostSeatIndex: hostSeatOf(room), spectator: shouldSpectate, roomCode: room.code },
    });
    this.sendGameState(room, connId);
    this.broadcastLobbyUpdate(room);
    this.kick(room);
  }

  private async onClose(ws: WebSocket, _code: number, _reason: string) {
    const connId = this.connIdOf(ws);
    if (!connId) return;
    await this.leaveCurrentRoom(connId);
  }

  private async leaveCurrentRoom(connId: string) {
    const conn = this.conns.get(connId);
    if (!conn || !conn.roomCode) return;
    const room = this.rooms.get(conn.roomCode);
    this.conns.delete(connId);
    if (!room) return;

    const info = room.players.get(connId);
    if (!info) return;
    room.players.delete(connId);

    const vacatedSeat = info.seatIndex;
    if (vacatedSeat >= 0) {
      // 座位是否还有别的连接
      let stillConnected = false;
      room.players.forEach((x) => { if (x.seatIndex === vacatedSeat) stillConnected = true; });
      if (!stillConnected) this.handleSeatVacancy(room, vacatedSeat);
    }
    room.confirmedSeats.delete(vacatedSeat);

    if (room.ownerConnId === connId) {
      let next: string | null = null;
      for (const [cid, x] of room.players) {
        if (x.seatIndex >= 0) { next = cid; break; }
      }
      if (!next) {
        for (const [cid] of room.players) { next = cid; break; }
      }
      if (next) {
        room.ownerConnId = next;
        this.broadcastLobbyUpdate(room);
        this.broadcastState(room);
      } else {
        room.ownerConnId = null;
        clearTimers(room);
        // 空房间保留 2 分钟
        room.lastActivity = Date.now();
      }
    }

    this.kick(room);
    this.sendToConn(connId, { type: 'host-disconnected', data: { message: '已退出房间' } });
    await this.persist();
  }

  private handleSeatVacancy(room: Room, vacatedSeat: number) {
    const s = room.state;
    const isBetweenRounds = s.phase === 'idle' || s.phase === 'game_over';

    let firstPureSpectatorConnId: string | null = null;
    room.players.forEach((info, connId) => {
      if (info.seatIndex === -1 && !firstPureSpectatorConnId) firstPureSpectatorConnId = connId;
    });

    if (isBetweenRounds && firstPureSpectatorConnId) {
      const info = room.players.get(firstPureSpectatorConnId)!;
      info.seatIndex = vacatedSeat;
      this.conns.get(firstPureSpectatorConnId)!.seatIndex = vacatedSeat;
      s.players = s.players.map((p, i) =>
        i === vacatedSeat ? { ...p, isHuman: true, name: info.name } : p,
      );
      this.sendToConn(firstPureSpectatorConnId, {
        type: 'join-accepted',
        data: { seatIndex: vacatedSeat, hostSeatIndex: hostSeatOf(room), spectator: false, roomCode: room.code },
      });
      this.sendGameState(room, firstPureSpectatorConnId);
    } else if (!isBetweenRounds && firstPureSpectatorConnId) {
      const info = room.players.get(firstPureSpectatorConnId)!;
      s.players = s.players.map((p, i) =>
        i === vacatedSeat ? { ...p, isHuman: false, name: AI_NAMES[vacatedSeat] } : p,
      );
      info.seatIndex = vacatedSeat;
      this.conns.get(firstPureSpectatorConnId)!.seatIndex = vacatedSeat;
      this.sendToConn(firstPureSpectatorConnId, {
        type: 'join-accepted',
        data: { seatIndex: vacatedSeat, hostSeatIndex: hostSeatOf(room), spectator: true, roomCode: room.code },
      });
      this.sendGameState(room, firstPureSpectatorConnId);
    } else {
      s.players = s.players.map((p, i) =>
        i === vacatedSeat ? { ...p, isHuman: false, name: AI_NAMES[vacatedSeat] } : p,
      );
    }

    this.broadcastLobbyUpdate(room);
    this.kick(room);
  }

  private startNextRound(room: Room) {
    const s = room.state;
    if (s.phase !== 'game_over') return;
    const prev = s;

    const { dealerIndex, dealerStreak, chiQianMultiplier, liPaiMultiplier } = G.calculateNextDealer(s);
    const fresh = G.createInitialState();

    const updatedPlayers = s.players.map((p, i) => {
      if (i === hostSeatOf(room)) return p;
      let connInfo: PlayerInfo | undefined;
      room.players.forEach((info) => { if (info.seatIndex === i) connInfo = info; });
      if (connInfo) return { ...p, isHuman: true, name: connInfo!.name };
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

    this.afterMutation(room, prev);
    this.broadcastState(room);
    this.kick(room);
  }

  // ==================== 发送 ====================

  private sendGameState(room: Room, connId: string) {
    const info = room.players.get(connId);
    if (!info) return;
    const isPureSpectator = info.seatIndex === -1;
    const isWaitingSpectator = info.seatIndex >= 0 && !room.state.players[info.seatIndex]?.isHuman;
    const maskedState = (isPureSpectator || isWaitingSpectator)
      ? maskStateForSpectator(room.state)
      : maskStateForClient(room.state, info.seatIndex);

    let queuePosition: number | undefined;
    if (isPureSpectator) {
      let idx = 0;
      room.players.forEach((p) => {
        if (p.seatIndex === -1) idx++;
        if (p === info) { queuePosition = idx; }
      });
    }

    this.sendToConn(connId, {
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

  private broadcastState(room: Room) {
    room.players.forEach((_info, connId) => this.sendGameState(room, connId));
  }

  private broadcastLobbyUpdate(room: Room) {
    const s = room.state;
    const players = s.players.map((p, i) => ({
      name: p.name,
      seatIndex: i,
      isHuman: p.isHuman,
    }));
    room.players.forEach((_info, connId) => {
      this.sendToConn(connId, {
        type: 'lobby-update',
        data: { players, gamePhase: s.phase },
      });
    });
  }

  // ==================== 游戏循环 ====================

  private afterMutation(room: Room, prev: G.GameState) {
    const s = room.state;

    if (s.phase === 'trick_end' && prev.phase !== 'trick_end') {
      if (s.lastTrickBonus.some((v) => v !== 0)) {
        room.cumScores = room.cumScores.map((v, i) => v + s.lastTrickBonus[i]);
      }
    }

    if (s.phase === 'lipai' && s.lipaiResult && prev.phase !== 'lipai') {
      room.cumScores = room.cumScores.map((v, i) => v + s.lipaiResult!.scores[i]);
    }

    if (s.phase === 'game_over' && !s.lipaiResult && !room.decisiveApplied) {
      room.decisiveApplied = true;
      const deltas = G.calculateDecisiveTotalScores(G.calculateDecisiveScores(s), s.decisiveRoundWinner);
      room.cumScores = room.cumScores.map((v, i) => v + deltas[i]);
    }
  }

  private kick(room: Room) {
    clearTimers(room);
    const s = room.state;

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
        this.afterMutation(room, prev);
        this.broadcastState(room);
        this.kick(room);
        void this.persist();
      }, 800);
      return;
    }

    if (s.phase === 'lipai' && s.lipaiResult) {
      const level = s.lipaiResult.lipai.animationLevel;
      const delay = level === 0 ? 500 : level === 1 ? 1500 : level === 2 ? 2500 : 3500;
      room.timers.lipai = setTimeout(() => {
        const prev = room.state;
        const winner = room.state.lipaiResult!.playerIndex;
        room.state = {
          ...room.state,
          phase: 'game_over',
          decisiveRoundWinner: winner,
          message: `例牌天胡！${room.state.players[winner].name}【${room.state.lipaiResult!.lipai.name}】${room.state.lipaiResult!.lipai.multiplier}分`,
        };
        this.afterMutation(room, prev);
        this.broadcastState(room);
        this.kick(room);
        void this.persist();
      }, delay);
      return;
    }

    if (s.phase === 'leading' || s.phase === 'following') {
      const player = s.players[s.currentPlayerIndex];
      const seatTaken = player.isHuman && this.seatHasConnection(room, s.currentPlayerIndex);
      if (!seatTaken) {
        room.timers.ai = setTimeout(() => this.aiMove(room), 100);
      }
      return;
    }

    if (s.phase === 'game_over') {
      this.promoteSpectators(room);
    }
  }

  private seatHasConnection(room: Room, seatIndex: number): boolean {
    for (const info of room.players.values()) {
      if (info.seatIndex === seatIndex) return true;
    }
    return false;
  }

  private aiMove(room: Room) {
    const s = room.state;
    const player = s.players[s.currentPlayerIndex];
    if (player.isHuman && this.seatHasConnection(room, s.currentPlayerIndex)) return;
    const prev = s;

    if (s.phase === 'leading') {
      const allScores = s.players.map((p) => p.score);
      const ctx = G.buildGameContext(
        player.hand, s.playedCards, player.score,
        s.isDecisiveRound, s.wenZunAppeared,
        allScores, s.chainOpenCount, s.totalDecisiveRounds,
        s.decisiveParticipation, s.currentPlayerIndex,
      );
      const cards = G.aiSelectLeadCards(player.hand, s.isDecisiveRound, s.wenZunAppeared, ctx, s.trickNumber);
      room.state = G.handleLeadPlay(s, cards, 'traditional');
    } else if (s.phase === 'following' && s.currentBestPlay?.play) {
      const allScores = s.players.map((p) => p.score);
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

    this.afterMutation(room, prev);
    this.broadcastState(room);
    this.kick(room);
    void this.persist();
  }

  private promoteSpectators(room: Room) {
    if (room.spectatorPromoted) return;
    const s = room.state;

    const pureSpectators: string[] = [];
    const waitingSpectators: string[] = [];
    room.players.forEach((info, connId) => {
      if (info.seatIndex === -1) pureSpectators.push(connId);
      else if (info.seatIndex >= 0 && info.seatIndex < s.players.length && !s.players[info.seatIndex]?.isHuman) {
        waitingSpectators.push(connId);
      }
    });

    if (pureSpectators.length === 0 && waitingSpectators.length === 0) return;

    const promotedNames = new Map<number, string>();
    const promotedConns = new Set<string>();

    waitingSpectators.forEach((connId) => {
      const info = room.players.get(connId)!;
      promotedNames.set(info.seatIndex, info.name);
      promotedConns.add(connId);
    });

    if (pureSpectators.length > 0) {
      const usedSeats = new Set<number>([hostSeatOf(room)]);
      room.players.forEach((info) => {
        if (info.seatIndex >= 0) usedSeats.add(info.seatIndex);
      });
      const availableSeats: number[] = [];
      for (let i = 0; i <= 3; i++) {
        if (i === hostSeatOf(room)) continue;
        if (!usedSeats.has(i)) availableSeats.push(i);
      }

      pureSpectators.forEach((connId, idx) => {
        if (idx >= availableSeats.length) return;
        const assignedSeat = availableSeats[idx];
        const info = room.players.get(connId)!;
        info.seatIndex = assignedSeat;
        this.conns.get(connId)!.seatIndex = assignedSeat;
        promotedNames.set(assignedSeat, info.name);
        promotedConns.add(connId);
      });
    }

    if (promotedNames.size === 0) return;
    room.spectatorPromoted = true;

    room.state = {
      ...room.state,
      players: room.state.players.map((p, i) => {
        if (promotedNames.has(i)) return { ...p, isHuman: true, name: promotedNames.get(i)! };
        return p;
      }),
      cumulativeScores: room.cumScores,
    };

    room.players.forEach((_info, connId) => {
      if (!promotedConns.has(connId)) return;
      const info = room.players.get(connId)!;
      this.sendToConn(connId, {
        type: 'join-accepted',
        data: { seatIndex: info.seatIndex, hostSeatIndex: hostSeatOf(room), spectator: false, roomCode: room.code },
      });
      this.sendGameState(room, connId);
    });

    this.broadcastLobbyUpdate(room);
    this.kick(room);
  }

  // ==================== 持久化 ====================

  private async persist() {
    const data: SerializedRooms = { rooms: [] };
    this.rooms.forEach((room) => {
      data.rooms.push({
        code: room.code,
        ownerConnId: room.ownerConnId,
        state: room.state,
        cumScores: room.cumScores,
        players: Array.from(room.players.entries()),
        confirmedSeats: Array.from(room.confirmedSeats),
        spectatorPromoted: room.spectatorPromoted,
        decisiveApplied: room.decisiveApplied,
        createdAt: room.createdAt,
        lastActivity: room.lastActivity,
      });
    });
    await this.ctx.storage.put('rooms', data);
  }

  private restore(saved: SerializedRooms) {
    saved.rooms.forEach((r) => {
      const room: Room = {
        code: r.code,
        ownerConnId: r.ownerConnId,
        state: r.state,
        cumScores: r.cumScores,
        players: new Map(r.players),
        confirmedSeats: new Set(r.confirmedSeats),
        spectatorPromoted: r.spectatorPromoted,
        decisiveApplied: r.decisiveApplied,
        timers: { trick: null, lipai: null, ai: null },
        createdAt: r.createdAt,
        lastActivity: r.lastActivity,
      };
      this.rooms.set(room.code, room);
    });
  }
}

interface SerializedRooms {
  rooms: Array<{
    code: string;
    ownerConnId: string | null;
    state: G.GameState;
    cumScores: number[];
    players: Array<[string, PlayerInfo]>;
    confirmedSeats: number[];
    spectatorPromoted: boolean;
    decisiveApplied: boolean;
    createdAt: number;
    lastActivity: number;
  }>;
}
