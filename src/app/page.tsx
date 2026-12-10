'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo, memo } from 'react';
import {
  type Card, type ChainType, type GameState,
  type LipaiResult, type DecisiveScoreDetail, type BonusEntry,
  SUIT_SYMBOLS, RANK_DISPLAY, CARD_HANZI,
  type UIMode, CARD_HANZI_HANT, CARD_BAOMU_POKER,
  UI_MODE_LABELS,
  createInitialState, startRound,
  buildGameContext, aiSelectLeadCards, aiSelectFollowCards,
  handleLeadPlay, handleFollowPlay, handleFold,
  canPlayCards, validatePlay, calculateDecisiveScores,
  calculateDecisiveTotalScores, getChainTypeName,
  calculateNextDealer,
} from '@/lib/game';
import LanGame, { type HostDiscoveredEvent } from '@/lib/capacitor-plugins';
import { GameNetwork } from '@/lib/network';

// ========== Helpers & Types ==========

/** AI玩家名字，按座位号索引：0号=小红, 1号=小明, 2号=小丽, 3号=小刚 */
const AI_NAMES = ['小红', '小明', '小丽', '小刚'];

function isNative(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as any).Capacitor;
  if (!cap) return false;
  // @capacitor/core 在普通浏览器里也会注入 window.Capacitor，
  // 必须检查平台，否则 Web 端会误走安卓原生插件分支。
  if (typeof cap.isNativePlatform === 'function') return !!cap.isNativePlatform();
  if (typeof cap.getPlatform === 'function') return cap.getPlatform() !== 'web';
  return false;
}

type NetworkMode = 'offline' | 'host' | 'client';

interface DiscoveredHost {
  ip: string;
  port: number;
  hostName: string;
  lastSeen: number;
  /** 公网部署时由中继服务器返回的完整 WebSocket 地址 */
  wsUrl?: string;
}

/** Mask game state for a specific client: hide other players' hands */
function maskStateForClient(state: GameState, seatIndex: number): GameState {
  // During lipai reveal or game_over with lipai result, show all hands
  if (state.phase === 'lipai' || (state.phase === 'game_over' && state.lipaiResult)) {
    return state;
  }
  const masked = JSON.parse(JSON.stringify(state));
  masked.players.forEach((p: any, i: number) => {
    if (i !== seatIndex) {
      p.handCount = p.hand.length;
      p.hand = [];
    }
  });
  return masked;
}

/** v2.15: Mask game state for spectators — hide ALL players' hands (both pure spectators & substitute spectators) */
function maskStateForSpectator(state: GameState): GameState {
  // During lipai reveal or game_over with lipai result, show all hands (same as maskStateForClient)
  if (state.phase === 'lipai' || (state.phase === 'game_over' && state.lipaiResult)) {
    return state;
  }
  const masked = JSON.parse(JSON.stringify(state));
  masked.players.forEach((p: any) => {
    p.handCount = p.hand.length;
    p.hand = [];
  });
  return masked;
}

// ========== 子组件 ==========

/** 分牌数量徽章 */
const ScoreBadge = memo(function ScoreBadge({ count }: { count: number }) {
  return count === 0
    ? (
      <div className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 bg-gray-500/30 text-gray-400">
        0
      </div>
    )
    : (
      <div className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 bg-green-500 text-white shadow-[0_0_6px_rgba(74,222,128,0.8)]">
        {count}
      </div>
    );
});

/** 紧凑型UI模式切换器 */
const UiModeSwitcher = memo(function UiModeSwitcher({ uiMode, onUiModeChange }: { uiMode: UIMode; onUiModeChange: (m: UIMode) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(o => !o)}
        className="bg-black/50 text-white text-xs font-bold rounded px-2 py-1 border border-white/20 outline-none cursor-pointer whitespace-nowrap w-full"
      >
        {UI_MODE_LABELS[uiMode]} ▾
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 bg-gray-900/95 border border-white/20 rounded shadow-xl z-50 overflow-hidden w-full">
          {(Object.entries(UI_MODE_LABELS) as [UIMode, string][]).map(([key, label]) => (
            <button
              key={key}
              onClick={() => { onUiModeChange(key); setOpen(false); }}
              className={`block w-full text-center px-2 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                key === uiMode ? 'bg-amber-500 text-white' : 'text-white/80 hover:bg-white/10'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
});

/** 玩家名标签 */
const PlayerLabel = memo(function PlayerLabel({
  name, score, isActive, isVertical, isHost,
}: {
  name: string; score: number; isActive: boolean; isVertical: boolean; isHost?: boolean;
}) {
  const chars = name.split('');
  // 房主：蓝色边框始终不变，名字黑色，出牌时黄色底色（和普通玩家一样）
  // 普通玩家：出牌时黄底+橙色边框，平时白底+灰色边框
  const bgClass = isActive
    ? isHost
      ? 'bg-amber-100 border-2 border-blue-400'
      : 'bg-amber-100 border-2 border-amber-400'
    : isHost
      ? 'bg-white/70 border-2 border-blue-400'
      : 'bg-white/70 border border-gray-200';

  return (
    <div
      className={`px-2 py-0.5 rounded-lg text-center shrink-0 ${bgClass}`}
      style={score >= 1 ? { outline: '2px solid #4ade80', outlineOffset: '3px' } : undefined}
    >
      {isVertical && chars.length > 1 ? (
        <div className="flex flex-col items-center leading-tight">
          {chars.map((ch, i) => (
            <span key={i} className="font-bold text-sm text-gray-800">{ch}</span>
          ))}
        </div>
      ) : (
        <span className="font-bold text-sm text-gray-800">{name}</span>
      )}
    </div>
  );
});

/** 庄家徽章 */
const DealerBadge = memo(function DealerBadge() {
  return (
    <div className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 bg-red-500 text-white shadow-[0_0_6px_rgba(239,68,68,0.6)]">
      庄
    </div>
  );
});

const CardDisplay = memo(function CardDisplay({ card, uiMode }: { card: Card; uiMode: UIMode }) {
  const isWu = card.suit === 'heart' || card.suit === 'diamond';

  if (uiMode === 'traditional') {
    return (
      <div className="w-full h-full rounded bg-black flex items-center justify-center overflow-hidden">
        <img src={`/tiles/${card.id}.png`} alt={card.id} className="w-full h-full object-contain" />
      </div>
    );
  }

  if (uiMode === 'hans' || uiMode === 'hant') {
    const hanziMap = uiMode === 'hant' ? CARD_HANZI_HANT : CARD_HANZI;
    const hanzi = hanziMap[card.id] || card.id;
    return (
      <div className={`w-full h-full rounded bg-black flex items-center justify-center font-card text-lg font-bold ${isWu ? 'text-red-500' : 'text-white'}`}>
        {hanzi}
      </div>
    );
  }

  // poker mode
  const suitSymbol = SUIT_SYMBOLS[card.suit];
  const rankStr = RANK_DISPLAY[card.rank];
  return (
    <div className="w-full h-full rounded bg-white border border-gray-300 flex flex-col items-center justify-center leading-none">
      <span className={`text-[10px] font-bold ${isWu ? 'text-red-600' : 'text-gray-800'}`}>{suitSymbol}</span>
      <span className={`text-[11px] font-bold ${isWu ? 'text-red-600' : 'text-gray-800'}`}>{rankStr}</span>
    </div>
  );
});

/** 回合出牌展示 */
const TrickPlayDisplay = memo(function TrickPlayDisplay({ trickPlay, uiMode }: { trickPlay: { cards: Card[]; isFold: boolean } | null; uiMode: UIMode }) {
  const isTall = uiMode === 'traditional';
  const cardW = 'w-[30px]';
  const cardH = isTall ? 'h-[66px]' : 'h-[44px]';

  if (!trickPlay) return null;
  if (trickPlay.isFold) {
    return (
      <div className="flex gap-0.5">
        {trickPlay.cards.map((_, i) => (
          <div key={i} className={`${cardW} ${cardH} rounded bg-black`} />
        ))}
      </div>
    );
  }
  return (
    <div className="flex gap-0.5">
      {trickPlay.cards.map((card, i) => (
        <div key={i} className={`${cardW} ${cardH} rounded overflow-hidden`}><CardDisplay card={card} uiMode={uiMode} /></div>
      ))}
    </div>
  );
});

/** 决胜轮结算面板 */
const ScoreSettlement = memo(function ScoreSettlement({
  scores, players, winnerIndex, deltas, roundBonusTotal, roundBonusLog, chainType, suppressionCount, dealerIndex,
}: {
  scores: DecisiveScoreDetail[];
  players: { name: string; score: number }[];
  winnerIndex: number;
  cumulativeScores: number[];
  deltas: number[];
  roundBonusTotal: number[];
  roundBonusLog: BonusEntry[];
  chainType: ChainType;
  suppressionCount: number;
  dealerIndex: number;
}) {
  const hasChain = chainType !== 'none' && suppressionCount > 0;
  const isSingleSup = hasChain && suppressionCount === 1;
  const isMultiSup = hasChain && suppressionCount >= 2;

  // 计算总得分：三人得分求和再反号 + 赢家的尊钱贺钱
  const losersTotalScore = scores.reduce((sum, s) => sum + s.totalScore, 0);
  const winnerBonusGain = roundBonusTotal[winnerIndex] || 0;
  const winnerTotal = losersTotalScore + winnerBonusGain;

  return (
    <div className="bg-white/95 rounded-xl p-4 w-full max-w-md shadow-xl">
      <div className="text-center mb-3">
        <span className="text-amber-700 font-bold text-xl">{players[winnerIndex].name}</span> 赢得本局！{' '}
        <span className="text-amber-600 font-bold text-base">
          本局总得分{winnerTotal >= 0 ? '+' : ''}{winnerTotal}分
        </span>
      </div>
      {hasChain && (
        <div className="text-center mb-2">
          <span className="text-sm font-bold text-red-600">
            {getChainTypeName(chainType)} · 压制{suppressionCount}次{isSingleSup && ' · 包赔'}{isMultiSup && ` · ${Math.pow(2, suppressionCount)}倍率`}
          </span>
        </div>
      )}
      <div className="space-y-2">
        {scores.filter(s => s.playerId !== winnerIndex).map(s => (
          <div key={s.playerId} className="flex justify-between items-center text-sm border-b border-gray-100 pb-1.5">
            <span className="font-semibold w-16">
              {players[s.playerId].name}{s.playerId === dealerIndex && <span className="ml-0.5 text-[10px] bg-red-600 text-white px-1 rounded">庄</span>}
            </span>
            <div className="flex gap-1 text-[10px] text-gray-400">
              <span className="text-amber-600 font-bold">{s.baseScore}分</span>
              <span className={s.tongShaCoeff !== 1 ? 'text-amber-600 font-bold' : ''}>x{s.tongShaCoeff}通</span>
              <span className={s.decisiveMultiplier !== 1 ? 'text-amber-600 font-bold' : ''}>x{s.decisiveMultiplier}决</span>
              {s.dealerMultiplier !== 1 && <span className="text-amber-600 font-bold">x{s.dealerMultiplier}庄</span>}
              {s.chiQianAmount > 0 && <span className="text-amber-600 ml-1 font-bold">+{s.chiQianAmount}钳</span>}
              {s.isBaoPeiPayer && <span className="text-red-500 ml-1">包赔</span>}
            </div>
            <span className={`font-bold min-w-[60px] text-right ${s.totalScore > 0 ? 'text-red-600' : s.totalScore < 0 ? 'text-green-600' : 'text-gray-500'}`}>
              {s.totalScore > 0 ? `-${s.totalScore}` : s.totalScore < 0 ? `+${Math.abs(s.totalScore)}` : '±0'}分
            </span>
          </div>
        ))}
      </div>
      {roundBonusLog.length > 0 && (
        <div className="mt-2 pt-2 border-t border-amber-200">
          <div className="text-xs text-amber-700 font-semibold text-center mb-1">尊钱/贺钱（已即时结算）</div>
          <div className="flex justify-center gap-3 mb-1">
            {players.map((p, i) => (
              <span key={i} className={`text-xs font-bold ${roundBonusTotal[i] > 0 ? 'text-green-600' : roundBonusTotal[i] < 0 ? 'text-red-600' : 'text-gray-400'}`}>
                {p.name}: {roundBonusTotal[i] > 0 ? '+' : ''}{roundBonusTotal[i]}
              </span>
            ))}
          </div>
          {roundBonusLog.map((entry, i) => (
            <div key={i} className="text-sm text-center py-0.5">
              <span className={`font-bold ${entry.type === 'zun' ? 'text-purple-600' : 'text-blue-600'}`}>
                {entry.type === 'zun' ? '尊钱' : '贺钱'}
              </span>
              {entry.chainNote && <span className="text-red-500 text-xs">{entry.chainNote}</span>}
              <span className="text-gray-400 text-xs ml-1">
                （{entry.playerDeltas.map((d, j) => d !== 0 ? `${players[j].name}${d > 0 ? '+' : ''}${d}` : '').filter(Boolean).join(' ')}）
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

/** 例牌动画 */
function LipaiAnimation({ lipaiResult, playerName }: { lipaiResult: LipaiResult; playerName: string }) {
  const level = lipaiResult.lipai.animationLevel;
  if (level === 0) return null;
  if (level === 1) {
    return (
      <div className="fixed inset-0 z-50 flex items-start justify-center pt-24 pointer-events-none">
        <div className="bg-amber-500 text-white px-6 py-3 rounded-xl shadow-2xl animate-bounce font-bold text-lg">
          {playerName}【{lipaiResult.lipai.name}】{lipaiResult.lipai.multiplier}分
        </div>
      </div>
    );
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center pointer-events-none" style={{ backgroundColor: level === 3 ? 'rgba(0,0,0,0.7)' : 'rgba(0,0,0,0.4)' }}>
      <div className={`flex flex-col items-center gap-3 ${level === 3 ? 'animate-pulse' : ''}`}>
        <div className="text-4xl font-black text-amber-400 drop-shadow-lg" style={{ textShadow: '0 0 20px rgba(251,191,36,0.8)' }}>
          例牌天胡！
        </div>
        <div className="text-2xl font-bold text-white">{playerName}</div>
        <div className="bg-red-600 text-white px-6 py-2 rounded-xl text-xl font-black shadow-xl" style={{ boxShadow: '0 0 30px rgba(220,38,38,0.6)' }}>
          【{lipaiResult.lipai.name}】
        </div>
        <div className="text-3xl font-black text-amber-300" style={{ textShadow: '0 0 15px rgba(251,191,36,0.6)' }}>
          {lipaiResult.lipai.multiplier}分
        </div>
      </div>
    </div>
  );
}

/** 例牌手牌展示（整合版：标题+玩家名+手牌+分数，纵向排列不遮挡） */
function LipaiHandDisplay({ players, lipaiWinnerIndex, dealerIndex, lipaiResult, uiMode }: {
  players: { hand: Card[]; name: string }[];
  lipaiWinnerIndex: number;
  dealerIndex: number;
  lipaiResult: LipaiResult;
  uiMode: UIMode;
}) {
  const winner = players[lipaiWinnerIndex];
  if (!winner) return null;
  const isTall = uiMode === 'traditional';
  const cardH = isTall ? 'h-[87px]' : 'h-[58px]';
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 py-4">
      {/* 顶部：例牌天胡标题 */}
      <span className="bg-red-600 text-white px-4 py-1 rounded-lg text-base font-black animate-pulse shadow-lg">
        例牌天胡！
      </span>

      {/* 玩家名 */}
      <div className="bg-white/90 px-3 py-0.5 rounded-lg text-sm font-black text-gray-800 shadow">
        {winner.name} 🏆
        {lipaiWinnerIndex === dealerIndex && (
          <span className="text-[10px] bg-red-600 text-white px-1 rounded ml-1">庄</span>
        )}
      </div>

      {/* 手牌 */}
      <div className="flex gap-1 bg-black/30 p-2 rounded-xl">
        {winner.hand.map((card, i) => (
          <div
            key={i}
            className={`w-10 ${cardH} rounded overflow-hidden ${isTall ? 'border-2 border-yellow-400' : ''}`}
          >
            <CardDisplay card={card} uiMode={uiMode} />
          </div>
        ))}
      </div>

      {/* 底部：牌型名称+分数 */}
      <div className="bg-red-700 text-white px-4 py-1.5 rounded-lg font-bold shadow-md">
        【{lipaiResult.lipai.name}】{lipaiResult.lipai.multiplier}分
      </div>
    </div>
  );
}

/** 例牌结算面板 */
function LipaiSettlement({ lipaiResult, players, dealerIndex, liPaiMultiplier, dealerStreak, chiQianMultiplier }: {
  lipaiResult: LipaiResult;
  players: { name: string }[];
  dealerIndex: number;
  liPaiMultiplier: number;
  dealerStreak: number;
  chiQianMultiplier: number;
}) {
  const wi = lipaiResult.playerIndex;
  const winnerTotal = lipaiResult.scores[wi];
  const dealerMult = Math.pow(2, dealerStreak);
  const chiQianPerLoser = 1 * chiQianMultiplier;
  return (
    <div className="bg-white/95 rounded-xl p-4 w-full max-w-md shadow-xl mt-2">
      <div className="text-center mb-3">
        <span className="text-red-600 font-bold text-xl">{players[wi].name} 🏆</span>{' '}
        <span className="text-amber-600 font-bold text-base">
          【{lipaiResult.lipai.name}】本局总得分{winnerTotal >= 0 ? '+' : ''}{winnerTotal}分
        </span>
      </div>
      <div className="space-y-2">
        {[0,1,2,3].filter(i => i !== wi).map(i => {
          const isDealerInvolved = wi === dealerIndex || i === dealerIndex;
          return (
            <div key={i} className="flex justify-between items-center text-sm border-b border-gray-100 pb-1.5">
              <span className="font-semibold w-16">
                {players[i].name}{i === dealerIndex && <span className="ml-0.5 text-[10px] bg-red-600 text-white px-1 rounded">庄</span>}
              </span>
              <span className="text-[10px] text-gray-400">
                <span className="text-amber-600 font-bold">{lipaiResult.lipai.multiplier}分</span>{liPaiMultiplier > 1 ? <span className="text-amber-600 font-bold">x{liPaiMultiplier}例</span> : <span>x{liPaiMultiplier}例</span>}{isDealerInvolved && dealerMult > 1 && <span className="text-amber-600 font-bold">x{dealerMult}庄</span>}<span className="text-amber-600 ml-1 font-bold">+{chiQianPerLoser}钳</span>
              </span>
              <span className={`font-bold min-w-[60px] text-right ${lipaiResult.scores[i] > 0 ? 'text-green-600' : lipaiResult.scores[i] < 0 ? 'text-red-600' : 'text-gray-500'}`}>
                {lipaiResult.scores[i] > 0 ? '+' : ''}{lipaiResult.scores[i]}分
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}



/** 玩家区域（独立组件，避免在主组件内定义）
 *  position: 视觉位置 0=底部, 1=左侧, 2=顶部, 3=右侧
 */
const PlayerArea = memo(function PlayerArea({
  playerIndex, name, score, isActive, isDealer, trickPlay, position, isHost, uiMode,
}: {
  playerIndex: number;
  name: string;
  score: number;
  isActive: boolean;
  isDealer: boolean;
  trickPlay: { cards: Card[]; isFold: boolean } | null;
  position: number; // 0=bottom, 1=left, 2=top, 3=right
  isHost?: boolean;
  uiMode: UIMode;
}) {
  // 位置相关的偏移方向，基于视觉位置而非座位号
  const scorePos: Record<number, 'left' | 'right' | 'top' | 'bottom'> = { 0: 'left', 1: 'top', 2: 'right', 3: 'bottom' };
  const dealerPos: Record<number, 'left' | 'right' | 'top' | 'bottom'> = { 0: 'right', 1: 'bottom', 2: 'left', 3: 'top' };
  const trickPos: Record<number, 'above' | 'below' | 'left' | 'right'> = { 0: 'above', 1: 'right', 2: 'below', 3: 'left' };

  const sp = scorePos[position];
  const dp = dealerPos[position];
  const tp = trickPos[position];

  const label = (
    <div className="relative">
      <PlayerLabel name={name} score={score} isActive={isActive} isVertical={position === 1 || position === 3} isHost={isHost} />
      {sp === 'left' && <div className="absolute right-full mr-1 top-1/2 -translate-y-1/2"><ScoreBadge count={score} /></div>}
      {sp === 'right' && <div className="absolute left-full ml-1 top-1/2 -translate-y-1/2"><ScoreBadge count={score} /></div>}
      {sp === 'top' && <div className="absolute bottom-full mb-1 left-1/2 -translate-x-1/2"><ScoreBadge count={score} /></div>}
      {sp === 'bottom' && <div className="absolute top-full mt-1 left-1/2 -translate-x-1/2"><ScoreBadge count={score} /></div>}
      {isDealer && dp === 'left' && <div className="absolute right-full mr-1 top-1/2 -translate-y-1/2"><DealerBadge /></div>}
      {isDealer && dp === 'right' && <div className="absolute left-full ml-1 top-1/2 -translate-y-1/2"><DealerBadge /></div>}
      {isDealer && dp === 'top' && <div className="absolute bottom-full mb-1 left-1/2 -translate-x-1/2"><DealerBadge /></div>}
      {isDealer && dp === 'bottom' && <div className="absolute top-full mt-1 left-1/2 -translate-x-1/2"><DealerBadge /></div>}
    </div>
  );

  const trickDisplay = <TrickPlayDisplay trickPlay={trickPlay} uiMode={uiMode} />;

  if (tp === 'above') return <div className="flex flex-col items-center gap-0.5">{trickDisplay}{label}</div>;
  if (tp === 'below') return <div className="flex flex-col items-center gap-0.5">{label}{trickDisplay}</div>;
  if (tp === 'left') return <div className="flex items-center gap-1">{trickDisplay}{label}</div>;
  return <div className="flex items-center gap-1">{label}{trickDisplay}</div>;
});

// ========== 大厅组件 ==========

function LobbyView({
  nickname, setNickname, onCreateRoom, onJoinRoom, onRejoinRoom, lastRoomCode,
  isScanning, scannedHosts, joinError,
  onStartDiscovery, onStopDiscovery,
  uiMode, onUiModeChange,
}: {
  nickname: string;
  setNickname: (n: string) => void;
  onCreateRoom: () => void;
  onJoinRoom: (roomCode: string) => void;
  onRejoinRoom: ((roomCode: string) => void) | null;
  lastRoomCode: string;
  isScanning: boolean;
  scannedHosts: DiscoveredHost[];
  joinError: string;
  onStartDiscovery: () => void;
  onStopDiscovery: () => void;
  uiMode: UIMode;
  onUiModeChange: (mode: UIMode) => void;
}) {
  const [nickInput, setNickInput] = useState(nickname);
  const [roomInput, setRoomInput] = useState('');
  const nicknameSaved = !!nickname;
  const web = typeof window !== 'undefined' && !isNative();

  const confirmNickname = () => {
    const trimmed = nickInput.trim();
    if (trimmed) {
      setNickname(trimmed);
      localStorage.setItem('tianjiu-nickname', trimmed);
    }
  };

  const handleRescan = () => {
    onStopDiscovery();
    onStartDiscovery();
  };

  const roomCodeValid = /^\d{4}$/.test(roomInput.trim());

  const handleJoinByCode = () => {
    if (roomCodeValid) onJoinRoom(roomInput.trim());
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-green-900 via-green-800 to-green-900 flex flex-col items-center justify-center p-4 select-none relative">
      <div className="absolute top-3 right-3 z-20">
        <UiModeSwitcher uiMode={uiMode} onUiModeChange={onUiModeChange} />
      </div>
      <div className="w-full max-w-sm">
        {/* 昵称输入 */}
        {!nicknameSaved && (
          <div className="bg-black/30 backdrop-blur-sm rounded-xl p-4 mb-4">
            <div className="flex gap-2">
              <input
                type="text"
                value={nickInput}
                onChange={e => setNickInput(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && confirmNickname()}
                placeholder="你的名字"
                maxLength={8}
                className="flex-1 px-3 py-2 rounded-lg bg-white/90 text-gray-800 text-sm font-bold placeholder:text-gray-400 outline-none focus:ring-2 focus:ring-amber-400"
              />
              <button
                onClick={confirmNickname}
                disabled={!nickInput.trim()}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-600 disabled:bg-gray-500 disabled:opacity-50 text-white font-bold rounded-lg text-sm transition-all"
              >
                确认
              </button>
            </div>
          </div>
        )}

        {nicknameSaved && web && (
          <>
            {joinError && <p className="text-red-400 text-xs mb-3 text-center">{joinError}</p>}

            {/* 创建房间 */}
            <button
              onClick={onCreateRoom}
              className="w-full px-4 py-4 bg-amber-500 hover:bg-amber-600 text-white font-black rounded-xl text-lg transition-all hover:scale-[1.02] active:scale-95 shadow-lg mb-5"
            >
              创建房间
            </button>

            {/* 加入房间 */}
            <div className="bg-black/30 backdrop-blur-sm rounded-xl p-4">
              <p className="text-green-200 text-xs font-semibold mb-2">输入朋友发来的 4 位房间码</p>
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  value={roomInput}
                  onChange={e => setRoomInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  onKeyDown={e => e.key === 'Enter' && handleJoinByCode()}
                  placeholder="0000"
                  maxLength={4}
                  className="flex-1 min-w-0 px-3 py-3 rounded-lg bg-white/90 text-gray-800 text-xl font-black tracking-[0.4em] text-center placeholder:text-gray-300 placeholder:tracking-[0.4em] outline-none focus:ring-2 focus:ring-amber-400"
                />
                <button
                  onClick={handleJoinByCode}
                  disabled={!roomCodeValid}
                  className="px-5 py-3 bg-green-600 hover:bg-green-500 disabled:bg-gray-600 disabled:opacity-50 text-white font-bold rounded-lg transition-all whitespace-nowrap"
                >
                  加入
                </button>
              </div>
            </div>

            {/* 上次的房间 */}
            {lastRoomCode && onRejoinRoom && (
              <button
                onClick={() => onRejoinRoom(lastRoomCode)}
                className="w-full mt-3 px-3 py-2 bg-white/10 hover:bg-white/20 text-green-100 text-xs rounded-lg border border-white/10 transition-all"
              >
                回到刚才的房间 <span className="font-black text-amber-300 tracking-wider">{lastRoomCode}</span>
              </button>
            )}
          </>
        )}

        {nicknameSaved && !web && (
          <>
            {joinError && <p className="text-red-400 text-xs mb-2 text-center">{joinError}</p>}

            {/* 局域网扫描（仅安卓原生版） */}
            <div className="bg-black/30 backdrop-blur-sm rounded-xl p-4 mb-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-green-200 text-xs font-semibold">
                  {isScanning ? '自动扫描中...' : `自动扫描: 发现 ${scannedHosts.length} 台主机`}
                </span>
                {!isScanning && (
                  <button
                    onClick={handleRescan}
                    className="text-green-300 text-[10px] hover:text-green-100 transition-colors"
                  >
                    重新扫描
                  </button>
                )}
              </div>

              {scannedHosts.length > 0 ? (
                <div className="space-y-2 max-h-36 overflow-y-auto">
                  {scannedHosts.map((host, i) => (
                    <button
                      key={i}
                      onClick={() => onJoinRoom(`LAN|${host.ip}|${host.port}|${host.wsUrl || ''}`)}
                      className="w-full text-left px-3 py-2 bg-white/10 hover:bg-white/20 rounded-lg transition-all border border-white/10 hover:border-amber-400/50"
                    >
                      <span className="text-white font-bold text-xs">🏠 {host.hostName}的房间</span>
                    </button>
                  ))}
                </div>
              ) : !isScanning ? (
                <p className="text-green-300/40 text-[10px] text-center py-1">未自动发现主机，请确认主机已开启</p>
              ) : null}
            </div>

            <button
              onClick={onCreateRoom}
              className="w-full px-4 py-3 bg-amber-500 hover:bg-amber-600 text-white font-bold rounded-xl text-base transition-all hover:scale-105 active:scale-95 shadow-lg"
            >
              成为主机
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ========== 主游戏组件 ==========

export default function GameApp() {
  const [state, setState] = useState<GameState>(createInitialState);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set);

  const [showLipaiAnim, setShowLipaiAnim] = useState(false);
  const [cumScores, setCumScores] = useState<number[]>([0, 0, 0, 0]);

  // ---- 多人游戏状态 ----
  const [view, setView] = useState<'lobby' | 'game'>('lobby');
  const [networkMode, setNetworkMode] = useState<NetworkMode>('offline');
  const networkModeRef = useRef<NetworkMode>('offline');
  const [nickname, setNickname] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('tianjiu-nickname') || '';
    }
    return '';
  });
  const [mySeatIndex, setMySeatIndex] = useState(0);
  const mySeatIndexRef = useRef(0);  // v27: ref同步，防止ws.onmessage闭包捕获过期state值
  const [spectatorMode, setSpectatorMode] = useState(false);
  const [queuePosition, setQueuePosition] = useState(0); // v2.16: 纯观战者排队顺位（0=无顺位/非纯观战）
  const spectatorModeRef = useRef(false);
  const [isConfirmed, setIsConfirmed] = useState(false);
  const [scannedHosts, setScannedHosts] = useState<DiscoveredHost[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const roomCodeRef = useRef('');
  const [lastRoomCode, setLastRoomCode] = useState(() => {
    if (typeof window !== 'undefined') return localStorage.getItem('tianjiu-room-code') || '';
    return '';
  });

  const [hostSeatIndex, setHostSeatIndex] = useState(0);
  const [replaceRequest, setReplaceRequest] = useState<{ seatIndex: number; connectionId: string } | null>(null);

  const [uiMode, setUiMode] = useState<UIMode>(() => {
    if (typeof window !== 'undefined') {
      return (localStorage.getItem('tianjiu-ui-mode') as UIMode) || 'traditional';
    }
    return 'traditional';
  });
  const handleUiModeChange = useCallback((mode: UIMode) => {
    setUiMode(mode);
    localStorage.setItem('tianjiu-ui-mode', mode);
  }, []);

  const uiModeRef = useRef(uiMode);
  uiModeRef.current = uiMode;

  // Refs for network state
  const hostConnections = useRef<Map<string, { name: string; seatIndex: number }>>(new Map());
  const clientWs = useRef<WebSocket | null>(null);

  // v29: 公网部署网络层 — 安卓走 LanGame 原生插件，浏览器走 WebSocket 中继服务器
  const network = useMemo(() => new GameNetwork(), []);

  /**
   * 统一发送接口。原生模式直接调用 LanGame；浏览器房主模式通过 GameNetwork
   * 把消息发给 Koyeb 中继服务器，由中继转发给目标客户端。
   */
  const sendToClient = useCallback((opts: { connectionId: string; message: string }) => {
    if (network.getHostSource() === 'browser') {
      try {
        network.sendToClient(opts.connectionId, JSON.parse(opts.message));
      } catch (e) {
        console.warn('[Host-Browser] sendToClient error:', e);
      }
      return;
    }
    try {
      LanGame.sendToClient(opts).catch?.((e: any) => console.warn('[Host] sendToClient error:', e));
    } catch (e) {
      console.warn('[Host] sendToClient error:', e);
    }
  }, [network]);

  /** 统一广播接口（房主 → 所有客户端） */
  const broadcastJson = useCallback((message: string) => {
    if (network.getHostSource() === 'browser') {
      try {
        network.broadcastToClients(JSON.parse(message));
      } catch (e) {
        console.warn('[Host-Browser] broadcast error:', e);
      }
      return;
    }
    try {
      LanGame.broadcastToClients({ message }).catch?.((e: any) => console.warn('[Host] broadcast error:', e));
    } catch (e) {
      console.warn('[Host] broadcast error:', e);
    }
  }, [network]);
  const confirmedSeats = useRef<Set<number>>(new Set());
  const hostListenerHandles = useRef<any[]>([]);
  const discoveryListenerHandle = useRef<any>(null);
  const clientSpectatorDeterminedRef = useRef(false);

  const trickEndTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aiTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // v2.12: 线下版，取消所有出牌超时计时器
  const clientHeartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null); // v2.12: 客户端应用层心跳
  const selectedRef = useRef<Set<string>>(new Set());
  const lipaiAnimPhaseRef = useRef<number>(-1);
  const stateRef = useRef(state);
  const cumScoresRef = useRef(cumScores);
  const spectatorClearedRef = useRef(false);
  const voluntaryExitRef = useRef(false); // v2.15: 区分主动退出与网络断开，主动退出不触发重连
  const newPlayerResetRef = useRef(false); // 新玩家加入时标记，下一局从第1局开始
  const migratedStateRef = useRef<{ state: GameState; cumScores: number[]; newHostOldSeat: number; oldHostSeat: number } | null>(null);
  const hostMigratingRef = useRef(false); // 主机转让中，防止onclose误报错误
  const hostSeatRef = useRef(0); // 当前主机的座位号，不一定是0（转让后可能变）
  const oldHostInfoRef = useRef<{ ip: string; port: number } | null>(null); // 旧主机信息，discovery时跳过避免连到正在关闭的旧服务器
  // v26: 非房主主机转让时保存的原始座位号，重连时用reconnect而非join
  const migratingOriginalSeatRef = useRef<number>(-1);
  const migratingSpectatorRef = useRef(false); // v2.15: 房主转让时保存观战者状态，重连时恢复

  // ---- 应用来自客户端的动作（主机模式） ----
  const applyNetworkAction = useCallback((action: { seatIndex: number; type: string; cards?: string[] }) => {
    setState(s => {
      const seatIndex = action.seatIndex;
      if (seatIndex === undefined || seatIndex === null) return s;
      const player = s.players[seatIndex];
      if (!player || !player.isHuman) return s;

      if (action.type === 'lead' && s.phase === 'leading' && s.currentPlayerIndex === seatIndex) {
        const cards = action.cards
          ? action.cards.map((id: string) => player.hand.find(c => c.id === id)).filter((c): c is Card => c !== undefined)
          : [];
        if (cards.length > 0) return handleLeadPlay(s, cards, uiModeRef.current);
      }
      if (action.type === 'follow' && s.phase === 'following' && s.currentPlayerIndex === seatIndex) {
        const cards = action.cards
          ? action.cards.map((id: string) => player.hand.find(c => c.id === id)).filter((c): c is Card => c !== undefined)
          : [];
        if (cards.length > 0) return handleFollowPlay(s, cards, uiModeRef.current);
      }
      if (action.type === 'fold' && s.phase === 'following' && s.currentPlayerIndex === seatIndex) {
        const cards = action.cards
          ? action.cards.map((id: string) => player.hand.find(c => c.id === id)).filter((c): c is Card => c !== undefined)
          : undefined;
        return handleFold(s, cards);
      }
      if (action.type === 'start' && s.phase === 'idle') {
        return startRound(s);
      }
      return s;
    });
    setSelectedIds(new Set());
    selectedRef.current = new Set();
  }, []);

  // ---- 主机：广播大厅更新 ----
  const broadcastLobbyUpdate = useCallback(() => {
    if (networkModeRef.current !== 'host') return;
    const s = stateRef.current;
    const players = s.players.map((p, i) => ({
      name: p.name,
      seatIndex: i,
      isHuman: p.isHuman,
    }));
    broadcastJson(JSON.stringify({
      type: 'lobby-update',
      data: { players, gamePhase: s.phase }
    }));
  }, [broadcastJson]);

  // ---- 主机：处理客户端消息 ----
  // v2.18: 统一的座位空缺处理函数——消除三处重复代码
  const handleSeatVacancy = useCallback((vacatedSeat: number) => {
    const s = stateRef.current;
    const isBetweenRounds = s.phase === 'idle' || s.phase === 'game_over';

    // 查找第一个纯观战者(seatIndex=-1)
    let firstPureSpectatorConnId: string | null = null;
    let firstPureSpectatorInfo: { name: string; seatIndex: number } | null = null;
    hostConnections.current.forEach((sInfo, sConnId) => {
      if (sInfo.seatIndex === -1 && !firstPureSpectatorConnId) {
        firstPureSpectatorConnId = sConnId;
        firstPureSpectatorInfo = sInfo;
      }
    });
    const spConnId = firstPureSpectatorConnId;
    const spInfo = firstPureSpectatorInfo;

    if (isBetweenRounds && spConnId && spInfo) {
      // 局间 → 纯观战第一位直接上位当真人玩家
      const spectatorInfo: { name: string; seatIndex: number } = spInfo;
      hostConnections.current.set(spConnId, { ...spectatorInfo, seatIndex: vacatedSeat });
      setState(prev => ({
        ...prev,
        players: prev.players.map((p, i) =>
          i === vacatedSeat ? { ...p, isHuman: true, name: spectatorInfo.name } : p
        ),
      }));
      {
        sendToClient({ connectionId: spConnId, message: JSON.stringify({ type: 'join-accepted', data: { seatIndex: vacatedSeat, hostSeatIndex: hostSeatRef.current, spectator: false } }) });
        const maskedState = maskStateForClient(stateRef.current, vacatedSeat);
        sendToClient({ connectionId: spConnId, message: JSON.stringify({ type: 'game-state', data: { state: maskedState, yourSeatIndex: vacatedSeat, cumScores: cumScoresRef.current, hostSeatIndex: hostSeatRef.current } }) });
      }
    } else if (!isBetweenRounds && spConnId && spInfo) {
      // 局中 → AI接替，纯观战第一位补入替补观战位
      const spectatorInfo: { name: string; seatIndex: number } = spInfo;
      setState(prev => ({
        ...prev,
        players: prev.players.map((p, i) =>
          i === vacatedSeat ? { ...p, isHuman: false, name: AI_NAMES[vacatedSeat] } : p
        ),
      }));
      hostConnections.current.set(spConnId, { ...spectatorInfo, seatIndex: vacatedSeat });
      {
        sendToClient({ connectionId: spConnId, message: JSON.stringify({ type: 'join-accepted', data: { seatIndex: vacatedSeat, hostSeatIndex: hostSeatRef.current, spectator: true } }) });
        const maskedState = maskStateForSpectator(stateRef.current);
        sendToClient({ connectionId: spConnId, message: JSON.stringify({ type: 'game-state', data: { state: maskedState, yourSeatIndex: vacatedSeat, cumScores: cumScoresRef.current, hostSeatIndex: hostSeatRef.current } }) });
      }
    } else {
      // 没有纯观战者递补 → 直接设AI
      setState(prev => ({
        ...prev,
        players: prev.players.map((p, i) =>
          i === vacatedSeat ? { ...p, isHuman: false, name: AI_NAMES[vacatedSeat] } : p
        ),
      }));
    }
  }, []);

  const handleHostMessage = useCallback((connectionId: string, msg: any) => {
    const info = hostConnections.current.get(connectionId);
    

    switch (msg.type) {
      // v26: reconnect - 主机转让时老玩家重连，直接恢复原座位，不走观战逻辑
      case 'reconnect': {
        const s = stateRef.current;
        const name = msg.name || 'Player';
        const originalSeat = msg.originalSeat ?? -1;

        // 检查是否有同名的旧连接（断线重连场景）
        let existingConnId: string | null = null;
        hostConnections.current.forEach((cInfo, cId) => {
          if (cInfo.name === name && cId !== connectionId) {
            existingConnId = cId;
          }
        });

        // 清理旧连接
        if (existingConnId) {
          hostConnections.current.delete(existingConnId);
        }

        // 尝试恢复原座位
        const usedSeats = new Set<number>([hostSeatRef.current]);
        hostConnections.current.forEach((cInfo, cId) => {
          if (cId !== connectionId) usedSeats.add(cInfo.seatIndex);
        });

        let seatIndex: number;
        // 优先恢复originalSeat
        if (originalSeat >= 0 && originalSeat < s.players.length && !usedSeats.has(originalSeat)) {
          seatIndex = originalSeat;
        } else {
          // v2.18: 不再用名字匹配抢占座位——会导致同座号双连接（观战者出现两个）
          // 原座位被占时，找任意可用座位，或变纯观战
          // v2.13: 扫描全部4座位(含seat 0)，跳过hostSeat，按序分配防做局
          const availableSeats: number[] = [];
          for (let i = 0; i <= 3; i++) {
            if (i === hostSeatRef.current) continue;
            if (!usedSeats.has(i)) availableSeats.push(i);
          }
          if (availableSeats.length > 0) {
            seatIndex = availableSeats[0];
          } else {
            seatIndex = -1; // 纯观战（无座位）
          }
        }

        hostConnections.current.set(connectionId, { name, seatIndex });

        // v2.15: 恢复原座位时检查是否为替补观战者（局中AI在出牌，观战者不该上桌）
        const isSpectatorSeat = seatIndex >= 0 && seatIndex < s.players.length && !s.players[seatIndex]?.isHuman;
        const isBetweenRounds = s.phase === 'idle' || s.phase === 'game_over';
        // 局间恢复真人状态，局中保持AI出牌（观战者只是观战）
        if (seatIndex >= 0 && seatIndex < s.players.length) {
          if (isBetweenRounds || !isSpectatorSeat) {
            // 局间 或 原座位本来就是真人 → 恢复真人状态
            setState(prev => {
              const newPlayers = prev.players.map((p, i) =>
                i === seatIndex ? { ...p, isHuman: true, name } : p
              );
              return { ...prev, players: newPlayers };
            });
          }
          // 局中 + AI在出牌 → 不恢复真人，保持AI继续出牌（观战者只能观战）
        }

        // v2.15: 发送join-accepted，局中观战者带spectator标记
        const shouldSpectate = isSpectatorSeat && !isBetweenRounds;
        {
          sendToClient({
            connectionId,
            message: JSON.stringify({
              type: 'join-accepted',
              data: { seatIndex, hostSeatIndex: hostSeatRef.current, spectator: shouldSpectate }
            })
          });

          // v2.15: 观战者用maskStateForSpectator隐藏所有手牌
          const maskedState = shouldSpectate ? maskStateForSpectator(stateRef.current) : maskStateForClient(stateRef.current, seatIndex);
          sendToClient({
            connectionId,
            message: JSON.stringify({
              type: 'game-state',
              data: {
                state: maskedState,
                yourSeatIndex: seatIndex,
                cumScores: cumScoresRef.current,
                hostSeatIndex: hostSeatRef.current,
              }
            })
          });
        }

        console.log('[Host] Reconnect accepted:', name, 'seat:', seatIndex);
        break;
      }
      case 'join': {
        const s = stateRef.current;
        const name = msg.name || 'Player';

        // 检查是否有同名的旧连接（断线重连场景）
        let existingConnId: string | null = null;
        let existingSeatIndex: number = -2;
        hostConnections.current.forEach((cInfo, cId) => {
          if (cInfo.name === name && cId !== connectionId) {
            existingConnId = cId;
            existingSeatIndex = cInfo.seatIndex;
          }
        });

        // 清理旧连接
        if (existingConnId) {
          hostConnections.current.delete(existingConnId);
        }

        // 计算可用座位
        // v2.13: 扫描全部4座位(含seat 0)，跳过hostSeat，按序分配防做局
        const usedSeats = new Set<number>([hostSeatRef.current]);
        hostConnections.current.forEach((cInfo, cId) => {
          if (cId !== connectionId) usedSeats.add(cInfo.seatIndex);
        });
        const availableSeats: number[] = [];
        for (let i = 0; i <= 3; i++) {
          if (i === hostSeatRef.current) continue;
          if (!usedSeats.has(i)) availableSeats.push(i);
        }

        // 判断游戏是否在进行中
        const canJoinActive = s.phase === 'idle' || s.phase === 'game_over';

        // 检查是否是重连（名字已在游戏中存在的非主机玩家）
        const existingPlayerIndex = s.players.findIndex((p, i) => i !== hostSeatRef.current && p.name === name);

        if (canJoinActive) {
          // 游戏未进行中：直接入座
          let seatIndex: number;
          let isReconnection = false;

          if (existingPlayerIndex >= 0 && availableSeats.includes(existingPlayerIndex)) {
            // 重连：名字匹配，给回原座位
            seatIndex = existingPlayerIndex;
            isReconnection = true;
          } else if (existingSeatIndex >= 0 && availableSeats.includes(existingSeatIndex)) {
            // 断线重连：旧连接同名，优先给回原座位
            seatIndex = existingSeatIndex;
            isReconnection = true;
          } else if (availableSeats.length > 0) {
            // v2.13: 按序分配第一个空位，不随机（防做局）
            seatIndex = availableSeats[0];
          } else {
            // v2.13: 局间满4真人不再"房间已满"，允许纯观战加入排队
            seatIndex = -1; // 纯观战位
          }

          hostConnections.current.set(connectionId, { name, seatIndex });

          if (seatIndex === -1) {
            // v2.13: 纯观战位 — 局间满桌时的纯观战者
            // 不修改gameState（4真人座位不变），纯观战无座位
            {
              sendToClient({
                connectionId,
                message: JSON.stringify({
                  type: 'join-accepted',
                  data: { seatIndex: -1, hostSeatIndex: hostSeatRef.current, spectator: true }
                })
              });

              // 纯观战者看全部状态（不遮掩手牌，因为没座位无所谓）
              sendToClient({
                connectionId,
                message: JSON.stringify({
                  type: 'game-state',
                  data: {
                    state: stateRef.current,
                    yourSeatIndex: -1,
                    cumScores: cumScoresRef.current,
                    hostSeatIndex: hostSeatRef.current,
                  }
                })
              });
            }
          } else if (isReconnection) {
            // 重连：不重置游戏状态，只恢复座位
            setState(prev => {
              const newPlayers = prev.players.map((p, i) =>
                i === seatIndex ? { ...p, isHuman: true, name } : p
              );
              return { ...prev, players: newPlayers };
            });

            // 发送当前游戏状态（不重置）
            {
              sendToClient({
                connectionId,
                message: JSON.stringify({
                  type: 'join-accepted',
                  data: { seatIndex, hostSeatIndex: hostSeatRef.current, spectator: false }
                })
              });

              const maskedState = maskStateForClient(stateRef.current, seatIndex);
              sendToClient({
                connectionId,
                message: JSON.stringify({
                  type: 'game-state',
                  data: {
                    state: maskedState,
                    yourSeatIndex: seatIndex,
                    cumScores: cumScoresRef.current,
                    hostSeatIndex: hostSeatRef.current,
                  }
                })
              });
            }
          } else {
            // 新玩家：重置累计分数
            setState(prev => {
              const newPlayers = prev.players.map((p, i) =>
                i === seatIndex ? { ...p, isHuman: true, name } : p
              );
              return {
                ...prev,
                players: newPlayers,
                cumulativeScores: cumScoresRef.current,
                // v2.06: 不重置
                // v2.06: 不重置
                // v2.06: 不重置
                // v2.06: 不重置
                // v2.06: 不重置
              };
            });

            newPlayerResetRef.current = true;

            {
              sendToClient({
                connectionId,
                message: JSON.stringify({
                  type: 'join-accepted',
                  data: { seatIndex, hostSeatIndex: hostSeatRef.current, spectator: false }
                })
              });

              const resetState = {
                ...stateRef.current,
                players: stateRef.current.players.map((p, i) =>
                  i === seatIndex ? { ...p, isHuman: true, name } : p
                ),
                cumulativeScores: cumScoresRef.current,
                // v2.06: 不重置
                // v2.06: 不重置
                // v2.06: 不重置
                // v2.06: 不重置
                // v2.06: 不重置
              };
              const maskedState = maskStateForClient(resetState, seatIndex);
              sendToClient({
                connectionId,
                message: JSON.stringify({
                  type: 'game-state',
                  data: {
                    state: maskedState,
                    yourSeatIndex: seatIndex,
                    cumScores: [0, 0, 0, 0],
                    hostSeatIndex: hostSeatRef.current,
                  }
                })
              });
            }
          }
        } else {
          // 游戏进行中
          // 先检查同名旧连接（断线重连）
          if (existingSeatIndex >= 0 && availableSeats.includes(existingSeatIndex)) {
            // 断线重连且原座位可用
            const seatIndex = existingSeatIndex;
            // v2.18: 局中替补观战位(isHuman=false)不能设isHuman=true
            const isSpectatorSeat = seatIndex >= 0 && seatIndex < s.players.length && !s.players[seatIndex]?.isHuman;
            const isBetweenRounds = s.phase === 'idle' || s.phase === 'game_over';
            hostConnections.current.set(connectionId, { name, seatIndex });

            if (isBetweenRounds || !isSpectatorSeat) {
              setState(prev => {
                const newPlayers = prev.players.map((p, i) =>
                  i === seatIndex ? { ...p, isHuman: true, name } : p
                );
                return { ...prev, players: newPlayers };
              });
            }

            {
              const shouldSpectate = isSpectatorSeat && !isBetweenRounds;
              sendToClient({
                connectionId,
                message: JSON.stringify({
                  type: 'join-accepted',
                  data: { seatIndex, hostSeatIndex: hostSeatRef.current, spectator: shouldSpectate }
                })
              });
              const maskedState = shouldSpectate ? maskStateForSpectator(stateRef.current) : maskStateForClient(stateRef.current, seatIndex);
              sendToClient({
                connectionId,
                message: JSON.stringify({
                  type: 'game-state',
                  data: {
                    state: maskedState,
                    yourSeatIndex: seatIndex,
                    cumScores: cumScoresRef.current,
                    hostSeatIndex: hostSeatRef.current,
                  }
                })
              });
            }
          } else if (availableSeats.length > 0) {
            // 有空闲AI座位：玩家以观战身份等待，游戏结束后的晋升逻辑会自动处理
            // 关键：不能提前替换AI的名字和isHuman，否则AI不会自动出牌，游戏卡死
            // v2.13: 按序分配第一个空位，不随机（防做局）
            const seatIndex = availableSeats[0];
            hostConnections.current.set(connectionId, { name, seatIndex });

            // 不修改游戏状态！AI继续自动出牌，等game_over时观战者晋升逻辑才替换
            // setState不调用，保持AI的isHuman=false和AI名字不变

            {
              // 告诉客户端当前是观战，下一局开始后就能出牌
              sendToClient({
                connectionId,
                message: JSON.stringify({
                  type: 'join-accepted',
                  data: { seatIndex, hostSeatIndex: hostSeatRef.current, spectator: true }
                })
              });

              const maskedState = maskStateForClient(stateRef.current, seatIndex);
              sendToClient({
                connectionId,
                message: JSON.stringify({
                  type: 'game-state',
                  data: {
                    state: maskedState,
                    yourSeatIndex: seatIndex,
                    cumScores: cumScoresRef.current,
                    hostSeatIndex: hostSeatRef.current,
                  }
                })
              });
            }
          } else {
            // 没有空座位：纯观战
            hostConnections.current.set(connectionId, { name, seatIndex: -1 });

            {
              sendToClient({
                connectionId,
                message: JSON.stringify({
                  type: 'join-accepted',
                  data: { seatIndex: -1, hostSeatIndex: hostSeatRef.current, spectator: true }
                })
              });

              sendToClient({
                connectionId,
                message: JSON.stringify({
                  type: 'game-state',
                  data: {
                    state: stateRef.current,
                    yourSeatIndex: -1,
                    cumScores: cumScoresRef.current,
                    hostSeatIndex: hostSeatRef.current,
                  }
                })
              });
            }
          }
        }

        broadcastLobbyUpdate();
        break;
      }

      case 'select-seat': {
        // Client wants to change to a specific seat
        if (!info) return;
        const requestedSeat = msg.seatIndex;
        if (typeof requestedSeat !== 'number' || requestedSeat < 1 || requestedSeat > 3) return;
        // Check if seat is available
        const seatTaken = Array.from(hostConnections.current.values()).some(
          cInfo => cInfo.seatIndex === requestedSeat && hostConnections.current.get(connectionId) !== cInfo
        );
        if (seatTaken) return;
        const oldSeat = info.seatIndex;
        hostConnections.current.set(connectionId, { ...info, seatIndex: requestedSeat });

        const s = stateRef.current;
        const canChange = s.phase === 'idle' || s.phase === 'game_over';
        if (canChange) {
          setState(prev => {
            const newPlayers = prev.players.map((p, i) => {
              if (i === requestedSeat) return { ...p, isHuman: true, name: info.name };
              if (i === oldSeat) return { ...p, isHuman: false, name: AI_NAMES[oldSeat] };
              return p;
            });
            return { ...prev, players: newPlayers };
          });
          // v2.21: 换座时确认跟着人走——旧座移除确认，新座需要重新确认
          confirmedSeats.current.delete(oldSeat);
          confirmedSeats.current.delete(requestedSeat);
        }

        {
          sendToClient({
            connectionId,
            message: JSON.stringify({
              type: 'join-accepted',
              data: { seatIndex: requestedSeat, hostSeatIndex: hostSeatRef.current, spectator: !canChange }
            })
          });
        }
        broadcastLobbyUpdate();
        break;
      }

      case 'lead-play': {
        if (info) {
          applyNetworkAction({ seatIndex: info.seatIndex, type: 'lead', cards: msg.cardIds });
        }
        break;
      }

      case 'follow-play': {
        if (info) {
          applyNetworkAction({ seatIndex: info.seatIndex, type: 'follow', cards: msg.cardIds });
        }
        break;
      }

      case 'fold-play': {
        if (info) {
          applyNetworkAction({ seatIndex: info.seatIndex, type: 'fold', cards: msg.cardIds });
        }
        break;
      }

      case 'next-round': {
        if (info) {
          // 观战者座位为-1，也需要记录确认（但不在connectedSeats中检查）
          confirmedSeats.current.add(info.seatIndex);
          // Check if all connected players are confirmed
          // Only connected players (in hostConnections with seatIndex >= 0) need to confirm;
          // AI players or disconnected human players are auto-confirmed.
          const s = stateRef.current;
          const connectedSeats = new Set<number>();
          hostConnections.current.forEach((cInfo) => {
            if (cInfo.seatIndex >= 0) connectedSeats.add(cInfo.seatIndex);
          });
          // Host seat (0) also needs to confirm
          connectedSeats.add(hostSeatRef.current);
          const allConfirmed = Array.from(connectedSeats).every(seat => confirmedSeats.current.has(seat));
          if (allConfirmed) {
            // Will be handled in the next tick to avoid nested setState
            queueMicrotask(() => {
              const sr = stateRef.current;
              if (sr.phase !== 'game_over') return;
              const { dealerIndex: nextDealerIndex, dealerStreak: nextDealerStreak, chiQianMultiplier: nextChiQianMultiplier, liPaiMultiplier: nextLiPaiMultiplier } = calculateNextDealer(sr);
              const fresh = createInitialState();
              const updatedPlayers = sr.players.map((p, i) => {
                if (i === hostSeatRef.current) return p;
                const conn = Array.from(hostConnections.current.values()).find(c => c.seatIndex === i);
                if (conn) return { ...p, isHuman: true, name: conn.name };
                if (p.isHuman) return { ...p, isHuman: false, name: AI_NAMES[i] };
                return p;
              });
              // 使用cumScoresRef确保获取最新的累计分数
              const cs = cumScoresRef.current;
              // v2.07: 不再重置局数/倍率，正常递增
              const nextRoundNum = sr.roundNumber + 1;
              const newState = startRound({
                ...fresh,
                dealerIndex: nextDealerIndex,
                dealerStreak: nextDealerStreak,
                roundNumber: nextRoundNum,
                players: fresh.players.map((p, i) => ({
                  ...p,
                  name: updatedPlayers[i].name,
                  isHuman: updatedPlayers[i].isHuman,
                })),
                cumulativeScores: cs,
                chainOpenCount: sr.chainOpenCount,
                totalDecisiveRounds: sr.totalDecisiveRounds,
                decisiveParticipation: sr.decisiveParticipation,
                chiQianMultiplier: nextChiQianMultiplier,
                liPaiMultiplier: nextLiPaiMultiplier,
              });
              setState(newState);
              setCumScores(cs);
              setSelectedIds(new Set());
              selectedRef.current = new Set();
              setShowLipaiAnim(false);
              setIsConfirmed(false);
              setSpectatorMode(false);
              spectatorClearedRef.current = true;
              confirmedSeats.current.clear();
              // v2.07: 新一局清零出牌计时
            });
          }
        }
        break;
      }

      case 'start': {
        // Client requests start game (但客户端UI已隐藏此按钮，这只是安全措施)
        const s = stateRef.current;
        if (s.phase === 'idle') {
          // Update players from connections before starting
          const updatedPlayers = s.players.map((p, i) => {
            if (i === hostSeatRef.current) return p;
            const conn = Array.from(hostConnections.current.values()).find(c => c.seatIndex === i);
            if (conn) return { ...p, isHuman: true, name: conn.name };
            return p;
          });
          setState(prev => startRound({ ...prev, players: updatedPlayers }));
          setSelectedIds(new Set());
          selectedRef.current = new Set();
          newPlayerResetRef.current = false;
          if (spectatorModeRef.current) {
            setSpectatorMode(false);
            spectatorClearedRef.current = true;
          }
        }
        break;
      }

      case 'request-replace-seat': {
        // Client wants to take over an AI seat
        const requestedSeat = msg.seatIndex;
        if (typeof requestedSeat !== 'number' || requestedSeat < 1 || requestedSeat > 3) return;
        const s = stateRef.current;
        if (s.players[requestedSeat].isHuman) return; // Already human

        // Assign this client to the requested seat
        if (info) {
          const oldSeat = info.seatIndex;
          hostConnections.current.set(connectionId, { ...info, seatIndex: requestedSeat });

          const canChange = s.phase === 'idle' || s.phase === 'game_over';
          if (canChange) {
            setState(prev => {
              const newPlayers = prev.players.map((p, i) => {
                if (i === requestedSeat) return { ...p, isHuman: true, name: info.name };
                if (i === oldSeat) return { ...p, isHuman: false, name: AI_NAMES[oldSeat] };
                return p;
              });
              return { ...prev, players: newPlayers };
            });
          }

          {
            const maskedState = maskStateForClient(stateRef.current, requestedSeat);
            sendToClient({
              connectionId,
              message: JSON.stringify({
                type: 'replace-approved',
                data: {
                  seatIndex: requestedSeat,
                  state: maskedState,
                  yourSeatIndex: requestedSeat,
                  cumScores: cumScoresRef.current,
                  hostSeatIndex: hostSeatRef.current,
                }
              })
            });
          }
          broadcastLobbyUpdate();
        }
        break;
      }

      case 'leave': {
        // Client explicitly leaves the room
        if (info) {
          const vacatedSeat = info.seatIndex;
          hostConnections.current.delete(connectionId);

          if (vacatedSeat >= 0) {
            const seatTakenByOther = Array.from(hostConnections.current.values()).some(
              cInfo => cInfo.seatIndex === vacatedSeat
            );
            if (!seatTakenByOther) {
              handleSeatVacancy(vacatedSeat);
            }
          }
          // v2.21: 离开者不再需要确认，从confirmedSeats移除其座位
          confirmedSeats.current.delete(vacatedSeat);
          // v2.21: 重检查allConfirmed — 退出者离开后若剩余人全部已确认，直接开局（否则卡死）
          if (stateRef.current.phase === 'game_over') {
            const connectedSeatsNow = new Set<number>([hostSeatRef.current]);
            hostConnections.current.forEach((cInfo) => {
              if (cInfo.seatIndex >= 0) connectedSeatsNow.add(cInfo.seatIndex);
            });
            const allConfirmedNow = Array.from(connectedSeatsNow).every(seat => confirmedSeats.current.has(seat));
            if (allConfirmedNow) {
              handleAllConfirmed();
            }
          }
          setTimeout(() => broadcastLobbyUpdate(), 0);
        }
        break;
      }
      // v2.12: 客户端应用层心跳 — 收到app-ping回复app-pong，保持双向流量
      case 'app-ping': {
        if (info) {
          sendToClient({
            connectionId,
            message: JSON.stringify({ type: 'app-pong' })
          });
        }
        break;
      }
      // v2.12: 线下版取消超时踢出，'timeout'消息不再处理
    }
  }, [applyNetworkAction, broadcastLobbyUpdate]);

  // ---- 所有人类玩家确认后开始下一局 ----
  const handleAllConfirmed = useCallback(() => {
    const s = stateRef.current;
    if (s.phase !== 'game_over') return;

    const { dealerIndex: nextDealerIndex, dealerStreak: nextDealerStreak, chiQianMultiplier: nextChiQianMultiplier, liPaiMultiplier: nextLiPaiMultiplier } = calculateNextDealer(s);
    const fresh = createInitialState();

    // Update players based on hostConnections
    
    const updatedPlayers = s.players.map((p, i) => {
      if (i === hostSeatRef.current) return p;
      const conn = Array.from(hostConnections.current.values()).find(c => c.seatIndex === i);
      if (conn) return { ...p, isHuman: true, name: conn.name };
      if (p.isHuman) return { ...p, isHuman: false, name: AI_NAMES[i] };
      return p;
    });

    // 使用cumScoresRef确保获取最新的累计分数
    const cs = cumScoresRef.current;
    // v2.07: 不再重置局数/倍率，正常递增
    const nextRoundNum = s.roundNumber + 1;
    const newState = startRound({
      ...fresh,
      dealerIndex: nextDealerIndex,
      dealerStreak: nextDealerStreak,
      roundNumber: nextRoundNum,
      players: fresh.players.map((p, i) => ({
        ...p,
        name: updatedPlayers[i].name,
        isHuman: updatedPlayers[i].isHuman,
      })),
      cumulativeScores: cs,
      chainOpenCount: s.chainOpenCount,
      totalDecisiveRounds: s.totalDecisiveRounds,
      decisiveParticipation: s.decisiveParticipation,
      chiQianMultiplier: nextChiQianMultiplier,
      liPaiMultiplier: nextLiPaiMultiplier,
    });

    setState(newState);
    // 同步cumScores到新的累计分数
    setCumScores(cs);
    setSelectedIds(new Set());
    selectedRef.current = new Set();
    setShowLipaiAnim(false);
    setIsConfirmed(false);
    setSpectatorMode(false);
    spectatorClearedRef.current = true;

    // Reset confirmations
    confirmedSeats.current.clear();

    // v2.01: 新一局开始时清零出牌累计时间
  }, []);

  // 保持ref同步
  useEffect(() => { selectedRef.current = selectedIds; }, [selectedIds]);
  useEffect(() => { stateRef.current = state; }, [state]);
  useEffect(() => { cumScoresRef.current = cumScores; }, [cumScores]);
  useEffect(() => { networkModeRef.current = networkMode; }, [networkMode]);
  useEffect(() => { spectatorModeRef.current = spectatorMode; }, [spectatorMode]);
  useEffect(() => { hostSeatRef.current = hostSeatIndex; }, [hostSeatIndex]);
  useEffect(() => { mySeatIndexRef.current = mySeatIndex; }, [mySeatIndex]);  // v27

  // 清理定时器
  useEffect(() => () => {
    if (trickEndTimer.current) clearTimeout(trickEndTimer.current);
    if (aiTimer.current) clearTimeout(aiTimer.current);
  }, []);

  // 阻止Android长按弹出上下文菜单（防止卡死）
  useEffect(() => {
    const handler = (e: Event) => e.preventDefault();
    document.addEventListener('contextmenu', handler);
    return () => document.removeEventListener('contextmenu', handler);
  }, []);

  // ---- 游戏结束时重置确认状态 ----
  useEffect(() => {
    if (state.phase === 'game_over') {
      confirmedSeats.current.clear();
      setIsConfirmed(false);
    }
  }, [state.phase]);

  // v2.17: 房主自己是替补观战者时，game_over自我晋升（AI打完局间触发上桌）
  // 场景：房主退出转让给替补观战者 → 4AI继续打 → game_over时替补观战者上桌 → 可以点下一局
  useEffect(() => {
    if (networkMode !== 'host') return;
    if (!spectatorMode) return;
    if (mySeatIndex < 0 || mySeatIndex >= state.players.length) return;
    if (state.phase !== 'game_over') return;
    if (state.players[mySeatIndex].isHuman) return; // 已经是真人，无需晋升
    // 房主的座位是AI → 晋升自己为真人玩家
    console.log('[HostSelfPromote] Host is substitute spectator, promoting at game_over');
    setState(prev => ({
      ...prev,
      players: prev.players.map((p, i) =>
        i === mySeatIndex ? { ...p, isHuman: true, name: nickname } : p
      ),
    }));
  }, [networkMode, spectatorMode, mySeatIndex, state.phase, state.players, nickname]);

  // ---- 观战模式清除：当观战者实际成为玩家时 ----
  // v2.15: 不再仅凭phase===idle就清除，而是检查该玩家是否真的在出牌（isHuman=true且自己座位有手牌）
  useEffect(() => {
    if (spectatorMode && mySeatIndex >= 0 && mySeatIndex < state.players.length) {
      const myPlayer = state.players[mySeatIndex];
      // 自己座位是真人 → 已经晋升为玩家，清除观战模式
      if (myPlayer.isHuman && (state.phase === 'idle' || state.phase === 'game_over')) {
        setSpectatorMode(false);
        spectatorClearedRef.current = true;
      }
    }
    // 纯观战位（seatIndex=-1）不应该在任何阶段被自动清除观战模式
  }, [spectatorMode, state.phase, mySeatIndex, state.players]);

  // ---- 主机模式：游戏结束时自动将观战者升级为玩家（FIFO顺序，随机分配座位） ----
  const spectatorPromotedRef = useRef(false);
  useEffect(() => {
    if (networkMode !== 'host' || state.phase !== 'game_over') return;
    // 防止重复执行：每个game_over阶段只执行一次晋升
    if (spectatorPromotedRef.current) return;

    try {
    const s = stateRef.current;
    

    // 两种需要晋升的观战者：
    // 1. 纯观战者（seatIndex === -1）：需要分配新座位
    // 2. 已占座但AI仍在出牌的观战者（seatIndex >= 0 且 state中该座位isHuman===false）：直接替换AI
    const pureSpectators: [string, { name: string; seatIndex: number }][] = [];
    const waitingSpectators: [string, { name: string; seatIndex: number }][] = [];
    hostConnections.current.forEach((info, connId) => {
      if (info.seatIndex === -1) {
        pureSpectators.push([connId, info]);
      } else if (info.seatIndex >= 0 && info.seatIndex < s.players.length && !s.players[info.seatIndex]?.isHuman) {
        // 观战者已分配座位，但AI仍在控制，需要晋升
        waitingSpectators.push([connId, info]);
      }
    });

    if (pureSpectators.length === 0 && waitingSpectators.length === 0) return;

    // promotedNames: 所有需要晋升的座位→名字
    const promotedNames = new Map<number, string>();
    let changed = false;

    // 先处理已占座观战者：直接替换AI
    waitingSpectators.forEach(([connId, info]) => {
      promotedNames.set(info.seatIndex, info.name);
      changed = true;
    });

    // 再处理纯观战者：需要分配空闲AI座位
    if (pureSpectators.length > 0) {
      const usedSeats = new Set<number>([hostSeatRef.current]);
      hostConnections.current.forEach((info) => {
        if (info.seatIndex >= 0) usedSeats.add(info.seatIndex);
      });

      // v2.13: 扫描全部4座位(含seat 0)，跳过hostSeat，按序分配防做局
      const availableSeats: number[] = [];
      for (let i = 0; i <= 3; i++) {
        if (i === hostSeatRef.current) continue;
        if (!usedSeats.has(i)) availableSeats.push(i);
      }
      // v2.13: 不再随机打乱，按序分配防做局

      pureSpectators.forEach(([connId, info], idx) => {
        if (idx >= availableSeats.length) return; // No seat available for this spectator
        const assignedSeat = availableSeats[idx];

        hostConnections.current.set(connId, { ...info, seatIndex: assignedSeat });
        promotedNames.set(assignedSeat, info.name);
        changed = true;
      });
    }

    if (!changed) return;
    spectatorPromotedRef.current = true;

    setState(prev => {
      const newPlayers = prev.players.map((p, i) => {
        if (promotedNames.has(i)) return { ...p, isHuman: true, name: promotedNames.get(i)! };
        return p;
      });
      return {
        ...prev,
        players: newPlayers,
        cumulativeScores: cumScoresRef.current,
        // v2.06: 人员变动不重置局数/倍率
      };
    });
    newPlayerResetRef.current = true;

    // 通知晋升的客户端 — 用当前状态（不重置）
    const resetState = {
      ...stateRef.current,
      players: stateRef.current.players.map((p, i) => {
        if (promotedNames.has(i)) return { ...p, isHuman: true, name: promotedNames.get(i)! };
        return p;
      }),
      cumulativeScores: cumScoresRef.current,
    };
    // 通知所有晋升的客户端
    hostConnections.current.forEach((info, connId) => {
      if (!promotedNames.has(info.seatIndex)) return;
      try {
        sendToClient({
          connectionId: connId,
          message: JSON.stringify({
            type: 'join-accepted',
            data: { seatIndex: info.seatIndex, hostSeatIndex: hostSeatRef.current, spectator: false }
          })
        });

        const maskedState = maskStateForClient(resetState, info.seatIndex);
        sendToClient({
          connectionId: connId,
          message: JSON.stringify({
            type: 'game-state',
            data: {
              state: maskedState,
              yourSeatIndex: info.seatIndex,
              cumScores: [0, 0, 0, 0],
              hostSeatIndex: hostSeatRef.current,
            }
          })
        });
      } catch (e) {
        console.warn('[Host] Spectator promotion send error:', e);
      }
    });

    if (changed) {
      broadcastLobbyUpdate();
    }
    } catch (e) {
      console.error('[Host] Spectator promotion error:', e);
    }
  }, [networkMode, state.phase]);

  // Reset spectatorPromotedRef when game_over ends
  useEffect(() => {
    if (state.phase !== 'game_over') {
      spectatorPromotedRef.current = false;
    }
  }, [state.phase]);

  // ---- 主机模式：推送状态到所有客户端（事件驱动，替代轮询） ----
  useEffect(() => {
    if (networkMode !== 'host' || view !== 'game') return;
    if (hostConnections.current.size === 0) return;

    // v2.16: 计算纯观战者排队顺位（按加入顺序排列，纯观战者seatIndex=-1）
    const pureSpectatorQueue: [string, { name: string; seatIndex: number }][] = [];
    hostConnections.current.forEach((info, connId) => {
      if (info.seatIndex === -1) {
        pureSpectatorQueue.push([connId, info]);
      }
    });
    const queuePositionMap = new Map<string, number>();
    pureSpectatorQueue.forEach(([connId], idx) => {
      queuePositionMap.set(connId, idx + 1); // 1-indexed顺位
    });

    hostConnections.current.forEach((info, connectionId) => {
      // v2.15: 观战者（纯观战seatIndex=-1 和替补观战seatIndex>=0但AI仍在出牌）一律用maskStateForSpectator隐藏所有手牌
      const isSpectating = info.seatIndex === -1 || (info.seatIndex >= 0 && !state.players[info.seatIndex]?.isHuman);
      const maskedState = isSpectating ? maskStateForSpectator(state) : maskStateForClient(state, info.seatIndex);
      try {
        sendToClient({
          connectionId,
          message: JSON.stringify({
            type: 'game-state',
            data: {
              state: maskedState,
              yourSeatIndex: info.seatIndex,
              cumScores,
              hostSeatIndex: hostSeatRef.current,
              // v2.16: 纯观战者排队顺位
              yourQueuePosition: info.seatIndex === -1 ? queuePositionMap.get(connectionId) ?? 1 : undefined,
            }
          })
        });
      } catch (e) {
        console.warn('[Host] sendToClient error:', e);
      }
    });
  }, [state, networkMode, view, cumScores]);

  // ---- 发现主机（持续扫描，替代一次性scanHosts） ----
  useEffect(() => {
    if (view !== 'lobby' || !nickname) return;

    if (!isNative()) {
      // v29: 浏览器/公网模式 — 定期查询中继服务器的 /api/host-info
      if (!GameNetwork.getRelayBaseUrl()) return;

      let cancelled = false;
      const poll = async () => {
        if (cancelled) return;
        const hostInfo = await GameNetwork.checkBrowserHost();
        if (hostInfo && !cancelled) {
          setScannedHosts([{ ...hostInfo, lastSeen: Date.now() }]);
          setIsScanning(true);
        } else if (!cancelled) {
          setScannedHosts([]);
          setIsScanning(false);
        }
      };
      poll();
      const timer = setInterval(poll, 3000);
      return () => {
        cancelled = true;
        clearInterval(timer);
      };
    }

    let handle: any = null;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let cleanupTimer: ReturnType<typeof setInterval> | null = null;

    const start = async (attempt: number = 0) => {
      try {
        // 刚从主机模式退出时需要等待端口释放（旧服务器在exitToLobby中200ms后停止）
        // 等待500ms确保端口完全释放 + 新主机已开始广播
        if (attempt === 0) {
          await new Promise(r => setTimeout(r, 500));
          if (cancelled) return;
        }
        handle = await LanGame.addListener('onHostDiscovered', (event: HostDiscoveredEvent) => {
          const now = Date.now();
          // 过滤掉旧主机信息（正在关闭的旧服务器可能还在广播）
          const oldInfo = oldHostInfoRef.current;
          if (oldInfo && event.hostIp === oldInfo.ip && event.hostPort === oldInfo.port) {
            console.log('[Discovery] Skipping old host (recently stopped):', event.hostIp, event.hostPort);
            return;
          }
          setScannedHosts(prev => {
            const exists = prev.some(h => h.ip === event.hostIp && h.port === event.hostPort);
            if (exists) {
              // 更新lastSeen时间
              return prev.map(h =>
                h.ip === event.hostIp && h.port === event.hostPort ? { ...h, lastSeen: now } : h
              );
            }
            return [...prev, { ip: event.hostIp, port: event.hostPort, hostName: event.hostName, lastSeen: now }];
          });
        });
        await LanGame.startDiscovery({ discoveryPort: 3004 });
        if (!cancelled) setIsScanning(true);
        // discovery成功启动后，清除旧主机信息（3秒后清除，新主机应已开始广播）
        setTimeout(() => { oldHostInfoRef.current = null; }, 3000);
      } catch (e) {
        console.warn('[Discovery] Start failed (attempt ' + attempt + '):', e);
        // 端口可能还没释放，延迟重试
        if (!cancelled && attempt < 5) {
          retryTimer = setTimeout(() => {
            if (!cancelled) start(attempt + 1);
          }, 1500);
        }
      }

    };

    start();

    // 定期清理过期主机（6秒没收到广播的自动移除，广播间隔2秒，容忍2-3次丢失）
    // 缩短过期时间以更快移除已下线的主机
    cleanupTimer = setInterval(() => {
      const now = Date.now();
      setScannedHosts(prev => prev.filter(h => now - h.lastSeen < 6000));
    }, 2000);

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (cleanupTimer) clearInterval(cleanupTimer);
      if (handle) {
        handle.remove?.();
      }
      LanGame.stopDiscovery().catch(() => {});
      setIsScanning(false);
      setScannedHosts([]);
    };
  }, [view, nickname]);

  // 例牌动画处理（用ref追踪当前动画阶段，避免重复触发）
  useEffect(() => {
    if (state.phase !== 'lipai' || !state.lipaiResult) {
      lipaiAnimPhaseRef.current = -1;
      return;
    }
    const roundNum = state.roundNumber;
    if (lipaiAnimPhaseRef.current === roundNum) return; // 已处理
    lipaiAnimPhaseRef.current = roundNum;

    const level = state.lipaiResult.lipai.animationLevel;
    const delay = level === 0 ? 500 : level === 1 ? 1500 : level === 2 ? 2500 : 3500;

    // 客户端模式：状态推进由服务器负责，本地只播动画，不重复加分/改状态
    if (networkModeRef.current === 'client') {
      queueMicrotask(() => setShowLipaiAnim(true));
      const t = setTimeout(() => setShowLipaiAnim(false), delay);
      return () => clearTimeout(t);
    }

    // 记录例牌分数到累计
    const lipaiScores = state.lipaiResult.scores;
    // 使用 queueMicrotask 避免在 effect 中同步调用 setState
    queueMicrotask(() => {
      setCumScores(prev => prev.map((v, i) => v + lipaiScores[i]));
      setShowLipaiAnim(true);
    });

    const timer = setTimeout(() => {
      setShowLipaiAnim(false);
      setState(s => ({
        ...s,
        phase: 'game_over',
        decisiveRoundWinner: s.lipaiResult!.playerIndex,
        message: `例牌天胡！${s.players[s.lipaiResult!.playerIndex].name}【${s.lipaiResult!.lipai.name}】${s.lipaiResult!.lipai.multiplier}分`,
      }));
    }, delay);
    return () => clearTimeout(timer);
  }, [state.phase, state.lipaiResult, state.roundNumber]);

  // AI 自动出牌
  useEffect(() => {
    // 客户端模式：AI 由服务器代打，本地绝不自行推进状态
    if (networkModeRef.current === 'client') return;
    if ((state.phase === 'leading' || state.phase === 'following') && !state.players[state.currentPlayerIndex].isHuman) {
      aiTimer.current = setTimeout(() => {
        setState(s => {
          const player = s.players[s.currentPlayerIndex];
          if (player.isHuman) return s;

          if (s.phase === 'leading') {
            const allScores = s.players.map(p => p.score);
            const ctx = buildGameContext(
              player.hand, s.playedCards, player.score,
              s.isDecisiveRound, s.wenZunAppeared,
              allScores, s.chainOpenCount, s.totalDecisiveRounds,
              s.decisiveParticipation, s.currentPlayerIndex,
            );
            const cards = aiSelectLeadCards(player.hand, s.isDecisiveRound, s.wenZunAppeared, ctx, s.trickNumber);
            return handleLeadPlay(s, cards, uiModeRef.current);
          }

          if (s.phase === 'following' && s.currentBestPlay?.play) {
            const allScores = s.players.map(p => p.score);
            const ctx = buildGameContext(
              player.hand, s.playedCards, player.score,
              s.isDecisiveRound, s.wenZunAppeared,
              allScores, s.chainOpenCount, s.totalDecisiveRounds,
              s.decisiveParticipation, s.currentPlayerIndex,
            );
            const result = aiSelectFollowCards(
              player.hand, s.currentBestPlay.play,
              s.chainType, s.chainState, s.chainRank,
              player.score, s.isDecisiveRound, s.wenZunAppeared, ctx,
            );
            return result.fold
              ? handleFold(s, result.cards.length > 0 ? result.cards : undefined)
              : handleFollowPlay(s, result.cards, uiModeRef.current);
          }

          return s;
        });
        setSelectedIds(new Set());
        selectedRef.current = new Set();
      }, 100); // v2.01: AI代出100ms
      return () => { if (aiTimer.current) clearTimeout(aiTimer.current); };
    }
  }, [state.phase, state.currentPlayerIndex, state.players[state.currentPlayerIndex]?.isHuman]);

  // v2.12: 线下版，取消所有出牌超时计时器（线下面对面玩，永不踢人）

  // 决胜轮自动垫牌：零分锁死或打不过时自动垫牌（仅决胜轮，平常轮次玩家手动垫）
  useEffect(() => {
    if (state.phase !== 'following') return;
    if (state.currentPlayerIndex !== mySeatIndex) return;
    if (!state.isDecisiveRound) return; // 只在决胜轮自动垫牌
    if (spectatorMode) return;
    const player = state.players[mySeatIndex];
    if (!player.isHuman) return;

    // 决胜轮零分锁死：自动垫牌
    const isZeroLocked = player.score === 0;
    // 决胜轮打不过：自动垫牌
    const cannotBeat = !!state.currentBestPlay?.play && !canPlayCards(player.hand, state.currentBestPlay.play, state.chainType, state.chainState, state.chainRank, player.score, state.isDecisiveRound);

    if (isZeroLocked || cannotBeat) {
      const timer = setTimeout(() => {
        // 客户端模式：发送fold到主机
        if (networkModeRef.current === 'client' && clientWs.current && clientWs.current.readyState === WebSocket.OPEN) {
          clientWs.current.send(JSON.stringify({ type: 'fold-play', cardIds: undefined }));
          return;
        }
        // 主机/离线模式：直接fold
        setState(s => {
          if (s.phase !== 'following' || s.currentPlayerIndex !== mySeatIndex) return s;
          return handleFold(s, undefined);
        });
        setSelectedIds(new Set());
        selectedRef.current = new Set();
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [state.phase, state.currentPlayerIndex, mySeatIndex, spectatorMode, state.isDecisiveRound, state.currentBestPlay, state.chainType, state.chainState, state.chainRank]);

  // 自动出牌1：只剩1张牌时自动领出（不管真人还是AI）
  useEffect(() => {
    if (state.phase !== 'leading') return;
    const player = state.players[state.currentPlayerIndex];
    if (player.hand.length !== 1) return; // 不止1张牌，不自动
    // AI玩家已有自己的自动出牌逻辑，这里主要处理真人玩家
    if (!player.isHuman) return;
    if (spectatorMode) return;

    const timer = setTimeout(() => {
      const card = player.hand[0];
      // 客户端模式：发送到主机
      if (networkModeRef.current === 'client' && clientWs.current && clientWs.current.readyState === WebSocket.OPEN) {
        clientWs.current.send(JSON.stringify({ type: 'lead-play', cardIds: [card.id] }));
        setSelectedIds(new Set());
        selectedRef.current = new Set();
        return;
      }
      // 主机/离线模式：直接出牌
      setState(s => {
        if (s.phase !== 'leading' || s.currentPlayerIndex !== state.currentPlayerIndex) return s;
        return handleLeadPlay(s, [card], uiModeRef.current);
      });
      setSelectedIds(new Set());
      selectedRef.current = new Set();
    }, 300);
    return () => clearTimeout(timer);
  }, [state.phase, state.currentPlayerIndex, spectatorMode]);

  // 自动出牌2：决胜轮能压自动压（防止串通故意垫牌）
  useEffect(() => {
    if (state.phase !== 'following') return;
    if (!state.isDecisiveRound) return; // 只在决胜轮
    if (!state.currentBestPlay?.play) return;
    const player = state.players[state.currentPlayerIndex];
    if (!player.isHuman) return; // AI已有自己的逻辑
    if (spectatorMode) return;
    if (player.score === 0) return; // 零分锁死由另一个effect处理

    // 决胜轮必须出完所有牌，检查手中所有牌能否压过
    const canBeat = canPlayCards(
      player.hand, state.currentBestPlay.play,
      state.chainType, state.chainState, state.chainRank,
      player.score, state.isDecisiveRound
    );

    if (canBeat) {
      // 能压过：自动出全部手牌
      const timer = setTimeout(() => {
        // 客户端模式
        if (networkModeRef.current === 'client' && clientWs.current && clientWs.current.readyState === WebSocket.OPEN) {
          const cardIds = player.hand.map(c => c.id);
          clientWs.current.send(JSON.stringify({ type: 'follow-play', cardIds }));
          setSelectedIds(new Set());
          selectedRef.current = new Set();
          return;
        }
        // 主机/离线模式：出全部手牌
        setState(s => {
          if (s.phase !== 'following' || s.currentPlayerIndex !== state.currentPlayerIndex) return s;
          return handleFollowPlay(s, s.players[state.currentPlayerIndex].hand, uiModeRef.current);
        });
        setSelectedIds(new Set());
        selectedRef.current = new Set();
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [state.phase, state.currentPlayerIndex, state.isDecisiveRound, state.currentBestPlay, state.chainType, state.chainState, state.chainRank, spectatorMode]);

  // 回合结束过渡
  useEffect(() => {
    // 客户端模式：800ms 过渡由服务器控制，本地不重复推进/加钱
    if (networkModeRef.current === 'client') return;
    if (state.phase === 'trick_end') {
      // 尊钱/贺钱累计
      if (state.lastTrickBonus.some(v => v !== 0)) {
        const bonus = state.lastTrickBonus;
        queueMicrotask(() => {
          setCumScores(prev => prev.map((v, i) => v + bonus[i]));
        });
      }

      trickEndTimer.current = setTimeout(() => {
        setState(s => {
          const winner = s.lastTrickWinnerIndex;
          return {
            ...s,
            phase: 'leading',
            currentPlayerIndex: winner,
            trickNumber: s.trickNumber + 1,
            leadPlay: null,
            currentBestPlay: null,
            trickPlays: [],
            chainType: 'none',
            chainState: 'notOpened',
            chainRank: null,
            suppressionCount: 0,
            isDecisiveRound: false,
            lastTrickBonus: [0, 0, 0, 0],
            message: `${s.players[winner].name}领出`,
          };
        });
        setSelectedIds(new Set());
        selectedRef.current = new Set();
      }, 800);
      return () => { if (trickEndTimer.current) clearTimeout(trickEndTimer.current); };
    }
  }, [state.phase, state.lastTrickBonus]);

  // 游戏结束决胜分计算
  useEffect(() => {
    // 客户端模式：服务器已把决胜分算进 cumScores，本地不重复加
    if (networkModeRef.current === 'client') return;
    if (state.phase !== 'game_over' || state.lipaiResult) return;
    const deltas = calculateDecisiveTotalScores(calculateDecisiveScores(state), state.decisiveRoundWinner);
    queueMicrotask(() => {
      setCumScores(prev => prev.map((v, i) => v + deltas[i]));
    });
  }, [state.phase, state.decisiveRoundWinner]);

  // 人类玩家只剩1张牌时自动领出
  useEffect(() => {
    if (state.phase !== 'leading' || state.currentPlayerIndex !== mySeatIndex || state.players[mySeatIndex].hand.length !== 1 || spectatorMode) return;
    if (networkMode === 'client') return; // 客户端模式不自动出牌
    const timer = setTimeout(() => {
      setState(s => {
        if (s.phase !== 'leading' || s.currentPlayerIndex !== mySeatIndex || s.players[mySeatIndex].hand.length !== 1) return s;
        return handleLeadPlay(s, [s.players[mySeatIndex].hand[0]], uiModeRef.current);
      });
      setSelectedIds(new Set());
      selectedRef.current = new Set();
    }, 300);
    return () => clearTimeout(timer);
  }, [state.phase, state.currentPlayerIndex, state.players, mySeatIndex, networkMode, spectatorMode]);

  // 计算派生状态
  // 观战模式用0号位视角，正常模式用自己的座位
  const viewSeatIndex = mySeatIndex >= 0 ? mySeatIndex : 0;
  const humanPlayer = state.players[viewSeatIndex] || state.players[0];
  const isHumanTurn = useMemo(
    () => state.currentPlayerIndex === mySeatIndex && humanPlayer.isHuman && (state.phase === 'leading' || state.phase === 'following') && !spectatorMode,
    [state.currentPlayerIndex, mySeatIndex, humanPlayer.isHuman, state.phase, spectatorMode],
  );
  const isZeroScoreLocked = useMemo(
    () => state.isDecisiveRound && state.currentPlayerIndex === mySeatIndex && humanPlayer.score === 0 && state.phase === 'following' && !spectatorMode,
    [state.isDecisiveRound, state.currentPlayerIndex, mySeatIndex, humanPlayer.score, state.phase, spectatorMode],
  );
  const canBeatCurrent = useMemo(
    () => state.phase === 'following' && state.currentPlayerIndex === mySeatIndex && !!state.currentBestPlay?.play && !spectatorMode
      && canPlayCards(humanPlayer.hand, state.currentBestPlay.play, state.chainType, state.chainState, state.chainRank, humanPlayer.score, state.isDecisiveRound),
    [state.phase, state.currentPlayerIndex, mySeatIndex, state.currentBestPlay, state.chainType, state.chainState, state.chainRank, humanPlayer.hand, humanPlayer.score, state.isDecisiveRound, spectatorMode],
  );

  const leadPlay = state.leadPlay?.play;
  const leadCardCount = leadPlay?.cardCount ?? 0;
  const leadBlackCount = leadPlay?.blackCount ?? 0;
  const leadRedCount = leadPlay?.redCount ?? 0;

  const decisiveDetails = state.phase === 'game_over' ? calculateDecisiveScores(state) : null;

  const decisiveDeltas = state.phase === 'game_over' && !state.lipaiResult && decisiveDetails
    ? calculateDecisiveTotalScores(decisiveDetails, state.decisiveRoundWinner)
    : null;

  // 例牌展示模式：lipai阶段 或 game_over阶段有lipaiResult时，持续显示例牌手牌
  const isLipaiDisplay = state.phase === 'lipai' || (state.phase === 'game_over' && !!state.lipaiResult);

  const dealerMultiplier = useMemo(
    () => state.dealerStreak <= 1 ? 2 : Math.pow(2, state.dealerStreak),
    [state.dealerStreak],
  );

  // ---- 大厅操作回调 ----

  const handleBecomeHost = useCallback(async () => {
    if (!nickname) return;
    try {
      if (isNative()) {
        // v28: 线下版防掉线 — 开房时获取WiFi锁+亮屏锁
        try { await LanGame.acquireLocks(); } catch (e) { console.warn('[Host] acquireLocks failed:', e); }

        const { port } = await LanGame.startServer({ port: 3003 });
        await LanGame.startBroadcast({ port, name: nickname, discoveryPort: 3004 });
        const { ip } = await LanGame.getLocalIp();

        // Stop discovery (we're now the host)
        if (discoveryListenerHandle.current) {
          discoveryListenerHandle.current.remove?.();
          discoveryListenerHandle.current = null;
        }
        await LanGame.stopDiscovery().catch(() => {});

        // Set up host event listeners
        const h1 = await LanGame.addListener('onClientConnected', (e) => {
          console.log('[Host] Client connected:', e.connectionId);
        });

        const h2 = await LanGame.addListener('onClientDisconnected', (e) => {
          console.log('[Host] Client disconnected:', e.connectionId);
          const connInfo = hostConnections.current.get(e.connectionId);
          if (connInfo) {
            hostConnections.current.delete(e.connectionId);
            // 只有真正座位的玩家才需要处理（观战者seatIndex=-1不影响gameState）
            if (connInfo.seatIndex >= 0) {
              const seatTakenByOther = Array.from(hostConnections.current.values()).some(
                cInfo => cInfo.seatIndex === connInfo.seatIndex
              );
              if (!seatTakenByOther) {
                // v2.18: 统一用handleSeatVacancy处理座位空缺
                handleSeatVacancy(connInfo.seatIndex);
              }
            }
            // v2.21: 断连者不再需要确认，从confirmedSeats移除其座位
            confirmedSeats.current.delete(connInfo.seatIndex);
            // v2.21: 重检查allConfirmed — 断连者离开后若剩余人全部已确认，直接开局（否则卡死）
            if (stateRef.current.phase === 'game_over') {
              const connectedSeatsNow = new Set<number>([hostSeatRef.current]);
              hostConnections.current.forEach((cInfo) => {
                if (cInfo.seatIndex >= 0) connectedSeatsNow.add(cInfo.seatIndex);
              });
              const allConfirmedNow = Array.from(connectedSeatsNow).every(seat => confirmedSeats.current.has(seat));
              if (allConfirmedNow) {
                handleAllConfirmed();
              }
            }
            // Broadcast lobby update after a tick so state has updated
            setTimeout(() => broadcastLobbyUpdate(), 0);
          }
        });

        const h3 = await LanGame.addListener('onClientMessage', (e) => {
          try {
            const msg = JSON.parse(e.message);
            handleHostMessage(e.connectionId, msg);
          } catch (err) {
            console.warn('[Host] Parse message error:', err);
          }
        });

        hostListenerHandles.current = [h1, h2, h3];
      } else {
        // v29: 浏览器/公网模式 — 连接 Koyeb WebSocket 中继服务器成为房主
        const relayUrl = GameNetwork.getRelayWsUrl();
        if (!relayUrl) {
          setJoinError('未配置中继服务器地址（NEXT_PUBLIC_RELAY_URL）');
          return;
        }
        
        network.setOnClientConnected((connectionId) => {
          console.log('[Host-Browser] Client connected:', connectionId);
        });
        
        network.setOnClientDisconnected((connectionId) => {
          console.log('[Host-Browser] Client disconnected:', connectionId);
          const connInfo = hostConnections.current.get(connectionId);
          if (connInfo) {
            hostConnections.current.delete(connectionId);
            if (connInfo.seatIndex >= 0) {
              const seatTakenByOther = Array.from(hostConnections.current.values()).some(
                cInfo => cInfo.seatIndex === connInfo.seatIndex
              );
              if (!seatTakenByOther) {
                handleSeatVacancy(connInfo.seatIndex);
              }
            }
            // v2.21: 断连者不再需要确认，从confirmedSeats移除其座位
            confirmedSeats.current.delete(connInfo.seatIndex);
            // v2.21: 重检查allConfirmed — 断连者离开后若剩余人全部已确认，直接开局（否则卡死）
            if (stateRef.current.phase === 'game_over') {
              const connectedSeatsNow = new Set<number>([hostSeatRef.current]);
              hostConnections.current.forEach((cInfo) => {
                if (cInfo.seatIndex >= 0) connectedSeatsNow.add(cInfo.seatIndex);
              });
              const allConfirmedNow = Array.from(connectedSeatsNow).every(seat => confirmedSeats.current.has(seat));
              if (allConfirmedNow) {
                handleAllConfirmed();
              }
            }
            setTimeout(() => broadcastLobbyUpdate(), 0);
          }
        });
        
        network.setOnClientMessage((connectionId, message) => {
          try {
            const msg = JSON.parse(message);
            handleHostMessage(connectionId, msg);
          } catch (err) {
            console.warn('[Host-Browser] Parse message error:', err);
          }
        });
        
        const hostIp = await network.startBrowserHost(nickname, relayUrl);
        if (!hostIp) {
          setJoinError('连接中继服务器失败，请稍后重试');
          return;
        }
        networkModeRef.current = 'host';
      }

      setNetworkMode('host');
      setView('game');
      setSpectatorMode(false);
      setIsConfirmed(false);

      // 使用迁移状态或新建状态
      const migrated = migratedStateRef.current;
      if (migrated) {
        // 主机转让：不换座位！AI接替原主机座位，新主机保留自己的座位
        const { state: oldState, cumScores: oldCumScores, newHostOldSeat, oldHostSeat } = migrated;
        
        const oldHost = oldHostSeat ?? 0;

        // 原主机的座位变成AI，新主机保留自己的座位（不再硬编码i===0）
        const newPlayers = oldState.players.map((p, i) => {
          if (i === oldHost) {
            // 原主机座位 → AI接替
            return { ...p, isHuman: false, name: AI_NAMES[oldHost] };
          }
          if (i === newHostOldSeat) {
            // 新主机保留自己的座位
            return { ...p, isHuman: true, name: nickname };
          }
          return p;
        });

        // 不交换任何按座位索引的数据（cumulativeScores等保持原位）
        setState({
          ...oldState,
          players: newPlayers,
        });
        setCumScores(oldCumScores);
        setMySeatIndex(newHostOldSeat);
        mySeatIndexRef.current = newHostOldSeat;  // v27
        setHostSeatIndex(newHostOldSeat);
        migratedStateRef.current = null;
      } else {
        // 正常启动：主机座位0显示昵称
        setMySeatIndex(0);
        mySeatIndexRef.current = 0;  // v27
        setHostSeatIndex(0);
        setState(s => ({
          ...s,
          players: s.players.map((p, i) => i === 0 ? { ...p, name: nickname } : p),
        }));
      }
    } catch (e) {
      console.error('Failed to start host:', e);
    }
  }, [nickname, broadcastLobbyUpdate, handleHostMessage]);

  // 浏览器/公网：WebSocket 与服务同源（单服务部署）
  const getServerWsUrl = useCallback(() => {
    if (typeof window === 'undefined') return '';
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}`;
  }, []);

  const handleJoinHost = useCallback((ip: string, port: number = 3003, reconnectSeat?: number, wsUrlOverride?: string, action?: 'create-room' | 'join') => {
    if (!nickname) return;
    setJoinError('');
    // v28: 线下版防掉线 — 加入房间时获取WiFi锁+亮屏锁
    if (isNative()) {
      try { LanGame.acquireLocks(); } catch (e) { console.warn('[Client] acquireLocks failed:', e); }
    }
    // v2.18: 迁移重连时也不重置spectatorDetermined——观战者状态已在迁移中确定
    // 只有真正的新加入才重置
    if (reconnectSeat === undefined && !hostMigratingRef.current && !migratingSpectatorRef.current) {
      clientSpectatorDeterminedRef.current = false;
    }

    // 关闭旧的WebSocket连接（防止重复连接冲突）
    if (clientWs.current) {
      try { clientWs.current.close(); } catch {}
      clientWs.current = null;
    }

    try {
      // v29: 支持完整 ws:// / wss:// 地址（公网部署）；未提供时按局域网 IP:端口 拼接
      const wsUrl = wsUrlOverride
        || (ip.startsWith('ws://') || ip.startsWith('wss://')
          ? ip
          : typeof window !== 'undefined' && window.location.protocol === 'https:'
            ? `wss://${ip}${port && port !== 443 ? `:${port}` : ''}`
            : `ws://${ip}:${port}`);
      const isReconnect = reconnectSeat !== undefined && reconnectSeat >= 0;
      console.log('[Client] Connecting to', wsUrl, isReconnect ? `(reconnect seat ${reconnectSeat})` : '');
      const ws = new WebSocket(wsUrl);
      clientWs.current = ws;

      const timeout = setTimeout(() => {
        if (ws.readyState !== WebSocket.OPEN) {
          ws.close();
          setJoinError('连接超时，请稍后重试');
          clientWs.current = null;
          // 连接超时时保留该主机（可能新主机正在启动中），让用户可以重试
        }
      }, 10000);

      ws.onopen = () => {
        clearTimeout(timeout);
        console.log('[Client] WS connected', action === 'create-room' ? '(create room)' : isReconnect ? '(reconnect)' : '(new join)');
        const webServer = !isNative();
        if (action === 'create-room') {
          ws.send(JSON.stringify({ type: 'create-room', name: nickname }));
        } else if (isReconnect) {
          // v26: reconnect时发送reconnect消息（带原座位号），避免被当作新玩家变观战
          ws.send(JSON.stringify({
            type: 'reconnect',
            name: nickname,
            originalSeat: reconnectSeat!,
            ...(webServer ? { roomCode: roomCodeRef.current } : {}),
          }));
        } else {
          ws.send(JSON.stringify({
            type: 'join',
            name: nickname,
            ...(webServer ? { roomCode: roomCodeRef.current } : {}),
          }));
        }
        // v2.12: 启动客户端应用层心跳 — 每15秒发一次ping，保持双向流量防断线
        if (clientHeartbeatRef.current) clearInterval(clientHeartbeatRef.current);
        clientHeartbeatRef.current = setInterval(() => {
          if (clientWs.current && clientWs.current.readyState === WebSocket.OPEN) {
            clientWs.current.send(JSON.stringify({ type: 'app-ping' }));
          }
        }, 15000);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          switch (msg.type) {
            case 'room-created': {
              const code = msg.data?.roomCode;
              if (code) {
                roomCodeRef.current = code;
                setRoomCode(code);
                setLastRoomCode(code);
                localStorage.setItem('tianjiu-room-code', code);
              }
              break;
            }
            case 'join-accepted': {
              setNetworkMode('client');
              setMySeatIndex(msg.data.seatIndex);
              mySeatIndexRef.current = msg.data.seatIndex;  // v27: 即时同步ref，防止闭包过期
              setHostSeatIndex(msg.data.hostSeatIndex ?? 0);
              setView('game');
              setIsConfirmed(false);
              if (msg.data.roomCode) {
                roomCodeRef.current = msg.data.roomCode;
                setRoomCode(msg.data.roomCode);
                setLastRoomCode(msg.data.roomCode);
                localStorage.setItem('tianjiu-room-code', msg.data.roomCode);
              }
              if (typeof msg.data.seatIndex === 'number' && msg.data.seatIndex >= 0) {
                localStorage.setItem('tianjiu-seat', String(msg.data.seatIndex));
              } else {
                localStorage.removeItem('tianjiu-seat');
              }
              setJoinError('');
              // v2.20: 始终用服务器的spectator判定，不因isReconnect硬编码false
              // 替补观战者重连时服务器也会发spectator:true，之前硬编码false导致观战UI丢失
              if (msg.data.spectator) {
                setSpectatorMode(true);
              } else {
                setSpectatorMode(false);
              }
              if (isReconnect) {
                clientSpectatorDeterminedRef.current = true; // 标记已确定，后续game-state不会改判
              }
              // v26: reconnect成功后清除迁移座位号
              if (isReconnect) {
                migratingOriginalSeatRef.current = -1;
              }
              // v2.19: 连接成功后立即清理discovery监听器，防止退出时残留监听触发自动重连
              if (isNative() && discoveryListenerHandle.current) {
                discoveryListenerHandle.current.remove?.();
                discoveryListenerHandle.current = null;
                LanGame.stopDiscovery().catch(() => {});
              }
              break;
            }
            case 'join-error': {
              const reason = msg.data?.message || '加入失败';
              setJoinError(reason);
              if (reason.includes('房间不存在') || reason.includes('已结束')) {
                setLastRoomCode('');
                localStorage.removeItem('tianjiu-room-code');
                localStorage.removeItem('tianjiu-seat');
              }
              ws.close();
              clientWs.current = null;
              break;
            }
            case 'game-state': {
              const { state: newState, yourSeatIndex, cumScores: newCumScores, yourQueuePosition } = msg.data;
              if (newState) {
                setState(newState);
              }
              if (typeof yourSeatIndex === 'number') {
                setMySeatIndex(yourSeatIndex);
                mySeatIndexRef.current = yourSeatIndex;  // v27
              }
              if (typeof msg.data.hostSeatIndex === 'number') {
                setHostSeatIndex(msg.data.hostSeatIndex);
                hostSeatRef.current = msg.data.hostSeatIndex;
              }
              if (newCumScores) {
                setCumScores(newCumScores);
              }
              // v2.16: 接收纯观战者排队顺位
              if (typeof yourQueuePosition === 'number') {
                setQueuePosition(yourQueuePosition);
              } else {
                setQueuePosition(0); // 不是纯观战者
              }
              // v2.15: Determine spectator mode based on seat assignment, not just game phase
              // 观战者 = 纯观战(seatIndex=-1) 或 替补观战(seatIndex>=0但AI在出牌)
              if (!clientSpectatorDeterminedRef.current && newState) {
                clientSpectatorDeterminedRef.current = true;
                const mySeat = typeof yourSeatIndex === 'number' ? yourSeatIndex : mySeatIndexRef.current;
                if (mySeat === -1 || (mySeat >= 0 && !newState.players[mySeat]?.isHuman)) {
                  setSpectatorMode(true);
                } else {
                  setSpectatorMode(false);
                }
              }
              break;
            }
            case 'lobby-update': {
              // Lobby info received while in game view
              console.log('[Client] Lobby update:', msg.data);
              break;
            }
            case 'replace-approved': {
              const { seatIndex: newSeat, state: newState, yourSeatIndex, cumScores: newCumScores } = msg.data;
              if (typeof newSeat === 'number') {
                setMySeatIndex(newSeat);
                mySeatIndexRef.current = newSeat;  // v27
              }
              if (newState) {
                setState(newState);
              }
              if (typeof yourSeatIndex === 'number') {
                setMySeatIndex(yourSeatIndex);
                mySeatIndexRef.current = yourSeatIndex;  // v27
              }
              if (newCumScores) {
                setCumScores(newCumScores);
              }
              setSpectatorMode(false);
              setReplaceRequest(null);
              break;
            }
            case 'play-error': {
              console.warn('[Client] Play error:', msg.data?.message);
              break;
            }
            case 'app-pong': {
              // v2.12: 心跳pong回应，无需处理，只是确认连接正常
              break;
            }
            // v2.12: 线下版取消超时踢出，'kicked'不再触发
            case 'host-migrate': {
              const { newHostName, newHostOldSeat, oldHostSeat, gameState, cumScores: migratedCumScores, wasSpectator } = msg.data;
              hostMigratingRef.current = true;

              // 关闭WebSocket
              if (clientWs.current) {
                try { clientWs.current.close(); } catch {}
                clientWs.current = null;
              }

              if (newHostName === nickname) {
                // 我是新房主 - 无缝过渡，不切界面
                // 先保存迁移数据到ref
                migratedStateRef.current = { state: gameState, cumScores: migratedCumScores, newHostOldSeat, oldHostSeat: oldHostSeat ?? 0 };

                // 直接在游戏视图中启动主机服务
                // v25: 增加重试逻辑，处理端口偶尔未释放的情况
                (async () => {
                  try {
                    if (isNative()) {
                      // 先停止discovery（释放3004端口）
                      if (discoveryListenerHandle.current) {
                        discoveryListenerHandle.current.remove?.();
                        discoveryListenerHandle.current = null;
                      }
                      await LanGame.stopDiscovery().catch(() => {});

                      // 延迟300ms等旧主机的WS消息发送完毕后关闭连接
                      // 旧主机exitToLobby中200ms后stopServer，我们多等100ms
                      await new Promise(r => setTimeout(r, 300));

                      // 尝试启动WS服务器（最多重试3次，每次间隔500ms）
                      let serverStarted = false;
                      let lastError: any = null;
                      for (let attempt = 0; attempt < 3; attempt++) {
                        try {
                          const { port } = await LanGame.startServer({ port: 3003 });
                          serverStarted = true;
                          await LanGame.startBroadcast({ port, name: nickname, discoveryPort: 3004 });
                          break;
                        } catch (e) {
                          lastError = e;
                          console.warn(`[Host-Migrate] startServer attempt ${attempt + 1} failed:`, e);
                          if (attempt < 2) {
                            await new Promise(r => setTimeout(r, 500));
                          }
                        }
                      }
                      if (!serverStarted) {
                        throw lastError;
                      }

                      // 设置主机事件监听
                      const h1 = await LanGame.addListener('onClientConnected', (e) => {
                        console.log('[Host-Migrate] Client connected:', e.connectionId);
                      });

                      const h2 = await LanGame.addListener('onClientDisconnected', (e) => {
                        const connInfo = hostConnections.current.get(e.connectionId);
                        if (connInfo) {
                          hostConnections.current.delete(e.connectionId);
                          if (connInfo.seatIndex >= 0) {
                            const seatTakenByOther = Array.from(hostConnections.current.values()).some(
                              cInfo => cInfo.seatIndex === connInfo.seatIndex
                            );
                            if (!seatTakenByOther) {
                              // v2.18: 统一用handleSeatVacancy处理座位空缺
                              handleSeatVacancy(connInfo.seatIndex);
                            }
                          }
                          // v2.21: 断连者不再需要确认，从confirmedSeats移除其座位
                          confirmedSeats.current.delete(connInfo.seatIndex);
                          // v2.21: 重检查allConfirmed — 断连者离开后若剩余人全部已确认，直接开局（否则卡死）
                          if (stateRef.current.phase === 'game_over') {
                            const connectedSeatsNow = new Set<number>([hostSeatRef.current]);
                            hostConnections.current.forEach((cInfo) => {
                              if (cInfo.seatIndex >= 0) connectedSeatsNow.add(cInfo.seatIndex);
                            });
                            const allConfirmedNow = Array.from(connectedSeatsNow).every(seat => confirmedSeats.current.has(seat));
                            if (allConfirmedNow) {
                              handleAllConfirmed();
                            }
                          }
                          setTimeout(() => broadcastLobbyUpdate(), 0);
                        }
                      });

                      const h3 = await LanGame.addListener('onClientMessage', (e) => {
                        try {
                          const msg2 = JSON.parse(e.message);
                          handleHostMessage(e.connectionId, msg2);
                        } catch (err) {
                          console.warn('[Host-Migrate] Parse message error:', err);
                        }
                      });

                      hostListenerHandles.current = [h1, h2, h3];
                    } else {
                      // v29: 浏览器房主迁移 — 等旧房主注销后重新注册到中继服务器
                      const relayUrl = GameNetwork.getRelayWsUrl();
                      if (!relayUrl) throw new Error('未配置中继服务器地址');

                      network.setOnClientConnected((connectionId) => {
                        console.log('[Host-Migrate-Browser] Client connected:', connectionId);
                      });
                      network.setOnClientDisconnected((connectionId) => {
                        const connInfo = hostConnections.current.get(connectionId);
                        if (connInfo) {
                          hostConnections.current.delete(connectionId);
                          if (connInfo.seatIndex >= 0) {
                            const seatTakenByOther = Array.from(hostConnections.current.values()).some(
                              cInfo => cInfo.seatIndex === connInfo.seatIndex
                            );
                            if (!seatTakenByOther) handleSeatVacancy(connInfo.seatIndex);
                          }
                          confirmedSeats.current.delete(connInfo.seatIndex);
                          setTimeout(() => broadcastLobbyUpdate(), 0);
                        }
                      });
                      network.setOnClientMessage((connectionId, message) => {
                        try {
                          handleHostMessage(connectionId, JSON.parse(message));
                        } catch (err) {
                          console.warn('[Host-Migrate-Browser] Parse message error:', err);
                        }
                      });

                      await new Promise(r => setTimeout(r, 800));
                      let started = false;
                      let lastError: any = null;
                      for (let attempt = 0; attempt < 4; attempt++) {
                        try {
                          if (await network.startBrowserHost(nickname, relayUrl)) {
                            started = true;
                            break;
                          }
                        } catch (e) {
                          lastError = e;
                          console.warn(`[Host-Migrate-Browser] register attempt ${attempt + 1} failed:`, e);
                        }
                        await new Promise(r => setTimeout(r, 1500));
                      }
                      if (!started) throw lastError || new Error('中继注册失败');
                      networkModeRef.current = 'host';
                    }

                    // 应用迁移状态（不换座位！AI接替原主机座位，新主机保留原位）
                    const migrated = migratedStateRef.current;
                    // v2.17: wasSpectator标记——观战者当新房主时，保持spectatorMode，AI继续打牌
                    const isSpectatorHost = wasSpectator === true;
                    if (migrated) {
                      const { state: oldState, cumScores: oldCumScores, newHostOldSeat: oldSeat, oldHostSeat: oldHost } = migrated;
                      // gameState中旧主机座位已预设为AI
                      const newPlayers = oldState.players.map((p, i) => {
                        if (i === oldHost && p.isHuman) {
                          // 旧主机座位 → 确保AI（双重保障）
                          return { ...p, isHuman: false, name: AI_NAMES[oldHost] };
                        }
                        if (i === oldSeat && !isSpectatorHost) {
                          // 真人玩家当新房主 → 正常设为human
                          return { ...p, isHuman: true, name: nickname };
                        }
                        // v2.17: 观战者当新房主 → 不设isHuman=true，AI继续打牌，等game_over自我晋升
                        return p;
                      });

                      // 不交换任何按座位索引的数据
                      setState({
                        ...oldState,
                        players: newPlayers,
                      });
                      setCumScores(oldCumScores);
                      migratedStateRef.current = null;
                    }

                    // 直接切换到主机模式，不离开游戏界面
                    // 新主机保留自己的座位号，不换到0
                    setNetworkMode('host');
                    setMySeatIndex(newHostOldSeat); // 保持原座位
                    mySeatIndexRef.current = newHostOldSeat;  // v27
                    setHostSeatIndex(newHostOldSeat); // 主机座位号就是自己的座位
                    // v2.17: 观战者当新房主 → 保持spectatorMode=true，等game_over自我晋升后再清除
                    setSpectatorMode(isSpectatorHost);
                    setIsConfirmed(false);
                    setJoinError('');
                  } catch (e) {
                    console.error('[Host-Migrate] Failed to start host:', e);
                    // 失败了才回大厅
                    setView('lobby');
                    setNetworkMode('offline');
                    setState(createInitialState());
                    setCumScores([0, 0, 0, 0]);
                    setJoinError('主机转让失败，请手动创建房间');
                  }
                })();
              } else {
                // v27: 非新房主 - 无感待在牌桌，不掉出房间
                // v2.15: 保存当前座位号+观战状态，重连时恢复（观战者不能误上桌）
                const currentMySeat = mySeatIndexRef.current;
                const currentSpectator = spectatorModeRef.current;
                migratingOriginalSeatRef.current = currentMySeat;
                migratingSpectatorRef.current = currentSpectator;
                console.log('[Client] Not the new host, staying in game view, discovering new host, mySeat:', currentMySeat);
                setJoinError(`房主已退出，${newHostName}已成为新房主…`);
                // 不切view，不清state，保持游戏画面
                // 关闭ws，切networkMode让心跳停止
                // v26: 清除hostMigratingRef，因为旧ws的onclose已被设为null不会自动清除
                hostMigratingRef.current = false;
                {
                  let oldWs: WebSocket | null = clientWs.current;
                  if (oldWs) {
                    try { (oldWs as WebSocket).onclose = null; } catch {}
                    try { (oldWs as WebSocket).close(); } catch {}
                    clientWs.current = null;
                  }
                }
                setNetworkMode('offline');
                networkModeRef.current = 'offline';
                // 启动discovery找新主机（不依赖view==='lobby'的effect，直接启动）
                if (isNative()) {
                  // 先停旧discovery
                  if (discoveryListenerHandle.current) {
                    discoveryListenerHandle.current.remove?.();
                    discoveryListenerHandle.current = null;
                  }
                  LanGame.stopDiscovery().catch(() => {});
                  // 延迟200ms等端口释放，再启动discovery
                  setTimeout(async () => {
                    try {
                      discoveryListenerHandle.current = await LanGame.addListener('onHostDiscovered', (event: HostDiscoveredEvent) => {
                        console.log('[Migration] Discovered host:', event.hostIp, event.hostPort);
                        // v2.19: 加voluntaryExitRef检查，防止退出后残留监听触发重连
                        if (!clientWs.current && !voluntaryExitRef.current) {
                          // 延迟500ms确保新主机服务完全启动
                          setTimeout(() => {
                            if (voluntaryExitRef.current) return; // 退出期间不重连
                            networkModeRef.current = 'client';
                            const savedSeat = migratingOriginalSeatRef.current;
                            const wasSpectator = migratingSpectatorRef.current;
                            // v2.20: 替补观战者（有座位+观战）用reconnect恢复原座位，服务器正确判定spectator
                            // 纯观战者（无座位）作为新加入，服务器自动分配
                            if (wasSpectator && savedSeat >= 0) {
                              // 替补观战者 → 用reconnect恢复原座位，服务器会发spectator:true
                              handleJoinHost(event.hostIp, event.hostPort, savedSeat);
                            } else if (wasSpectator) {
                              // 纯观战者 → 作为新加入，会根据牌局状态自动变观战
                              handleJoinHost(event.hostIp, event.hostPort);
                            } else if (savedSeat >= 0) {
                              // 真人玩家重连 → 用reconnect恢复原座位
                              handleJoinHost(event.hostIp, event.hostPort, savedSeat);
                            } else {
                              handleJoinHost(event.hostIp, event.hostPort);
                            }
                            migratingSpectatorRef.current = false; // 用完归零
                          }, 500);
                        }
                      });
                      await LanGame.startDiscovery({ discoveryPort: 3004 });
                      console.log('[Migration] Discovery started for migration');
                    } catch (e) {
                      console.warn('[Migration] Discovery failed:', e);
                    }
                  }, 200);
                } else {
                  // v29: 浏览器客户端 — 新房主会重新注册到同一个中继服务器，直接重连
                  const relayUrl = GameNetwork.getRelayWsUrl();
                  if (relayUrl) {
                    let attempt = 0;
                    const tryRelayReconnect = () => {
                      if (voluntaryExitRef.current || clientWs.current) return;
                      if (attempt >= 6) {
                        setJoinError('重连失败，请手动重新加入');
                        return;
                      }
                      attempt++;
                      const savedSeat = migratingOriginalSeatRef.current;
                      networkModeRef.current = 'client';
                      handleJoinHost('', 0, savedSeat >= 0 ? savedSeat : undefined, relayUrl);
                      setTimeout(tryRelayReconnect, 1800);
                    };
                    setTimeout(tryRelayReconnect, 800);
                  }
                }
              }
              break;
            }
            case 'host-disconnected': {
              // v29: 中继服务器通知房主已关闭房间（Web/安卓通用）
              console.log('[Client] Host disconnected');
              voluntaryExitRef.current = true;
              if (clientHeartbeatRef.current) {
                clearInterval(clientHeartbeatRef.current);
                clientHeartbeatRef.current = null;
              }
              setJoinError('房主已关闭房间');
              setView('lobby');
              setNetworkMode('offline');
              networkModeRef.current = 'offline';
              setState(createInitialState());
              setCumScores([0, 0, 0, 0]);
              setSelectedIds(new Set());
              selectedRef.current = new Set();
              setSpectatorMode(false);
              setIsConfirmed(false);
              clientSpectatorDeterminedRef.current = false;
              try { ws.close(); } catch {}
              break;
            }
          }
        } catch (e) {
          console.warn('[Client] Parse message error:', e);
        }
      };

      ws.onclose = () => {
        clearTimeout(timeout);
        console.log('[Client] WS closed');
        // v2.12: 停止客户端心跳
        if (clientHeartbeatRef.current) { clearInterval(clientHeartbeatRef.current); clientHeartbeatRef.current = null; }
        clientWs.current = null;
        // 如果是主机转让导致的断开，不显示错误
        if (hostMigratingRef.current) {
          hostMigratingRef.current = false;
          return;
        }
        // v2.15: 主动退出（exitToLobby）→ 直接回大厅，不触发重连
        if (voluntaryExitRef.current) {
          voluntaryExitRef.current = false;
          // exitToLobby已经处理了回大厅，这里不需要再处理
          return;
        }
        // 如果已经切到offline（如exitToLobby），不再处理
        if (networkModeRef.current !== 'client') return;
        // v2.15: 网络断开 → 尝试自动重连（而非直接回大厅）
        // 保存当前座位号，用于重连时恢复
        const savedSeat = mySeatIndexRef.current;
        const savedSpectator = spectatorModeRef.current;
        console.log('[Client] Network disconnect, attempting auto-reconnect, seat:', savedSeat, 'spectator:', savedSpectator);
        setJoinError('网络波动，正在尝试重连…');
        // 不切回大厅，保持游戏画面
        setNetworkMode('offline');
        networkModeRef.current = 'offline';
        // 不清除state和spectatorMode，保持游戏画面
        // 尝试自动重连（最多重试3次）
        let reconnectAttempts = 0;
        const maxAttempts = 3;
        const tryReconnect = () => {
          if (voluntaryExitRef.current) return; // 用户在重连期间主动退出了
          reconnectAttempts++;
          console.log(`[Client] Auto-reconnect attempt ${reconnectAttempts}/${maxAttempts}`);
          // 启动discovery找主机
          if (isNative()) {
            if (discoveryListenerHandle.current) {
              discoveryListenerHandle.current.remove?.();
              discoveryListenerHandle.current = null;
            }
            LanGame.stopDiscovery().catch(() => {});
            setTimeout(async () => {
              try {
                discoveryListenerHandle.current = await LanGame.addListener('onHostDiscovered', (event: HostDiscoveredEvent) => {
                  console.log('[Reconnect] Discovered host:', event.hostIp, event.hostPort);
                  if (!clientWs.current && !voluntaryExitRef.current) {
                    setTimeout(() => {
                      // v2.20: 替补观战者同样用reconnect恢复原座位
                      if (savedSpectator && savedSeat >= 0) {
                        // 替补观战者 → 用reconnect恢复原座位
                        handleJoinHost(event.hostIp, event.hostPort, savedSeat);
                      } else if (savedSpectator) {
                        // 纯观战者 → 作为新加入
                        handleJoinHost(event.hostIp, event.hostPort);
                      } else {
                        // 真人玩家重连 → 用reconnect恢复原座位
                        handleJoinHost(event.hostIp, event.hostPort, savedSeat);
                      }
                    }, 500);
                  }
                });
                await LanGame.startDiscovery({ discoveryPort: 3004 });
              } catch (e) {
                console.warn('[Reconnect] Discovery failed:', e);
                if (reconnectAttempts < maxAttempts) {
                  setTimeout(tryReconnect, 2000);
                } else {
                  // 重连失败，回大厅
                  setJoinError('重连失败，请手动重新加入');
                  setView('lobby');
                  setSpectatorMode(false);
                  setState(createInitialState());
                  setCumScores([0, 0, 0, 0]);
                  setSelectedIds(new Set());
                  selectedRef.current = new Set();
                  setIsConfirmed(false);
                  clientSpectatorDeterminedRef.current = false;
                }
              }
            }, 300);
          } else {
            // v30: 浏览器/公网客户端 — 直接重连到同源的权威服务器
            const serverUrl = getServerWsUrl();
            if (!serverUrl) return;
            const attemptRelayReconnect = () => {
              if (voluntaryExitRef.current || clientWs.current) return;
              if (reconnectAttempts >= maxAttempts) {
                setJoinError('重连失败，请手动重新加入');
                setView('lobby');
                setSpectatorMode(false);
                setState(createInitialState());
                setCumScores([0, 0, 0, 0]);
                setSelectedIds(new Set());
                selectedRef.current = new Set();
                setIsConfirmed(false);
                clientSpectatorDeterminedRef.current = false;
                return;
              }
              reconnectAttempts++;
              console.log(`[Client] Server reconnect attempt ${reconnectAttempts}/${maxAttempts}`);
              handleJoinHost('', 0, savedSeat >= 0 ? savedSeat : undefined, serverUrl);
              setTimeout(attemptRelayReconnect, 2200);
            };
            setTimeout(attemptRelayReconnect, 1000);
          }
        };
        tryReconnect();
      };

      ws.onerror = () => {
        clearTimeout(timeout);
        if (!clientWs.current || clientWs.current.readyState !== WebSocket.OPEN) {
          setJoinError('无法连接到主机，请稍后重试');
          clientWs.current = null;
          // 连接失败时保留该主机（可能新主机正在启动中），让用户可以重试
        }
      };
    } catch (e) {
      console.error('[Client] WebSocket creation failed:', e);
      setJoinError('WebSocket创建失败');
    }
  }, [nickname]);

  // Discovery restart callbacks for LobbyView
  const handleStartDiscovery = useCallback(() => {
    if (!isNative()) return;
    setScannedHosts([]);
    setIsScanning(true);
    LanGame.startDiscovery({ discoveryPort: 3004 }).catch(() => setIsScanning(false));
  }, []);

  const handleStopDiscovery = useCallback(() => {
    if (!isNative()) return;
    if (discoveryListenerHandle.current) {
      discoveryListenerHandle.current.remove?.();
      discoveryListenerHandle.current = null;
    }
    LanGame.stopDiscovery().catch(() => {});
    setIsScanning(false);
  }, []);

  // ---- 大厅：创建房间 / 输入房间码加入 ----
  const handleCreateRoom = useCallback(() => {
    if (!nickname) return;
    setJoinError('');
    if (isNative()) {
      handleBecomeHost();
      return;
    }
    roomCodeRef.current = '';
    handleJoinHost('', 0, undefined, getServerWsUrl(), 'create-room');
  }, [nickname, handleBecomeHost, handleJoinHost, getServerWsUrl]);

  const handleJoinRoom = useCallback((input: string) => {
    if (!nickname) return;
    setJoinError('');
    // 安卓原生：局域网扫描结果  LAN|ip|port|wsUrl
    if (input.startsWith('LAN|')) {
      const [, ip, portStr, wsUrl] = input.split('|');
      handleJoinHost(ip, Number(portStr) || 3003, undefined, wsUrl || undefined);
      return;
    }
    const code = input.trim();
    if (!/^\d{4}$/.test(code)) {
      setJoinError('请输入 4 位房间码');
      return;
    }
    roomCodeRef.current = code;
    localStorage.setItem('tianjiu-room-code', code);
    handleJoinHost('', 0, undefined, getServerWsUrl());
  }, [nickname, handleJoinHost, getServerWsUrl]);

  const handleRejoinRoom = useCallback((code: string) => {
    if (!nickname) return;
    setJoinError('');
    roomCodeRef.current = code;
    const savedSeat = Number(localStorage.getItem('tianjiu-seat'));
    const reconnectSeat = Number.isFinite(savedSeat) && savedSeat >= 0 ? savedSeat : undefined;
    handleJoinHost('', 0, reconnectSeat, getServerWsUrl());
  }, [nickname, handleJoinHost, getServerWsUrl]);

  // 操作回调
  const toggleCard = useCallback((cardId: string) => {
    if (spectatorMode) return;
    const s = stateRef.current;
    if (s.phase !== 'leading' && s.phase !== 'following') return;
    if (s.currentPlayerIndex !== mySeatIndex) return;
    if (!s.players[mySeatIndex].isHuman) return;
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(cardId)) next.delete(cardId); else next.add(cardId);
      selectedRef.current = next;
      return next;
    });
  }, [mySeatIndex, spectatorMode]);

  const confirmPlay = useCallback(() => {
    // 客户端模式：发送动作到主机
    if (networkModeRef.current === 'client' && clientWs.current && clientWs.current.readyState === WebSocket.OPEN) {
      const sel = selectedRef.current;
      const s = stateRef.current;
      const playerHand = s.players[mySeatIndex]?.hand || [];
      const selectedCards = playerHand.filter(c => sel.has(c.id));
      if (selectedCards.length === 0) return;
      const cardIds = selectedCards.map(c => c.id);

      if (s.phase === 'leading') {
        clientWs.current.send(JSON.stringify({ type: 'lead-play', cardIds }));
        // 本地立即回显，服务器稍后广播权威状态覆盖
        setState(cur => {
          const seat = mySeatIndexRef.current;
          if (cur.phase !== 'leading' || cur.currentPlayerIndex !== seat) return cur;
          const cards = cur.players[seat].hand.filter(c => cardIds.includes(c.id));
          return handleLeadPlay(cur, cards, uiModeRef.current);
        });
      } else if (s.phase === 'following' && s.currentBestPlay?.play) {
        // 判断是压牌还是垫牌
        const result = validatePlay(selectedCards, 'following', s.currentBestPlay.play, s.chainType, s.chainState, s.chainRank, s.isDecisiveRound);
        if (result.valid) {
          clientWs.current.send(JSON.stringify({ type: 'follow-play', cardIds }));
          setState(cur => {
            const seat = mySeatIndexRef.current;
            if (cur.phase !== 'following' || cur.currentPlayerIndex !== seat) return cur;
            const cards = cur.players[seat].hand.filter(c => cardIds.includes(c.id));
            return handleFollowPlay(cur, cards, uiModeRef.current);
          });
        } else {
          // 无效出牌，尝试垫牌
          clientWs.current.send(JSON.stringify({ type: 'fold-play', cardIds }));
          setState(cur => {
            const seat = mySeatIndexRef.current;
            if (cur.phase !== 'following' || cur.currentPlayerIndex !== seat) return cur;
            const cards = cur.players[seat].hand.filter(c => cardIds.includes(c.id));
            return handleFold(cur, cards.length > 0 ? cards : undefined);
          });
        }
      }
      setSelectedIds(new Set());
      selectedRef.current = new Set();
      return;
    }

    // 离线/主机模式：本地处理
    const sel = selectedRef.current;
    setState(s => {
      if (!s.players[s.currentPlayerIndex].isHuman) return s;
      const selectedCards = s.players[s.currentPlayerIndex].hand.filter(c => sel.has(c.id));
      if (selectedCards.length === 0) return s;

      if (s.phase === 'leading') {
        const result = validatePlay(selectedCards, 'leading', null, s.chainType, s.chainState, s.chainRank, s.isDecisiveRound);
        return result.valid ? handleLeadPlay(s, selectedCards, uiModeRef.current) : { ...s, message: result.error };
      }

      if (s.phase === 'following' && s.currentBestPlay?.play) {
        const result = validatePlay(selectedCards, 'following', s.currentBestPlay.play, s.chainType, s.chainState, s.chainRank, s.isDecisiveRound);
        return result.valid ? handleFollowPlay(s, selectedCards, uiModeRef.current) : { ...s, message: result.error };
      }

      return s;
    });
    setSelectedIds(new Set());
    selectedRef.current = new Set();
  }, [mySeatIndex]);

  const confirmFold = useCallback(() => {
    // 客户端模式
    if (networkModeRef.current === 'client' && clientWs.current && clientWs.current.readyState === WebSocket.OPEN) {
      const sel = selectedRef.current;
      const s = stateRef.current;
      const playerHand = s.players[mySeatIndex]?.hand || [];
      const selectedCards = playerHand.filter(c => sel.has(c.id));
      const cardIds = selectedCards.length > 0 ? selectedCards.map(c => c.id) : undefined;
      clientWs.current.send(JSON.stringify({ type: 'fold-play', cardIds }));
      setState(cur => {
        const seat = mySeatIndexRef.current;
        if (cur.phase !== 'following' || cur.currentPlayerIndex !== seat) return cur;
        const cards = cur.players[seat].hand.filter(c => cardIds && cardIds.includes(c.id));
        return handleFold(cur, cards.length > 0 ? cards : undefined);
      });
      setSelectedIds(new Set());
      selectedRef.current = new Set();
      return;
    }

    const sel = selectedRef.current;
    setState(s => {
      if (!s.players[s.currentPlayerIndex].isHuman || s.phase !== 'following') return s;
      const selectedCards = s.players[s.currentPlayerIndex].hand.filter(c => sel.has(c.id));
      return handleFold(s, selectedCards.length > 0 ? selectedCards : undefined);
    });
    setSelectedIds(new Set());
    selectedRef.current = new Set();
  }, [mySeatIndex]);

  const startGame = useCallback(() => {
    // 客户端模式：请求主机开始
    if (networkModeRef.current === 'client' && clientWs.current && clientWs.current.readyState === WebSocket.OPEN) {
      clientWs.current.send(JSON.stringify({ type: 'start' }));
      return;
    }

    // Host mode: update players from connections before starting
    setState(s => {
      if (networkModeRef.current === 'host') {
        
        const updatedPlayers = s.players.map((p, i) => {
          if (i === hostSeatRef.current) return p;
          const conn = Array.from(hostConnections.current.values()).find(c => c.seatIndex === i);
          if (conn) return { ...p, isHuman: true, name: conn.name };
          return p;
        });
        return startRound({ ...s, players: updatedPlayers });
      }
      return startRound(s);
    });
    setSelectedIds(new Set());
    selectedRef.current = new Set();
    // v2.07: 开始新游戏时清零计时
    if (spectatorModeRef.current) {
      setSpectatorMode(false);
      spectatorClearedRef.current = true;
    }
  }, []);

  const nextRound = useCallback(() => {
    if (networkMode === 'offline') {
      // 离线模式：直接下一局
      const { dealerIndex, dealerStreak, chiQianMultiplier, liPaiMultiplier } = calculateNextDealer(state);
      const fresh = createInitialState();
      setState(startRound({
        ...fresh,
        dealerIndex,
        dealerStreak,
        roundNumber: state.roundNumber + 1,
        players: fresh.players.map((p, i) => ({
          ...p,
          name: state.players[i].name,
          isHuman: state.players[i].isHuman,
        })),
        cumulativeScores: cumScores,
        chainOpenCount: state.chainOpenCount,
        totalDecisiveRounds: state.totalDecisiveRounds,
        decisiveParticipation: state.decisiveParticipation,
        chiQianMultiplier,
        liPaiMultiplier,
      }));
      setSelectedIds(new Set());
      selectedRef.current = new Set();
      setShowLipaiAnim(false);
      setIsConfirmed(false);
      // v2.07: 新一局清零计时
      return;
    }

    // 主机模式：标记主机已确认，检查是否所有已连接玩家都已确认
    if (networkMode === 'host') {
      // Count connected players (host + connected clients)
      const connectedSeats = new Set<number>([hostSeatRef.current]);
      hostConnections.current.forEach((cInfo) => {
        if (cInfo.seatIndex >= 0) connectedSeats.add(cInfo.seatIndex);
      });
      if (connectedSeats.size <= 1) {
        // Only host connected, directly start next round
        handleAllConfirmed();
        return;
      }
      // Mark host as confirmed
      confirmedSeats.current.add(hostSeatRef.current);
      setIsConfirmed(true);
      // Check if all connected players are confirmed
      const allConfirmed = Array.from(connectedSeats).every(seat => confirmedSeats.current.has(seat));
      if (allConfirmed) {
        handleAllConfirmed();
      }
      return;
    }

    // 客户端模式：发送确认到主机
    if (networkMode === 'client' && clientWs.current && clientWs.current.readyState === WebSocket.OPEN) {
      clientWs.current.send(JSON.stringify({ type: 'next-round' }));
      setIsConfirmed(true);
    }
  }, [state, cumScores, networkMode, handleAllConfirmed]);

  const exitToLobby = useCallback(() => {
    if (networkMode === 'host' && !isNative()) {
      // 公网/浏览器房主：注销中继上的房主并通知所有客户端
      hostConnections.current.clear();
      confirmedSeats.current.clear();
      network.stopHost().catch(() => {});
      networkModeRef.current = 'offline';
    }

    // Host mode: check for host transfer before exiting
    if (networkMode === 'host' && isNative()) {
      const oldHostSeat = hostSeatRef.current;
      const s = stateRef.current;

      // 1. 先找真人玩家（优先转让给正在出牌的人）
      const otherHumanConns: [string, { name: string; seatIndex: number }][] = [];
      // 2. 再找观战者（替补观战者 > 纯观战者）
      const spectatorConns: [string, { name: string; seatIndex: number }][] = [];
      hostConnections.current.forEach((info, connId) => {
        if (info.seatIndex >= 0 && info.seatIndex < s.players.length && s.players[info.seatIndex].isHuman) {
          otherHumanConns.push([connId, info]);
        } else if (info.seatIndex >= 0 && info.seatIndex < s.players.length && !s.players[info.seatIndex].isHuman) {
          // 替补观战者：有座位但AI在打
          spectatorConns.push([connId, info]);
        } else if (info.seatIndex === -1) {
          // 纯观战者：无座位，纯看
          spectatorConns.push([connId, info]);
        }
      });

      // 选择新房主：真人玩家优先，观战者次之
      let newHostConnId: string;
      let newHostInfo: { name: string; seatIndex: number };
      let newHostIsSpectator = false;

      if (otherHumanConns.length > 0) {
        [newHostConnId, newHostInfo] = otherHumanConns[0];
      } else if (spectatorConns.length > 0) {
        // v2.17: 有观战者 → 转让给观战者，不关房
        [newHostConnId, newHostInfo] = spectatorConns[0];
        newHostIsSpectator = true;
        // 纯观战者(seatIndex=-1)需要分配旧房主座位，否则hostSeatRef=-1会出错
        if (newHostInfo.seatIndex === -1) {
          hostConnections.current.set(newHostConnId, { ...newHostInfo, seatIndex: oldHostSeat });
          newHostInfo = { ...newHostInfo, seatIndex: oldHostSeat };
        }
      } else {
        // v2.17: 没有任何客户端（无人+无观战者）→ 直接关房
        hostListenerHandles.current.forEach(h => h.remove?.());
        hostListenerHandles.current = [];
        hostConnections.current.clear();
        confirmedSeats.current.clear();
        LanGame.stopBroadcast().catch(() => {});
        LanGame.stopServer().catch(() => {});
        // 跳过下面的转让逻辑
        // 继续执行后面的回大厅代码
        // (不需要else分支嵌套，直接跳过到后面的通用代码)
      }

      // 如果有新房主（真人或观战者），执行转让
      if (otherHumanConns.length > 0 || spectatorConns.length > 0) {
        // v2.01: 预设游戏状态：旧主机座位 → AI
        const migratedGameState = {
          ...stateRef.current,
          players: stateRef.current.players.map((p, i) => {
            if (i === oldHostSeat) {
              return { ...p, isHuman: false, name: AI_NAMES[oldHostSeat] };
            }
            return p;
          }),
        };

        // 向所有客户端发送主机转让消息
        hostConnections.current.forEach((info, connId) => {
          try {
            sendToClient({
              connectionId: connId,
              message: JSON.stringify({
                type: 'host-migrate',
                data: {
                  newHostName: newHostInfo.name,
                  newHostOldSeat: newHostInfo.seatIndex,
                  oldHostSeat: oldHostSeat,
                  gameState: migratedGameState,
                  cumScores: cumScoresRef.current,
                  wasSpectator: newHostIsSpectator, // v2.17: 标记新房主是否为观战者
                }
              })
            });
          } catch (e) {
            console.warn('[Host] Failed to send host-migrate:', e);
          }
        });

        // 先移除监听器，防止收到客户端消息
        hostListenerHandles.current.forEach(h => h.remove?.());
        hostListenerHandles.current = [];
        hostConnections.current.clear();
        confirmedSeats.current.clear();

        // 记录旧主机信息，discovery时过滤掉（避免连接到正在关闭的旧服务器）
        LanGame.getLocalIp().then((result: any) => {
          if (result?.ip) {
            oldHostInfoRef.current = { ip: result.ip, port: 3003 };
          }
        }).catch(() => {});

        // 先停止广播（立即停止发UDP包），短暂延迟后停止WebSocket服务器
        LanGame.stopBroadcast().catch(() => {});
        setTimeout(() => {
          LanGame.stopServer().catch(() => {});
        }, 200);
      }
    }

    // Client mode: send leave message then close WebSocket
    // 先同步更新ref，防止ws.onclose误处理
    // v2.15: 标记主动退出，ws.onclose中不触发重连
    voluntaryExitRef.current = true;
    networkModeRef.current = 'offline';

    // v28: 线下版防掉线 — 退出时释放WiFi锁+亮屏锁
    if (isNative()) {
      try { LanGame.releaseLocks(); } catch (e) { console.warn('[Exit] releaseLocks failed:', e); }
    }

    if (clientWs.current) {
      try {
        if (clientWs.current.readyState === WebSocket.OPEN) {
          clientWs.current.send(JSON.stringify({ type: 'leave' }));
        }
        clientWs.current.close();
      } catch {}
      clientWs.current = null;
    }
    // v2.12: 停止客户端心跳
    if (clientHeartbeatRef.current) { clearInterval(clientHeartbeatRef.current); clientHeartbeatRef.current = null; }
    // v2.19: 清理discovery监听器+停止discovery，防止退出后残留监听触发自动重连
    if (isNative()) {
      if (discoveryListenerHandle.current) {
        discoveryListenerHandle.current.remove?.();
        discoveryListenerHandle.current = null;
      }
      LanGame.stopDiscovery().catch(() => {});
    }

    setView('lobby');
    setNetworkMode('offline');
    setMySeatIndex(0);
    mySeatIndexRef.current = 0;  // v27
    setHostSeatIndex(0);
    setState(createInitialState());
    setCumScores([0, 0, 0, 0]);
    setSelectedIds(new Set());
    selectedRef.current = new Set();
    setSpectatorMode(false);
    spectatorClearedRef.current = false;
    setIsConfirmed(false);
    setJoinError('');
    setReplaceRequest(null);
    clientSpectatorDeterminedRef.current = false;
    newPlayerResetRef.current = false;
    setScannedHosts([]); // 清除旧的扫描结果，避免连到已关闭的旧服务器
  }, [networkMode]);

  // ---- 大厅视图 ----
  if (view === 'lobby') {
    return (
      <LobbyView
        nickname={nickname}
        setNickname={setNickname}
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
        onRejoinRoom={handleRejoinRoom}
        lastRoomCode={lastRoomCode}
        isScanning={isScanning}
        scannedHosts={scannedHosts}
        joinError={joinError}
        onStartDiscovery={handleStartDiscovery}
        onStopDiscovery={handleStopDiscovery}
        uiMode={uiMode}
        onUiModeChange={handleUiModeChange}
      />
    );
  }

  // ---- 游戏视图 ----
  return (
    <div className="min-h-screen bg-gradient-to-b from-green-900 via-green-800 to-green-900 flex flex-col items-center pt-2 pb-2 select-none">
      {/* 观战模式提示 - 底部显示，不挡牌桌 */}
      {spectatorMode && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40">
          <div className="bg-black/70 backdrop-blur-sm rounded-xl px-6 py-2 text-center">
            <p className="text-lg font-black text-amber-400">👁 观战中</p>
            {/* v2.17: 三种状态分别显示不同文案 */}
            {mySeatIndex === -1 && queuePosition > 0
              ? <p className="text-green-300 text-xs">排队第{queuePosition}顺位等待上桌</p>
              : mySeatIndex >= 0
              ? <p className="text-green-300 text-xs">等待下一局上桌</p>
              : <p className="text-green-300 text-xs">排队等待上桌</p>
            }
          </div>
        </div>
      )}

      {/* 顶部信息栏：退出牌桌(左) + 总积分(中) + UI切换(右) */}
      <div className="mb-2 w-full max-w-[640px] flex items-center gap-2">
        <button onClick={exitToLobby} className="px-2 py-1 bg-gray-600 hover:bg-gray-700 text-white text-[10px] font-bold rounded-lg shadow transition-all whitespace-nowrap shrink-0">
          退出牌桌
        </button>
        <div className="flex-1 bg-black/40 backdrop-blur-sm rounded-lg px-3 py-1.5 flex gap-3 items-center justify-center">
          <span className="text-[11px] text-green-300 font-semibold shrink-0">总积分</span>
          <div className="flex flex-col gap-0.5">
            <div className="flex gap-3">
              {state.players.slice(0, 2).map((p, i) => (
                <div key={i} className="text-center whitespace-nowrap">
                  <span className="text-[11px] text-green-200">{p.name}</span>
                  <span className={`ml-1 text-sm font-bold ${cumScores[i] > 0 ? 'text-green-400' : cumScores[i] < 0 ? 'text-red-400' : 'text-gray-400'}`}>
                    {cumScores[i] > 0 ? '+' : ''}{cumScores[i]}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex gap-3">
              {state.players.slice(2, 4).map((p, i) => (
                <div key={i + 2} className="text-center whitespace-nowrap">
                  <span className="text-[11px] text-green-200">{p.name}</span>
                  <span className={`ml-1 text-sm font-bold ${cumScores[i + 2] > 0 ? 'text-green-400' : cumScores[i + 2] < 0 ? 'text-red-400' : 'text-gray-400'}`}>
                    {cumScores[i + 2] > 0 ? '+' : ''}{cumScores[i + 2]}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
        <UiModeSwitcher uiMode={uiMode} onUiModeChange={handleUiModeChange} />
      </div>

      <div className="mb-1 flex flex-col items-center">
        <p className="text-sm font-bold text-green-300">
          第{state.roundNumber}局 · 第{state.trickNumber}回合 · 庄家x{dealerMultiplier} · 吃钳x{state.chiQianMultiplier} · 例牌x{state.liPaiMultiplier}
        </p>
        {roomCode && (
          <p className="text-xs text-amber-300/90 font-semibold mt-0.5">
            房间码 <span className="tracking-[0.3em] font-black text-amber-300">{roomCode}</span>
          </p>
        )}
      </div>

      {/* 例牌动画 */}
      {state.phase === 'lipai' && state.lipaiResult && showLipaiAnim && (
        <LipaiAnimation lipaiResult={state.lipaiResult} playerName={state.players[state.lipaiResult.playerIndex].name} />
      )}

      {/* 牌桌区域 */}
      <div className="relative w-full max-w-[640px] aspect-[4/3] bg-gradient-to-br from-green-700 via-green-650 to-green-600 rounded-2xl border-4 border-amber-800 shadow-2xl overflow-hidden">
        {isLipaiDisplay && state.lipaiResult ? (
          <LipaiHandDisplay players={state.players} lipaiWinnerIndex={state.lipaiResult.playerIndex} dealerIndex={state.dealerIndex} lipaiResult={state.lipaiResult} uiMode={uiMode} />
        ) : (
          <>
            <div className="absolute top-1 left-1/2 -translate-x-1/2 z-10">
              <PlayerArea
                playerIndex={(viewSeatIndex + 2) % 4}
                name={state.players[(viewSeatIndex + 2) % 4].name}
                score={state.players[(viewSeatIndex + 2) % 4].score}
                isActive={state.currentPlayerIndex === (viewSeatIndex + 2) % 4}
                isDealer={state.dealerIndex === (viewSeatIndex + 2) % 4}
                trickPlay={state.trickPlays.find(tp => tp.playerIndex === (viewSeatIndex + 2) % 4) ?? null}
                position={2}
                isHost={(viewSeatIndex + 2) % 4 === hostSeatIndex}
                uiMode={uiMode}
              />
            </div>
            <div className="absolute left-1 top-1/2 -translate-y-1/2 z-10">
              <PlayerArea
                playerIndex={(viewSeatIndex + 1) % 4}
                name={state.players[(viewSeatIndex + 1) % 4].name}
                score={state.players[(viewSeatIndex + 1) % 4].score}
                isActive={state.currentPlayerIndex === (viewSeatIndex + 1) % 4}
                isDealer={state.dealerIndex === (viewSeatIndex + 1) % 4}
                trickPlay={state.trickPlays.find(tp => tp.playerIndex === (viewSeatIndex + 1) % 4) ?? null}
                position={1}
                isHost={(viewSeatIndex + 1) % 4 === hostSeatIndex}
                uiMode={uiMode}
              />
            </div>
            <div className="absolute right-1 top-1/2 -translate-y-1/2 z-10">
              <PlayerArea
                playerIndex={(viewSeatIndex + 3) % 4}
                name={state.players[(viewSeatIndex + 3) % 4].name}
                score={state.players[(viewSeatIndex + 3) % 4].score}
                isActive={state.currentPlayerIndex === (viewSeatIndex + 3) % 4}
                isDealer={state.dealerIndex === (viewSeatIndex + 3) % 4}
                trickPlay={state.trickPlays.find(tp => tp.playerIndex === (viewSeatIndex + 3) % 4) ?? null}
                position={3}
                isHost={(viewSeatIndex + 3) % 4 === hostSeatIndex}
                uiMode={uiMode}
              />
            </div>
          </>
        )}

        {/* 中央信息（非例牌时显示） */}
        {!isLipaiDisplay && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="flex flex-col items-center gap-1.5 pointer-events-auto">
              {state.isDecisiveRound && (
                <span className="bg-red-500 text-white px-2 py-0.5 rounded text-[11px] font-bold animate-pulse">决胜轮!</span>
              )}
              {state.chainType !== 'none' && state.chainState !== 'broken' && (
                <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${state.chainState === 'active' ? 'bg-yellow-500 text-black' : state.chainState === 'ended' ? 'bg-orange-500 text-white' : 'bg-yellow-800 text-yellow-200'}`}>
                  {getChainTypeName(state.chainType)}
                  {state.chainState === 'notOpened' && '(待触发)'}
                  {state.chainState === 'active' && ` · ${state.suppressionCount}压`}
                  {state.chainState === 'ended' && ' · 已结束'}
                </span>
              )}
              <div className="text-[13px] text-amber-200 font-semibold text-center bg-black/40 px-4 py-1.5 rounded-lg max-w-[280px]">
                {state.message}
              </div>
            </div>
          </div>
        )}

        {!isLipaiDisplay && (
          <div className="absolute bottom-1 left-1/2 -translate-x-1/2 z-10">
            <PlayerArea
              playerIndex={viewSeatIndex}
              name={state.players[viewSeatIndex].name}
              score={state.players[viewSeatIndex].score}
              isActive={state.currentPlayerIndex === viewSeatIndex}
              isDealer={state.dealerIndex === viewSeatIndex}
              trickPlay={state.trickPlays.find(tp => tp.playerIndex === viewSeatIndex) ?? null}
              position={0}
              isHost={viewSeatIndex === hostSeatIndex}
              uiMode={uiMode}
            />
          </div>
        )}
      </div>

      {/* 手牌区域 - 观战模式不显示 */}
      {!spectatorMode && (
        <div className="mt-2 w-full max-w-[640px] flex justify-center relative">
          <div className="flex flex-nowrap justify-center gap-px">
            {humanPlayer.hand.map(card => {
              const isSelected = selectedIds.has(card.id);
              const isTall = uiMode === 'traditional';
              return (
                <button
                  key={card.id}
                  onClick={() => toggleCard(card.id)}
                  disabled={!isHumanTurn}
                  className={`
                    ${isTall ? 'w-[34px] h-[76px]' : 'w-[34px] h-[52px]'} rounded bg-black border
                    shadow transition-all duration-150 select-none shrink-0 p-0 overflow-hidden
                    ${isSelected ? 'border-yellow-400 -translate-y-2 ring-2 ring-yellow-400' : 'border-gray-700'}
                    ${!isHumanTurn || isLipaiDisplay ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer hover:shadow-lg active:scale-95'}
                  `}
                >
                  <CardDisplay card={card} uiMode={uiMode} />
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 操作按钮 */}
      <div className="mt-3 flex flex-col items-center gap-2 min-h-[80px]">
        {state.phase === 'idle' && (
          <div className="flex gap-3">
            {networkMode === 'client' ? (
              mySeatIndex >= 0 && mySeatIndex === hostSeatIndex ? (
                <button onClick={startGame} className="px-8 py-3 bg-amber-500 hover:bg-amber-600 text-white font-bold rounded-xl shadow-lg text-lg transition-all hover:scale-105 active:scale-95">
                  开始游戏
                </button>
              ) : (
                <p className="text-sm text-amber-300 animate-pulse">等待房主开始游戏…</p>
              )
            ) : (
              <button onClick={startGame} className="px-8 py-3 bg-amber-500 hover:bg-amber-600 text-white font-bold rounded-xl shadow-lg text-lg transition-all hover:scale-105 active:scale-95">
                开始游戏
              </button>
            )}
          </div>
        )}

        {isHumanTurn && state.phase === 'leading' && (
          <div className="flex flex-col items-center gap-1.5">
            <p className="text-sm text-green-200">选择1~4张牌领出</p>
            <button onClick={confirmPlay} disabled={selectedIds.size === 0} className="px-6 py-2 bg-amber-500 hover:bg-amber-600 disabled:bg-gray-500 disabled:opacity-50 text-white font-bold rounded-lg shadow transition-all">
              出牌 ({selectedIds.size}张)
            </button>
          </div>
        )}

        {isHumanTurn && state.phase === 'following' && (
          <div className="flex flex-col items-center gap-1.5">
            {isZeroScoreLocked ? (
              <p className="text-sm text-red-300 font-bold animate-pulse">零分锁死！自动垫牌中…</p>
            ) : (
              <>
                <p className="text-sm text-green-200">
                  需要{leadCardCount}张({leadBlackCount}文{leadRedCount}武)
                  {canBeatCurrent ? ' · 你可以压牌' : ' · 无法压牌，只能垫牌'}
                </p>
                <div className="flex gap-3">
                  {canBeatCurrent && (
                    <button onClick={confirmPlay} disabled={selectedIds.size !== leadCardCount} className="px-5 py-2 bg-amber-500 hover:bg-amber-600 disabled:bg-gray-500 disabled:opacity-50 text-white font-bold rounded-lg shadow transition-all">
                      出牌 ({selectedIds.size}/{leadCardCount}张)
                    </button>
                  )}
                  <button onClick={confirmFold} disabled={selectedIds.size !== leadCardCount} className="px-5 py-2 bg-gray-600 hover:bg-gray-700 disabled:bg-gray-500 disabled:opacity-50 text-white font-bold rounded-lg shadow transition-all">
                    垫牌 ({selectedIds.size}/{leadCardCount}张)
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* v2.15: 观战者（局中无法上桌）不显示下一局按钮 */}
        {state.phase === 'game_over' && !spectatorMode && (
          <div className="flex flex-col items-center gap-2">
            <button
              onClick={nextRound}
              disabled={networkMode !== 'offline' && isConfirmed}
              className={`px-6 py-2 font-bold rounded-lg shadow transition-all ${
                networkMode !== 'offline' && isConfirmed
                  ? 'bg-gray-500 text-gray-300 cursor-not-allowed'
                  : 'bg-amber-500 hover:bg-amber-600 text-white'
              }`}
            >
              {networkMode !== 'offline' && isConfirmed ? '等待其他玩家确认...' : '下一局'}
            </button>
          </div>
        )}

        {state.phase === 'lipai' && (
          <p className="text-sm text-red-300 font-bold animate-pulse">例牌天胡！亮牌中…</p>
        )}

        {/* v2.15: 观战者不显示此提示 */}
        {state.phase === 'game_over' && state.lipaiResult && !spectatorMode && (
          <p className="text-sm text-red-300 font-bold">例牌天胡！点击「下一局」继续</p>
        )}

        {state.phase === 'trick_end' && (
          <p className="text-sm text-amber-200 animate-pulse">准备下一回合…</p>
        )}
      </div>

      {/* 结算面板 */}
      {state.phase === 'game_over' && state.lipaiResult && (
        <LipaiSettlement lipaiResult={state.lipaiResult} players={state.players.map(p => ({ name: p.name }))} dealerIndex={state.dealerIndex} liPaiMultiplier={state.liPaiMultiplier} dealerStreak={state.dealerStreak} chiQianMultiplier={state.chiQianMultiplier} />
      )}

      {state.phase === 'game_over' && !state.lipaiResult && decisiveDetails && (
        <ScoreSettlement
          scores={decisiveDetails}
          players={state.players.map(p => ({ name: p.name, score: p.score }))}
          winnerIndex={state.decisiveRoundWinner}
          cumulativeScores={cumScores}
          deltas={decisiveDeltas ?? [0, 0, 0, 0]}
          roundBonusTotal={state.roundBonusTotal}
          roundBonusLog={state.roundBonusLog}
          chainType={state.chainType}
          suppressionCount={state.suppressionCount}
          dealerIndex={state.dealerIndex}
        />
      )}


    </div>
  );
}
