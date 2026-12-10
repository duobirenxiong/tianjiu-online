"use strict";
// 天九扑克牌 - 游戏逻辑模块
// Teen Nine Card Game - Game Logic
Object.defineProperty(exports, "__esModule", { value: true });
exports.CARD_SCORES = exports.LIPAI_TYPES = exports.CARD_BAOMU = exports.CARD_BAOMU_POKER = exports.CARD_HANZI_HANT = exports.UI_MODE_LABELS = exports.CARD_HANZI = exports.RANK_DISPLAY = exports.SUIT_SYMBOLS = exports.DANA_CHAIN_ORDER = exports.WENZUN_CHAIN_ORDER = exports.BLACK_RANKS = exports.RANK_VALUES = void 0;
exports.createPlay = createPlay;
exports.canOpenChain = canOpenChain;
exports.canBeat = canBeat;
exports.canPlayCards = canPlayCards;
exports.findValidPlays = findValidPlays;
exports.combinations = combinations;
exports.createInitialState = createInitialState;
exports.startRound = startRound;
exports.removeCards = removeCards;
exports.buildGameContext = buildGameContext;
exports.selectDiscardCards = selectDiscardCards;
exports.aiSelectLeadCards = aiSelectLeadCards;
exports.aiSelectFollowCards = aiSelectFollowCards;
exports.handleLeadPlay = handleLeadPlay;
exports.handleFollowPlay = handleFollowPlay;
exports.handleFold = handleFold;
exports.resolveTrick = resolveTrick;
exports.calculateDecisiveScores = calculateDecisiveScores;
exports.calculateDecisiveTotalScores = calculateDecisiveTotalScores;
exports.describePlay = describePlay;
exports.getChainTypeName = getChainTypeName;
exports.validatePlay = validatePlay;
exports.calculateNextDealer = calculateNextDealer;
// ========== 常量定义 ==========
/** 牌面点数值 */
exports.RANK_VALUES = {
    K: 13, Q: 12, J: 11, '10': 10, 9: 9, 8: 8,
    7: 7, 6: 6, 5: 5, 4: 4, 3: 3, 2: 2, A: 1,
};
/** 黑牌点数（无10/8） */
exports.BLACK_RANKS = ['K', 'Q', 'J', '9', '7', '6', '5', '4', '3', '2', 'A'];
/** 文尊链升级顺序 */
exports.WENZUN_CHAIN_ORDER = ['A', '2', '3', '4', '5', '6', '7', '9', 'J', 'Q', 'K'];
/** 铜锤链升级顺序 */
exports.DANA_CHAIN_ORDER = ['A', '2', '3', '4', '5', '6', '7', '9', 'J', 'Q', 'K'];
/** 花色符号 */
exports.SUIT_SYMBOLS = {
    spade: '♠', club: '♣', heart: '♥', diamond: '♦',
};
/** 点数显示 */
exports.RANK_DISPLAY = {
    K: 'K', Q: 'Q', J: 'J', '10': '10', 9: '9', 8: '8',
    7: '7', 6: '6', 5: '5', 4: '4', 3: '3', 2: '2', A: 'A',
};
/** 牌面汉字映射（按 card.id 索引，简体） */
exports.CARD_HANZI = {
    // 文牌（黑牌，22张）—— 白字
    'spade-K': '天', 'club-K': '天',
    'spade-Q': '地', 'club-Q': '地',
    'spade-J': '人', 'club-J': '人',
    'spade-9': '和', 'club-9': '和',
    'spade-7': '梅', 'club-7': '梅',
    'spade-6': '长', 'club-6': '长',
    'spade-5': '板', 'club-5': '板',
    'spade-4': '虎', 'club-4': '虎',
    'spade-3': '红', 'club-3': '红',
    'spade-2': '脚', 'club-2': '脚',
    'spade-A': '文', 'club-A': '尊',
    // 武牌（红牌，10张）—— 红字
    'diamond-K': '九', 'heart-K': '九',
    'diamond-Q': '八', 'heart-Q': '八',
    'diamond-J': '七', 'heart-J': '七',
    'diamond-10': '武',
    'diamond-9': '五', 'heart-9': '五',
    'heart-8': '尊',
};
/** UI模式显示名 */
exports.UI_MODE_LABELS = {
    traditional: '传统版',
    hant: '繁体版',
    hans: '简体版',
    poker: '扑克版',
};
/** 牌面汉字映射（按 card.id 索引，繁体） */
exports.CARD_HANZI_HANT = {
    // 文牌（黑牌，22张）—— 白字
    'spade-K': '天', 'club-K': '天',
    'spade-Q': '地', 'club-Q': '地',
    'spade-J': '人', 'club-J': '人',
    'spade-9': '鵝', 'club-9': '鵝',
    'spade-7': '梅', 'club-7': '梅',
    'spade-6': '衫', 'club-6': '衫',
    'spade-5': '凳', 'club-5': '凳',
    'spade-4': '虎', 'club-4': '虎',
    'spade-3': '屏', 'club-3': '屏',
    'spade-2': '腳', 'club-2': '腳',
    'spade-A': '錘', 'club-A': '錘',
    // 武牌（红牌，10张）—— 红字
    'diamond-K': '九', 'heart-K': '九',
    'diamond-Q': '八', 'heart-Q': '八',
    'diamond-J': '七', 'heart-J': '七',
    'diamond-10': '六',
    'diamond-9': '五', 'heart-9': '五',
    'heart-8': '三',
};
/** 扑克版报幕名映射（花色+点数格式） */
exports.CARD_BAOMU_POKER = {
    'spade-K': '♠K', 'club-K': '♣K',
    'spade-Q': '♠Q', 'club-Q': '♣Q',
    'spade-J': '♠J', 'club-J': '♣J',
    'spade-9': '♠9', 'club-9': '♣9',
    'spade-7': '♠7', 'club-7': '♣7',
    'spade-6': '♠6', 'club-6': '♣6',
    'spade-5': '♠5', 'club-5': '♣5',
    'spade-4': '♠4', 'club-4': '♣4',
    'spade-3': '♠3', 'club-3': '♣3',
    'spade-2': '♠2', 'club-2': '♣2',
    'spade-A': '♠A', 'club-A': '♣A',
    'diamond-K': '♦K', 'heart-K': '♥K',
    'diamond-Q': '♦Q', 'heart-Q': '♥Q',
    'diamond-J': '♦J', 'heart-J': '♥J',
    'diamond-10': '♦10',
    'diamond-9': '♦9', 'heart-9': '♥9',
    'heart-8': '♥8',
};
/** 报幕名映射（按 card.id 索引，简体全称） */
exports.CARD_BAOMU = {
    'spade-K': '天', 'club-K': '天',
    'spade-Q': '地', 'club-Q': '地',
    'spade-J': '人', 'club-J': '人',
    'spade-9': '和', 'club-9': '和',
    'spade-7': '梅花', 'club-7': '梅花',
    'spade-6': '长三', 'club-6': '长三',
    'spade-5': '板凳', 'club-5': '板凳',
    'spade-4': '虎头', 'club-4': '虎头',
    'spade-3': '红头十', 'club-3': '红头十',
    'spade-2': '高脚七', 'club-2': '高脚七',
    'spade-A': '红椎六', 'club-A': '红椎六',
    'diamond-K': '红九', 'heart-K': '白九',
    'diamond-Q': '平八', 'heart-Q': '斜八',
    'diamond-J': '白七', 'heart-J': '红七',
    'diamond-10': '大头六',
    'diamond-9': '白五', 'heart-9': '红五',
    'heart-8': '三鸡',
};
/** 例牌类型定义（基础分已除以32，去掉最常见三种：六合武将、满江红、五子登科） */
exports.LIPAI_TYPES = [
    { name: '四大集结', multiplier: 64, animationLevel: 2, probability: 1 / 0xa07f1c },
    { name: '八武神', multiplier: 64, animationLevel: 2, probability: 1 / 0xa07f1c },
    { name: '双喜临门', multiplier: 32, animationLevel: 2, probability: 66e-7 },
    { name: '寒门贵子', multiplier: 32, animationLevel: 2, probability: 94e-7 },
    { name: '八方武将', multiplier: 16, animationLevel: 1, probability: 45e-6 },
    { name: '八门文武', multiplier: 8, animationLevel: 1, probability: 22e-5 },
    { name: '四对子', multiplier: 4, animationLevel: 1, probability: 0.0013 },
    { name: '素一色', multiplier: 4, animationLevel: 1, probability: 0.0012 },
    { name: '七星武将', multiplier: 2, animationLevel: 0, probability: 0.0025 },
    { name: '五红会', multiplier: 2, animationLevel: 0, probability: 0.0028 },
    { name: '六子登科', multiplier: 2, animationLevel: 0, probability: 0.0035 },
    { name: '一顶红', multiplier: 1, animationLevel: 0, probability: 0.0011 },
    { name: '双尊会', multiplier: 1, animationLevel: 0, probability: 0.0019 },
];
/** 各牌分值 */
exports.CARD_SCORES = {
    'spade-K': 6, 'club-K': 6,
    'spade-Q': 2, 'club-Q': 2,
    'spade-J': 8, 'club-J': 8,
    'spade-9': 1, 'club-9': 1,
    'spade-7': 0, 'club-7': 0,
    'spade-6': 0, 'club-6': 0,
    'spade-5': 0, 'club-5': 0,
    'spade-4': 0, 'club-4': 0,
    'spade-3': 4, 'club-3': 4,
    'spade-2': 1, 'club-2': 1,
    'spade-A': 1, 'club-A': 1,
    'diamond-K': 4, 'heart-K': 0,
    'diamond-Q': 0, 'heart-Q': 0,
    'diamond-J': 0, 'heart-J': 4,
    'diamond-10': 4,
    'diamond-9': 0, 'heart-9': 5,
    'heart-8': 1,
};
// ========== 牌型创建与验证 ==========
/** 从一组牌创建出牌组合，验证合法性 */
function createPlay(cards) {
    if (cards.length === 0)
        return null;
    const cardCount = cards.length;
    const blackCount = cards.filter(c => c.color === 'black').length;
    const redCount = cards.filter(c => c.color === 'red').length;
    // 文至尊：两张黑色A（♠A + ♣A）
    if (cardCount === 2
        && cards.every(c => c.rank === 'A' && c.color === 'black')
        && cards.some(c => c.suit === 'spade')
        && cards.some(c => c.suit === 'club')) {
        return {
            cards, cardCount: 2, blackCount: 2, redCount: 0,
            rank: 'A', isWenZun: true, isWuZun: false, isSiDaHe: false,
        };
    }
    // 武至尊：♦10 + ♥8
    if (cardCount === 2
        && cards.some(c => c.id === 'diamond-10')
        && cards.some(c => c.id === 'heart-8')) {
        return {
            cards, cardCount: 2, blackCount: 0, redCount: 2,
            rank: null, isWenZun: false, isWuZun: true, isSiDaHe: false,
        };
    }
    // 单牌
    if (cardCount === 1) {
        return {
            cards, cardCount: 1, blackCount, redCount,
            rank: cards[0].rank, isWenZun: false, isWuZun: false, isSiDaHe: false,
        };
    }
    // 多张牌必须同点数
    if (new Set(cards.map(c => c.rank)).size !== 1)
        return null;
    const rank = cards[0].rank;
    const isHighRank = ['K', 'Q', 'J', '9'].includes(rank);
    // 非高牌不能混色，且2张时必须纯黑或纯红
    if ((!isHighRank && blackCount > 0 && redCount > 0)
        || (!isHighRank && cardCount === 2 && blackCount !== 2 && redCount !== 2)) {
        return null;
    }
    // 不能有重复的牌
    if (new Set(cards.map(c => c.id)).size !== cardCount)
        return null;
    return {
        cards, cardCount, blackCount, redCount, rank,
        isWenZun: false, isWuZun: false,
        isSiDaHe: cardCount === 4 && isHighRank && blackCount === 2 && redCount === 2,
    };
}
/** 判断出牌是否能触发链条开启 */
function canOpenChain(chainType, play) {
    switch (chainType) {
        case 'danA':
            return play.cardCount === 1 && play.rank === '2' && play.blackCount === 1;
        case 'hong8':
            return play.cardCount === 1 && play.rank === '10' && play.redCount === 1;
        default:
            return false;
    }
}
/** 判断新出牌是否能压过当前最大牌 */
function canBeat(newPlay, bestPlay, chainType, chainState, chainRank, isDecisiveRound = false) {
    // 链条激活状态下，按链规则压牌
    if (chainState === 'active' && chainType !== 'none') {
        switch (chainType) {
            case 'wenZun': {
                if (newPlay.cardCount !== 2 || newPlay.blackCount !== 2 || newPlay.redCount !== 0 || !chainRank)
                    return false;
                const idx = exports.WENZUN_CHAIN_ORDER.indexOf(chainRank);
                if (idx === -1 || idx >= exports.WENZUN_CHAIN_ORDER.length - 1)
                    return false;
                const nextRank = exports.WENZUN_CHAIN_ORDER[idx + 1];
                return newPlay.rank === nextRank;
            }
            case 'siDaHe':
                if (!newPlay.isSiDaHe || !chainRank || !newPlay.rank)
                    return false;
                return exports.RANK_VALUES[newPlay.rank] > exports.RANK_VALUES[chainRank];
            case 'danA': {
                if (newPlay.cardCount !== 1 || newPlay.blackCount !== 1 || !chainRank)
                    return false;
                const idx = exports.DANA_CHAIN_ORDER.indexOf(chainRank);
                if (idx === -1 || idx >= exports.DANA_CHAIN_ORDER.length - 1)
                    return false;
                const nextRank = exports.DANA_CHAIN_ORDER[idx + 1];
                return newPlay.rank === nextRank;
            }
            default:
                return false;
        }
    }
    // 决胜轮铜锤链/丁三链未开启或已断裂时：同色牌都可压（点数大于当前最大牌）
    // 这是决胜轮A领出/8领出的基本出牌规则，链只影响计分
    // 铜锤链：A领出 → 任何黑牌可压（2压A开链，其他黑牌压断链但可出）
    // 丁三链：8领出 → 任何红牌可压（10压8开链，其他红牌压断链但可出）
    if (isDecisiveRound && (chainType === 'danA' || chainType === 'hong8')
        && (chainState === 'notOpened' || chainState === 'broken')) {
        if (chainType === 'danA') {
            if (newPlay.cardCount !== 1 || newPlay.blackCount !== 1 || newPlay.redCount !== 0)
                return false;
            return newPlay.rank !== null && bestPlay.rank !== null && exports.RANK_VALUES[newPlay.rank] > exports.RANK_VALUES[bestPlay.rank];
        }
        if (chainType === 'hong8') {
            if (newPlay.cardCount !== 1 || newPlay.redCount !== 1 || newPlay.blackCount !== 0)
                return false;
            return newPlay.rank !== null && bestPlay.rank !== null && exports.RANK_VALUES[newPlay.rank] > exports.RANK_VALUES[bestPlay.rank];
        }
    }
    // 普通压牌规则
    return chainState !== 'ended'
        && !bestPlay.isWuZun
        && newPlay.cardCount === bestPlay.cardCount
        && newPlay.blackCount === bestPlay.blackCount
        && newPlay.redCount === bestPlay.redCount
        && (bestPlay.isWenZun
            ? newPlay.rank === '2' && newPlay.blackCount === 2 && newPlay.redCount === 0
            : newPlay.rank !== null && bestPlay.rank !== null && exports.RANK_VALUES[newPlay.rank] > exports.RANK_VALUES[bestPlay.rank]);
}
/** 判断手牌中是否有可出的牌 */
function canPlayCards(hand, bestPlay, chainType, chainState, chainRank, playerScore, isDecisiveRound) {
    if (isDecisiveRound && playerScore === 0)
        return false;
    return findValidPlays(hand, bestPlay, chainType, chainState, chainRank, playerScore, isDecisiveRound).length > 0;
}
/** 查找所有合法出牌组合 */
function findValidPlays(hand, bestPlay, chainType, chainState, chainRank, playerScore, isDecisiveRound) {
    // 决胜轮零分锁死，不能出牌
    if (isDecisiveRound && playerScore === 0)
        return [];
    const results = [];
    // 决胜轮铜锤链/丁三链未开启或已断裂时：搜同色单牌
    // 铜锤链：A领出 → 搜手牌中所有单黑牌（点数大于当前最大牌）
    // 丁三链：8领出 → 搜手牌中所有单红牌（点数大于当前最大牌）
    if (isDecisiveRound && (chainType === 'danA' || chainType === 'hong8')
        && (chainState === 'notOpened' || chainState === 'broken')) {
        if (chainType === 'danA') {
            const blackCards = hand.filter(c => c.color === 'black');
            for (const card of blackCards) {
                const play = createPlay([card]);
                if (play && canBeat(play, bestPlay, chainType, chainState, chainRank, isDecisiveRound)) {
                    results.push(play);
                }
            }
        }
        else {
            const redCards = hand.filter(c => c.color === 'red');
            for (const card of redCards) {
                const play = createPlay([card]);
                if (play && canBeat(play, bestPlay, chainType, chainState, chainRank, isDecisiveRound)) {
                    results.push(play);
                }
            }
        }
    }
    else {
        // 普通逻辑：按黑红组合搜索
        const blackCards = hand.filter(c => c.color === 'black');
        const redCards = hand.filter(c => c.color === 'red');
        const blackCombos = combinations(blackCards, bestPlay.blackCount);
        const redCombos = combinations(redCards, bestPlay.redCount);
        for (const bc of blackCombos) {
            for (const rc of redCombos) {
                const play = createPlay([...bc, ...rc]);
                if (play && canBeat(play, bestPlay, chainType, chainState, chainRank, isDecisiveRound)) {
                    results.push(play);
                }
            }
        }
    }
    // 去重（同点数只保留一个）
    const seen = new Set();
    return results.filter(p => {
        const key = p.rank ?? (p.isWuZun ? 'wuzun' : 'unknown');
        if (seen.has(key))
            return false;
        seen.add(key);
        return true;
    });
}
/** 生成组合 C(n,k) */
function combinations(arr, k) {
    if (k === 0)
        return [[]];
    if (arr.length < k)
        return [];
    const result = [];
    function helper(start, current) {
        if (current.length === k) {
            result.push([...current]);
            return;
        }
        for (let i = start; i < arr.length; i++) {
            current.push(arr[i]);
            helper(i + 1, current);
            current.pop();
        }
    }
    helper(0, []);
    return result;
}
// ========== 游戏状态管理 ==========
/** 创建初始游戏状态 */
function createInitialState() {
    return {
        phase: 'idle',
        players: [
            { hand: [], score: 0, isHuman: true, name: '自己', wonCards: [] },
            { hand: [], score: 0, isHuman: false, name: '小明', wonCards: [] },
            { hand: [], score: 0, isHuman: false, name: '小丽', wonCards: [] },
            { hand: [], score: 0, isHuman: false, name: '小刚', wonCards: [] },
        ],
        currentPlayerIndex: 0,
        dealerIndex: 0,
        dealerStreak: 1,
        trickNumber: 0,
        leadPlay: null,
        currentBestPlay: null,
        trickPlays: [],
        chainType: 'none',
        chainState: 'notOpened',
        chainRank: null,
        suppressionCount: 0,
        isDecisiveRound: false,
        decisiveRoundWinner: -1,
        message: '点击"开始游戏"',
        roundNumber: 1,
        winnerScoreBeforeDecisive: 0,
        lastTrickWinnerIndex: -1,
        cumulativeScores: [0, 0, 0, 0],
        lastTrickBonus: [0, 0, 0, 0],
        roundBonusTotal: [0, 0, 0, 0],
        roundBonusLog: [],
        wenZunAppeared: false,
        playedCards: [],
        chainOpenCount: [0, 0, 0, 0],
        totalDecisiveRounds: 0,
        decisiveParticipation: [0, 0, 0, 0],
        lipaiResult: null,
        chiQianMultiplier: 1,
        liPaiMultiplier: 1,
    };
}
/** Fisher-Yates 洗牌（3轮增强随机） */
function shuffleCards(cards) {
    const result = [...cards];
    for (let round = 0; round < 3; round++) {
        for (let i = result.length - 1; i > 0; i--) {
            let j;
            if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
                const buf = new Uint32Array(1);
                crypto.getRandomValues(buf);
                j = buf[0] % (i + 1);
            }
            else {
                j = Math.floor(Math.random() * (i + 1));
            }
            [result[i], result[j]] = [result[j], result[i]];
        }
    }
    return result;
}
/** 生成32张天九牌 */
function createDeck() {
    const deck = [];
    // 黑牌22张（♠♣ K→A，无10/8）
    for (const rank of exports.BLACK_RANKS) {
        deck.push({ id: `spade-${rank}`, suit: 'spade', rank, color: 'black' });
        deck.push({ id: `club-${rank}`, suit: 'club', rank, color: 'black' });
    }
    // 红牌10张（♥♦ K/Q/J/9 + ♦10 + ♥8）
    for (const rank of ['K', 'Q', 'J', '9']) {
        deck.push({ id: `heart-${rank}`, suit: 'heart', rank, color: 'red' });
        deck.push({ id: `diamond-${rank}`, suit: 'diamond', rank, color: 'red' });
    }
    deck.push({ id: 'diamond-10', suit: 'diamond', rank: '10', color: 'red' });
    deck.push({ id: 'heart-8', suit: 'heart', rank: '8', color: 'red' });
    return deck;
}
/** 检测例牌（天胡） */
function detectLipai(hand) {
    if (hand.length !== 8)
        return null;
    const idSet = new Set(hand.map(c => c.id));
    const hasBoth = (a, b) => idSet.has(a) && idSet.has(b);
    const redCards = hand.filter(c => c.color === 'red');
    const blackCards = hand.filter(c => c.color === 'black');
    const redCount = redCards.length;
    const blackCount = blackCards.length;
    const totalScore = hand.reduce((sum, c) => sum + (exports.CARD_SCORES[c.id] ?? 0), 0);
    const hasZeroCard = hand.some(c => (exports.CARD_SCORES[c.id] ?? 0) === 0);
    // 统计黑/红各点数的张数
    const blackRankCount = {};
    const redRankCount = {};
    for (const c of hand) {
        if (c.color === 'black')
            blackRankCount[c.rank] = (blackRankCount[c.rank] || 0) + 1;
        else
            redRankCount[c.rank] = (redRankCount[c.rank] || 0) + 1;
    }
    // 对子数
    let pairCount = 0;
    for (const rank of Object.keys(blackRankCount)) {
        if (blackRankCount[rank] === 2)
            pairCount++;
    }
    for (const rank of Object.keys(redRankCount)) {
        if (redRankCount[rank] === 2)
            pairCount++;
    }
    const redRanks = new Set(redCards.map(c => c.rank));
    // 四大集结：♠♣KQJ9全部黑牌
    if (hasBoth('spade-K', 'club-K') && hasBoth('spade-Q', 'club-Q')
        && hasBoth('spade-J', 'club-J') && hasBoth('spade-9', 'club-9')) {
        return exports.LIPAI_TYPES[0];
    }
    // 八武神：♥♦KQJ9全部红牌
    if (hasBoth('heart-K', 'diamond-K') && hasBoth('heart-Q', 'diamond-Q')
        && hasBoth('heart-J', 'diamond-J') && hasBoth('heart-9', 'diamond-9')) {
        return exports.LIPAI_TYPES[1];
    }
    // 双喜临门：K/Q/J/9中有2个同时有黑白对
    {
        let count = 0;
        for (const rank of ['K', 'Q', 'J', '9']) {
            if (blackRankCount[rank] === 2 && redRankCount[rank] === 2)
                count++;
        }
        if (count === 2)
            return exports.LIPAI_TYPES[2];
    }
    // 寒门贵子：9张低分牌中至少8张
    {
        const lowCards = new Set([
            'spade-3', 'club-3', 'spade-2', 'club-2',
            'spade-A', 'club-A', 'diamond-9', 'heart-9', 'heart-8',
        ]);
        let count = 0;
        for (const id of idSet) {
            if (lowCards.has(id))
                count++;
        }
        if (count >= 8)
            return exports.LIPAI_TYPES[3];
    }
    // 八方武将：8张红牌
    if (redCount === 8)
        return exports.LIPAI_TYPES[4];
    // 八门文武：4黑4红，各有KQJ9各1张
    if (blackCount === 4 && redCount === 4
        && blackRankCount['K'] === 1 && blackRankCount['Q'] === 1
        && blackRankCount['J'] === 1 && blackRankCount['9'] === 1
        && redRankCount['K'] === 1 && redRankCount['Q'] === 1
        && redRankCount['J'] === 1 && redRankCount['9'] === 1) {
        return exports.LIPAI_TYPES[5];
    }
    // 四对子：4个对子
    if (pairCount === 4)
        return exports.LIPAI_TYPES[6];
    // 素一色：所有牌0分
    if (totalScore === 0)
        return exports.LIPAI_TYPES[7];
    // 七星武将：7张红牌
    if (redCount === 7)
        return exports.LIPAI_TYPES[8];
    // 五红会：♠♣QJ + ♥9
    if (hasBoth('spade-Q', 'club-Q') && hasBoth('spade-J', 'club-J') && idSet.has('heart-9')) {
        return exports.LIPAI_TYPES[9];
    }
    // 六子登科：6张红牌，6种不同点数含KQJ9/10/8
    if (redCount === 6 && redRanks.size === 6
        && redRanks.has('K') && redRanks.has('Q') && redRanks.has('J')
        && redRanks.has('9') && redRanks.has('10') && redRanks.has('8')) {
        return exports.LIPAI_TYPES[10];
    }
    // 一顶红：总分1
    if (totalScore === 1)
        return exports.LIPAI_TYPES[11];
    // 双尊会：♠♣A + ♦10 + ♥8
    if (hasBoth('spade-A', 'club-A') && idSet.has('diamond-10') && idSet.has('heart-8')) {
        return exports.LIPAI_TYPES[12];
    }
    return null;
}
/** 计算例牌得分（例牌基础分×例牌倍率，和庄家间乘庄家倍率，闲家间不乘；例牌=8栋，必然吃钳） */
function calculateLipaiScores(winnerIndex, lipaiBaseScore, liPaiMultiplier, dealerIndex, dealerStreak, chiQianMultiplier) {
    const dealerMultiplier = Math.pow(2, dealerStreak);
    const chiQianPerLoser = 1 * chiQianMultiplier;
    const scores = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
        if (i === winnerIndex)
            continue;
        // 例牌分 = 例牌基础分 × 例牌倍率（涉及庄家再乘庄家倍率）
        const lipaiAmount = (winnerIndex === dealerIndex || i === dealerIndex)
            ? lipaiBaseScore * liPaiMultiplier * dealerMultiplier
            : lipaiBaseScore * liPaiMultiplier;
        // 吃钳钱（例牌=8栋，必然吃钳，包赔不含吃钳）
        const totalPay = lipaiAmount + chiQianPerLoser;
        scores[i] -= totalPay;
        scores[winnerIndex] += totalPay;
    }
    return scores;
}
/** 开始新一轮（发牌） */
function startRound(state) {
    const deck = shuffleCards(createDeck());
    const hands = [[], [], [], []];
    for (let i = 0; i < 32; i++) {
        hands[i % 4].push(deck[i]);
    }
    // 排序：先黑后红，同色按点数降序；同rank同色时spade在club前（确保「文」排「尊」前面）
    const suitOrder = { spade: 0, club: 1, heart: 0, diamond: 1 };
    for (const hand of hands) {
        hand.sort((a, b) => a.color !== b.color ? (a.color === 'black' ? -1 : 1)
            : exports.RANK_VALUES[b.rank] !== exports.RANK_VALUES[a.rank] ? exports.RANK_VALUES[b.rank] - exports.RANK_VALUES[a.rank]
                : suitOrder[a.suit] - suitOrder[b.suit]);
    }
    const players = state.players.map((p, i) => ({
        ...p, hand: hands[i], score: 0, wonCards: [],
    }));
    // 座位优先级（庄家=0，逆时针递增）
    const seatPriority = (idx) => idx === state.dealerIndex ? 0
        : idx === (state.dealerIndex + 3) % 4 ? 1
            : idx === (state.dealerIndex + 2) % 4 ? 2 : 3;
    // 检测例牌
    let bestLipai = null;
    for (let i = 0; i < 4; i++) {
        const lipai = detectLipai(hands[i]);
        if (lipai) {
            const seat = seatPriority(i);
            if (!bestLipai || lipai.probability < bestLipai.lipai.probability
                || (lipai.probability === bestLipai.lipai.probability && seat < bestLipai.seat)) {
                bestLipai = { playerIndex: i, lipai, seat };
            }
        }
    }
    // 例牌天胡
    if (bestLipai) {
        const scores = calculateLipaiScores(bestLipai.playerIndex, bestLipai.lipai.multiplier, state.liPaiMultiplier, state.dealerIndex, state.dealerStreak, state.chiQianMultiplier);
        const lipaiResult = {
            playerIndex: bestLipai.playerIndex,
            lipai: bestLipai.lipai,
            scores,
        };
        return {
            ...state,
            phase: 'lipai',
            players,
            currentPlayerIndex: state.dealerIndex,
            trickNumber: 1,
            leadPlay: null,
            currentBestPlay: null,
            trickPlays: [],
            chainType: 'none',
            chainState: 'notOpened',
            chainRank: null,
            suppressionCount: 0,
            isDecisiveRound: false,
            decisiveRoundWinner: -1,
            message: `例牌天胡！${players[bestLipai.playerIndex].name}【${bestLipai.lipai.name}】${bestLipai.lipai.multiplier}×${state.liPaiMultiplier}倍`,
            winnerScoreBeforeDecisive: 0,
            lastTrickWinnerIndex: -1,
            cumulativeScores: state.cumulativeScores,
            lastTrickBonus: [0, 0, 0, 0],
            roundBonusTotal: [0, 0, 0, 0],
            roundBonusLog: [],
            wenZunAppeared: false,
            playedCards: [],
            chainOpenCount: state.chainOpenCount,
            totalDecisiveRounds: state.totalDecisiveRounds,
            decisiveParticipation: state.decisiveParticipation,
            lipaiResult,
            chiQianMultiplier: state.chiQianMultiplier,
            liPaiMultiplier: state.liPaiMultiplier,
        };
    }
    // 正常开局
    return {
        ...state,
        phase: 'leading',
        players,
        currentPlayerIndex: state.dealerIndex,
        trickNumber: 1,
        leadPlay: null,
        currentBestPlay: null,
        trickPlays: [],
        chainType: 'none',
        chainState: 'notOpened',
        chainRank: null,
        suppressionCount: 0,
        isDecisiveRound: false,
        decisiveRoundWinner: -1,
        message: `${players[state.dealerIndex].name}是庄家，先出牌`,
        winnerScoreBeforeDecisive: 0,
        lastTrickWinnerIndex: -1,
        cumulativeScores: state.cumulativeScores,
        lastTrickBonus: [0, 0, 0, 0],
        roundBonusTotal: [0, 0, 0, 0],
        roundBonusLog: [],
        wenZunAppeared: false,
        playedCards: [],
        chainOpenCount: state.chainOpenCount,
        totalDecisiveRounds: state.totalDecisiveRounds,
        decisiveParticipation: state.decisiveParticipation,
        lipaiResult: null,
        chiQianMultiplier: state.chiQianMultiplier,
        liPaiMultiplier: state.liPaiMultiplier,
    };
}
/** 从手牌中移除已出的牌 */
function removeCards(hand, played) {
    const playedIds = new Set(played.map(c => c.id));
    return hand.filter(c => !playedIds.has(c.id));
}
// ========== AI 上下文构建 ==========
/** 构建 AI 决策上下文 */
function buildGameContext(hand, playedCards, score, isDecisiveRound, wenZunAppeared, allScores, chainOpenCount, totalDecisiveRounds, decisiveParticipation, currentPlayerIndex) {
    const black2Played = playedCards.filter(c => c.rank === '2' && c.color === 'black').length;
    const red10Played = playedCards.filter(c => c.id === 'diamond-10').length;
    const red8Played = playedCards.filter(c => c.id === 'heart-8').length;
    const blackAPlayed = playedCards.filter(c => c.rank === 'A' && c.color === 'black').length;
    const black3Played = playedCards.filter(c => c.rank === '3' && c.color === 'black').length;
    const black4Played = playedCards.filter(c => c.rank === '4' && c.color === 'black').length;
    const hasBlack2 = hand.some(c => c.rank === '2' && c.color === 'black');
    const hasRed10 = hand.some(c => c.id === 'diamond-10');
    const hasRed8 = hand.some(c => c.id === 'heart-8');
    const hasBlackA = hand.some(c => c.rank === 'A' && c.color === 'black');
    const hasBlack3 = hand.some(c => c.rank === '3' && c.color === 'black');
    const hasBlack4 = hand.some(c => c.rank === '4' && c.color === 'black');
    // 手牌强度评估
    let handStrength = 0;
    handStrength += 0.12 * hand.filter(c => c.color === 'black' && ['K', 'Q', 'J'].includes(c.rank)).length;
    const rankCounts = {};
    for (const c of hand)
        rankCounts[c.rank] = (rankCounts[c.rank] || 0) + 1;
    handStrength += 0.08 * Object.values(rankCounts).filter(v => v >= 2).length;
    if (hand.filter(c => c.rank === 'A' && c.color === 'black').length === 2)
        handStrength += 0.3;
    if (hasRed10 && hasRed8)
        handStrength += 0.25;
    if (hasBlackA)
        handStrength += 0.1;
    handStrength += 0.06 * hand.filter(c => c.color === 'red' && ['K', 'Q', 'J', '9'].includes(c.rank)).length;
    handStrength = Math.min(1, handStrength);
    // 对手有分情况
    let opponentsWithScore = 0;
    let opponentChainThreat = 0.3;
    if (allScores && allScores.length === 4) {
        const scoredCount = allScores.filter(s => s >= 1).length;
        opponentsWithScore = score >= 1 ? Math.max(0, scoredCount - 1) : scoredCount;
        if (decisiveParticipation && totalDecisiveRounds && totalDecisiveRounds > 0) {
            let sum = 0;
            let count = 0;
            for (let i = 0; i < 4; i++) {
                if (allScores[i] >= 1) {
                    sum += decisiveParticipation[i] / totalDecisiveRounds;
                    count++;
                }
            }
            if (count > 0)
                opponentChainThreat = sum / count;
        }
    }
    // 决胜轮参与率
    let ownParticipationRate = 0.5;
    let opponentAvgParticipationRate = 0.5;
    const totalDR = totalDecisiveRounds ?? 0;
    if (decisiveParticipation && totalDR > 0) {
        if (currentPlayerIndex !== undefined) {
            ownParticipationRate = decisiveParticipation[currentPlayerIndex] / totalDR;
        }
        let sum = 0;
        let count = 0;
        for (let i = 0; i < 4; i++) {
            if (currentPlayerIndex === undefined || i !== currentPlayerIndex) {
                sum += decisiveParticipation[i] / totalDR;
                count++;
            }
        }
        if (count > 0)
            opponentAvgParticipationRate = sum / count;
    }
    return {
        black2Played, red10Played, red8Played, blackAPlayed, black3Played, black4Played,
        hasBlack2, hasRed10, hasRed8, hasBlackA, hasBlack3, hasBlack4,
        handStrength,
        hasScore: score >= 1 || isDecisiveRound,
        opponentsWithScore,
        opponentChainThreat,
        ownParticipationRate,
        opponentAvgParticipationRate,
        totalDecisiveRounds: totalDR,
    };
}
// ========== AI 出牌逻辑 ==========
/** AI 选择垫牌卡片（v37） */
function selectDiscardCards(hand, count, isDecisiveRound = false, wenZunAppeared = false, context) {
    const n = Math.min(count, hand.length);
    if (n <= 0)
        return [];
    const rankCounts = {};
    for (const c of hand)
        rankCounts[c.rank] = (rankCounts[c.rank] || 0) + 1;
    const hasBothBlackA = hand.filter(c => c.rank === 'A' && c.color === 'black').length === 2;
    const hasRed10 = hand.some(c => c.id === 'diamond-10');
    const hasRed8 = hand.some(c => c.id === 'heart-8');
    const hasWuZun = hasRed10 && hasRed8;
    const isDecisiveNotWenZun = isDecisiveRound && !wenZunAppeared;
    const remainingBlack2 = context ? 2 - context.black2Played - (context.hasBlack2 ? 1 : 0) : 2;
    const remainingRed10 = context ? (context.red10Played >= 1 ? 0 : context.hasRed10 ? 0 : 1) : 1;
    const remainingRed8 = context ? (context.red8Played >= 1 ? 0 : context.hasRed8 ? 0 : 1) : 1;
    const handRatio = hand.length / 8;
    const isStrongHand = !!context && context.handStrength >= 0.45;
    // 【v35新增】无对子时使用固定优先级表
    const hasAnyPair = Object.values(rankCounts).some(v => v >= 2);
    if (!hasAnyPair) {
        return selectDiscardByFixedPriority(hand, n);
    }
    const scored = hand.map(card => {
        let priority = 0;
        // 保护关键组合（文至尊对A、武至尊10+8）
        if ((card.rank === 'A' && card.color === 'black' && hasBothBlackA)
            || (hasWuZun && (card.id === 'diamond-10' || card.id === 'heart-8'))) {
            return { card, priority: -100 };
        }
        // 单黑A策略【v37修正：威胁越大越不敢留，系数取正】
        if (card.rank === 'A' && card.color === 'black' && !hasBothBlackA) {
            const drFactor = context ? Math.min(1, context.totalDecisiveRounds / 5) : 0;
            const participationAdj = context ? Math.round((0.5 - context.ownParticipationRate) * 10 * drFactor) : 0;
            if (isDecisiveRound) {
                const scoreFactor = context ? context.opponentsWithScore / 3 : 1;
                const chainFactor = context ? context.opponentChainThreat : 0.3;
                if (isStrongHand) {
                    if (remainingBlack2 === 0)
                        return { card, priority: -15 + participationAdj };
                    if (remainingBlack2 === 1)
                        return { card, priority: -15 + Math.round(15 * handRatio * scoreFactor) + participationAdj };
                    return { card, priority: -15 + Math.round(35 * handRatio * scoreFactor) + Math.round(5 * chainFactor * scoreFactor) + participationAdj };
                }
                if (remainingBlack2 === 0)
                    return { card, priority: -10 + participationAdj };
                return { card, priority: -10 + Math.round(15 * handRatio * scoreFactor) + Math.round(5 * chainFactor * scoreFactor) + participationAdj };
            }
            return isStrongHand ? { card, priority: -12 } : { card, priority: 0 };
        }
        // ♥8策略（非武至尊）【v37修正：威胁越大越不敢留】
        if (card.id === 'heart-8' && !hasWuZun) {
            const drFactor = context ? Math.min(1, context.totalDecisiveRounds / 5) : 0;
            const participationAdj = context ? Math.round((0.5 - context.ownParticipationRate) * 8 * drFactor) : 0;
            if (isDecisiveRound) {
                const scoreFactor = context ? context.opponentsWithScore / 3 : 1;
                if (remainingRed10 === 0)
                    return { card, priority: -8 + participationAdj };
                return { card, priority: -8 + Math.round(22 * handRatio * scoreFactor) + participationAdj };
            }
            return isStrongHand ? { card, priority: -12 } : { card, priority: -5 };
        }
        // ♦10策略（非武至尊）【v39修正：对手有♥8→♦10可抓他→更想留→系数取负】
        if (card.id === 'diamond-10' && !hasWuZun) {
            if (isDecisiveRound && remainingRed8 > 0) {
                if (!isStrongHand && context?.hasScore) {
                    return { card, priority: -8 - Math.round(37 * handRatio) };
                }
                return { card, priority: -8 - Math.round(17 * handRatio) };
            }
            if (isStrongHand && remainingRed8 > 0)
                return { card, priority: -10 };
            return { card, priority: -5 };
        }
        // 低分黑牌（2/3/4）策略【v37修正：出文尊后优先级大大调高】
        if (card.color === 'black' && ['2', '3', '4'].includes(card.rank)) {
            if (isDecisiveNotWenZun && !isStrongHand && context?.hasScore) {
                if (card.rank === '2')
                    return { card, priority: -70 };
                if (card.rank === '3')
                    return { card, priority: -40 };
                if (card.rank === '4')
                    return { card, priority: -20 };
            }
            else if (isDecisiveRound && !isStrongHand && context?.hasScore) {
                if (card.rank === '2')
                    priority -= 30;
                if (card.rank === '3')
                    priority -= 12;
                if (card.rank === '4')
                    priority -= 5;
            }
            else if (!isDecisiveRound && !isStrongHand && context?.hasScore && context.handStrength < 0.3 && card.rank === '2') {
                priority -= 20;
            }
            // v37：文尊已出后，2/3/4垫牌优先级大大调高（更优先垫出）
            if (wenZunAppeared) {
                if (card.rank === '2')
                    priority += 50;
                else if (card.rank === '3')
                    priority += 40;
                else if (card.rank === '4')
                    priority += 30;
            }
        }
        // 非决胜轮有对子时降低2/3/4优先级
        if (!isDecisiveRound && card.color === 'black' && ['2', '3', '4'].includes(card.rank) && rankCounts[card.rank] >= 2) {
            priority -= 20;
        }
        // 单牌优先出，对子中性，三张以上不想出
        if (rankCounts[card.rank] === 1)
            priority += 60;
        else if (rankCounts[card.rank] === 2)
            priority += 0;
        else
            priority -= 40;
        // 【v37修正】黑牌价值高，红大牌也有价值不轻易垫掉
        if (card.color === 'black') {
            priority += 14 - exports.RANK_VALUES[card.rank];
        }
        else {
            // 红大牌（K/Q/J）有价值，不轻易垫掉；♦10/♥8已在上方特殊处理
            if (exports.RANK_VALUES[card.rank] >= 11)
                priority -= 5;
            else if (card.id === 'diamond-10' || card.id === 'heart-8')
                priority -= 15;
            else
                priority += 14 - exports.RANK_VALUES[card.rank];
        }
        return { card, priority };
    });
    scored.sort((a, b) => b.priority - a.priority);
    return scored.slice(0, n).map(s => s.card);
}
/** 【v35新增】无对子时使用固定优先级表选择垫牌 */
function selectDiscardByFixedPriority(hand, count) {
    // 垫后手牌>1张：5>6>7>9>4>3>10=2=J=Q>A=8>K（数值越大越先垫）
    // 垫后手牌=1张：A=8>5>6>7>9>4>3>10=2=J=Q>K
    const willHaveOneLeft = hand.length - count === 1;
    const PRIORITY_MANY = {
        '5': 13, '6': 12, '7': 11, '9': 10,
        '4': 9, '3': 8,
        '10': 6, '2': 6, 'J': 6, 'Q': 6,
        'A': 4, '8': 4,
        'K': 0,
    };
    const PRIORITY_ONE = {
        'A': 14, '8': 14,
        '5': 12, '6': 11, '7': 10, '9': 9,
        '4': 8, '3': 7,
        '10': 5, '2': 5, 'J': 5, 'Q': 5,
        'K': 0,
    };
    const table = willHaveOneLeft ? PRIORITY_ONE : PRIORITY_MANY;
    const sorted = [...hand].sort((a, b) => (table[b.rank] ?? 0) - (table[a.rank] ?? 0));
    return sorted.slice(0, count);
}
/** AI 选择领出牌 */
function aiSelectLeadCards(hand, isDecisiveRound = false, wenZunAppeared = false, context, trickNumber = 99) {
    if (hand.length === 0)
        return [];
    const ctx = context ?? {
        black2Played: 0, red10Played: 0, red8Played: 0,
        blackAPlayed: 0, black3Played: 0, black4Played: 0,
        hasBlack2: hand.some(c => c.rank === '2' && c.color === 'black'),
        hasRed10: hand.some(c => c.id === 'diamond-10'),
        hasRed8: hand.some(c => c.id === 'heart-8'),
        hasBlackA: hand.some(c => c.rank === 'A' && c.color === 'black'),
        hasBlack3: hand.some(c => c.rank === '3' && c.color === 'black'),
        hasBlack4: hand.some(c => c.rank === '4' && c.color === 'black'),
        handStrength: 0.3,
        hasScore: false,
        opponentsWithScore: 2,
        opponentChainThreat: 0.3,
        ownParticipationRate: 0.5,
        opponentAvgParticipationRate: 0.5,
        totalDecisiveRounds: 0,
    };
    // 生成所有可能的出牌组合
    const allPlays = [];
    for (let n = 1; n <= Math.min(4, hand.length); n++) {
        for (const combo of combinations(hand, n)) {
            const play = createPlay(combo);
            if (play)
                allPlays.push(play);
        }
    }
    // 去重
    const seen = new Set();
    const uniquePlays = allPlays.filter(p => {
        const key = `${p.cardCount}-${p.blackCount}-${p.redCount}-${p.rank}-${p.isWenZun}-${p.isWuZun}-${p.isSiDaHe}`;
        if (seen.has(key))
            return false;
        seen.add(key);
        return true;
    });
    if (uniquePlays.length === 0)
        return [hand[0]];
    const isDecisiveNotWenZun = isDecisiveRound && !wenZunAppeared;
    const remainingBlack2 = 2 - ctx.black2Played - (ctx.hasBlack2 ? 1 : 0);
    const remainingRed10 = ctx.red10Played >= 1 ? 0 : ctx.hasRed10 ? 0 : 1;
    const remainingRed8 = ctx.red8Played >= 1 ? 0 : ctx.hasRed8 ? 0 : 1;
    const handRatio = hand.length / 8;
    const isStrongHand = ctx.handStrength >= 0.45;
    const scored = uniquePlays.map(play => {
        // 基础分只看点数，不再按牌数惩罚（避免拆对子/三张/四张）
        let score = 0;
        if (play.rank)
            score += exports.RANK_VALUES[play.rank];
        if (play.isWenZun)
            score -= 20;
        if (play.isSiDaHe)
            score -= 15;
        if (play.isWuZun) {
            score = isStrongHand ? score - 25 : score - 30;
        }
        // 场上开张家数（含自己），≥2家开张则无通杀风险
        const scoredPlayers = ctx.opponentsWithScore + (ctx.hasScore ? 1 : 0);
        const hasTongShaRisk = scoredPlayers < 2;
        // 手牌少（≤4张）且有大牌兜底时，2/3/4/♦10不再留牌
        const nearDecisive = !isDecisiveRound && hand.length <= 4;
        const hasBigCards = hand.some(c => c.rank === 'K' || (c.color === 'black' && c.rank === 'A') || c.id === 'diamond-10' || c.id === 'heart-8');
        const shouldSaveSmallCards = !nearDecisive || !hasBigCards;
        // 组合牌（2-4张）策略：
        //   K组合：只有通杀风险时才拆开单出；无通杀风险时留做决胜利器
        //   非决胜轮黑2/3/4组合：留牌到决胜轮参与链（手牌少+大牌兜底时不留）
        //   其他组合：鼓励一次打出不拆
        if (play.cardCount >= 2 && !play.isWenZun && !play.isWuZun) {
            if (play.rank === 'K') {
                if (hasTongShaRisk) {
                    // 通杀风险：K拆开单出防通杀
                    score += play.cardCount * 3;
                }
                else {
                    // 无通杀风险：K对子/组合留着决胜轮争胜
                    score -= play.cardCount * 4;
                }
            }
            else if (!isDecisiveRound && play.rank && ['2', '3', '4'].includes(play.rank) && play.blackCount > 0 && shouldSaveSmallCards) {
                // 非决胜轮：尽量留到决胜轮，2最该留>3>4
                const saveWeight = play.rank === '2' ? 5 : play.rank === '3' ? 3 : 1;
                score += play.cardCount * saveWeight;
            }
            else {
                // 其他组合（含决胜轮2/3/4，或手牌少时的2/3/4）：鼓励一次打出不拆
                score -= play.cardCount * 4;
            }
        }
        // 单张K领出：只有通杀风险时才鼓励出，否则留着决胜
        if (play.cardCount === 1 && play.rank === 'K') {
            if (hasTongShaRisk) {
                score -= 5; // 有通杀风险，急着出
            }
            else {
                score += 3; // 无通杀风险，留着决胜轮争胜
            }
        }
        // 非决胜轮：单黑2/3/4惩罚领出（留牌），2>3>4；决胜轮鼓励出
        // 手牌少+大牌兜底时不再留，打出去换分
        if (play.cardCount === 1 && play.blackCount === 1 && play.rank && ['2', '3', '4'].includes(play.rank)) {
            if (isDecisiveRound) {
                score -= 3; // 决胜轮鼓励出
            }
            else if (shouldSaveSmallCards) {
                const savePenalty = play.rank === '2' ? 12 : play.rank === '3' ? 7 : 4;
                score += savePenalty; // 非决胜轮惩罚领出，留着
            }
            // else: nearDecisive && hasBigCards → 不加惩罚，正常出
        }
        // 非决胜轮♦10也留牌（参与花八链），决胜轮鼓励出，手牌少+大牌时不留
        if (play.cardCount === 1 && play.rank === '10' && play.redCount === 1 && !ctx.hasRed8) {
            if (isDecisiveRound) {
                score -= 3;
            }
            else if (shouldSaveSmallCards) {
                score += 6; // 非决胜轮留♦10到决胜轮
            }
        }
        if (play.cardCount === 1) {
            // 单黑A
            if (play.rank === 'A' && play.blackCount === 1) {
                if (isDecisiveRound) {
                    const sf = ctx.opponentsWithScore / 3;
                    const cf = ctx.opponentChainThreat;
                    const drFactor = Math.min(1, ctx.totalDecisiveRounds / 5);
                    const ownAdj = (0.5 - ctx.ownParticipationRate) * 8 * drFactor;
                    const oppAdj = (0.5 - ctx.opponentAvgParticipationRate) * 4 * drFactor;
                    if (isStrongHand) {
                        if (remainingBlack2 === 0)
                            score += 3;
                        else {
                            score += Math.round((remainingBlack2 === 1 ? 6 : 12) * handRatio * sf);
                            score += Math.round(5 * cf * sf);
                        }
                        score += Math.round(ownAdj);
                        score += Math.round(oppAdj);
                    }
                    else {
                        if (remainingBlack2 === 0)
                            score += 3;
                        else {
                            score += Math.round(15 * handRatio * sf);
                            score += Math.round(5 * cf * sf);
                            if (isDecisiveNotWenZun && ctx.hasScore && ctx.handStrength >= 0.4)
                                score -= 3;
                            score += Math.round(1.5 * ownAdj);
                            score += Math.round(1.2 * oppAdj);
                        }
                    }
                }
                else {
                    score = isStrongHand ? score + 6 : score + 0;
                }
            }
            // 单黑2：决胜轮特殊逻辑（留牌惩罚已在上方统一处理）
            else if (play.rank === '2' && play.blackCount === 1) {
                if (isDecisiveNotWenZun && !isStrongHand && ctx.hasScore)
                    score += 18;
                else if (isDecisiveNotWenZun && isStrongHand)
                    score += 4;
                else if (isDecisiveRound && ctx.hasScore && !isStrongHand)
                    score += 10;
            }
            // 单黑3：决胜轮特殊逻辑
            else if (play.rank === '3' && play.blackCount === 1) {
                if (isDecisiveNotWenZun && !isStrongHand && ctx.hasScore)
                    score += 8;
            }
            // 单黑4：决胜轮特殊逻辑
            else if (play.rank === '4' && play.blackCount === 1) {
                if (isDecisiveNotWenZun && !isStrongHand && ctx.hasScore)
                    score += 4;
            }
            // 红八
            else if (play.rank === '8' && play.redCount === 1) {
                if (ctx.hasRed10)
                    score += 22;
                else if (isDecisiveRound) {
                    const sf = ctx.opponentsWithScore / 3;
                    const cf = ctx.opponentChainThreat;
                    const drFactor = Math.min(1, ctx.totalDecisiveRounds / 5);
                    const ownAdj = (0.5 - ctx.ownParticipationRate) * 6 * drFactor;
                    const oppAdj = (0.5 - ctx.opponentAvgParticipationRate) * 3 * drFactor;
                    if (remainingRed10 === 0)
                        score += 3;
                    else {
                        score += Math.round(10 * handRatio * sf);
                        score += Math.round(4 * cf * sf);
                    }
                    score += Math.round(ownAdj);
                    score += Math.round(oppAdj);
                }
                else {
                    score = isStrongHand ? score + 6 : score + 0;
                }
            }
            // 红十：留牌惩罚已在上方统一处理，这里只处理武尊和决胜轮特殊逻辑
            else if (play.rank === '10' && play.redCount === 1) {
                if (ctx.hasRed8)
                    score += 22;
                else if (isDecisiveRound && remainingRed8 > 0) {
                    if (!isStrongHand && ctx.hasScore)
                        score += Math.round(12 * handRatio);
                    else if (ctx.hasScore)
                        score += 5;
                }
            }
        }
        // 【v34新增】前3轮领出优先级加成：3Q > 3J > 39 > 对Q > 对J > 单K
        // 前几轮优先打高价值组合争取赢墩拿分，避免被对手抢先
        if (!isDecisiveRound && trickNumber <= 3) {
            const isEarlyTrio = play.cardCount === 3 && play.blackCount === 2 && play.redCount === 1;
            const isEarlyPair = play.cardCount === 2 && play.blackCount === 2 && play.redCount === 0;
            if (isEarlyTrio && play.rank === 'Q')
                score -= 18;
            else if (isEarlyTrio && play.rank === 'J')
                score -= 15;
            else if (isEarlyTrio && play.rank === '9')
                score -= 12;
            else if (isEarlyPair && play.rank === 'Q')
                score -= 10;
            else if (isEarlyPair && play.rank === 'J')
                score -= 8;
            else if (play.cardCount === 1 && play.rank === 'K')
                score -= 6;
        }
        return { play, score };
    });
    scored.sort((a, b) => a.score - b.score);
    const topN = Math.min(3, scored.length);
    return scored[Math.floor(Math.random() * topN)].play.cards;
}
/** AI 选择跟牌 */
function aiSelectFollowCards(hand, bestPlay, chainType, chainState, chainRank, playerScore, isDecisiveRound, wenZunAppeared = false, context) {
    // 决胜轮零分锁死
    if (isDecisiveRound && playerScore === 0)
        return { cards: [], fold: true };
    const validPlays = findValidPlays(hand, bestPlay, chainType, chainState, chainRank, playerScore, isDecisiveRound);
    if (validPlays.length === 0)
        return { cards: [], fold: true };
    // 过滤掉会拆武至尊的出牌
    const hasRed10 = hand.some(c => c.id === 'diamond-10');
    const hasRed8 = hand.some(c => c.id === 'heart-8');
    let filtered = hasRed10 && hasRed8
        ? validPlays.filter(p => {
            if (p.isWuZun)
                return true;
            const uses10 = p.cards.some(c => c.id === 'diamond-10');
            const uses8 = p.cards.some(c => c.id === 'heart-8');
            return !uses10 && !uses8;
        })
        : validPlays;
    const isDecisiveNotWenZun = isDecisiveRound && !wenZunAppeared;
    const isStrongHand = !!context && context.handStrength >= 0.45;
    // 【v36修正】决胜轮+链未开启时，弱手只避免主动开链（出2压A/10压8），非开链牌正常出
    // 强弱手只决定开不开链，非开链牌的出/垫不受强弱手限制
    if (isDecisiveNotWenZun && chainState === 'notOpened') {
        if (!isStrongHand) {
            // 弱手：过滤掉开链牌（黑2压A、红10压8），但保留其他所有可压牌
            const nonChainOpening = filtered.filter(p => !canOpenChain(chainType, p));
            if (nonChainOpening.length > 0)
                filtered = nonChainOpening;
            // 如果过滤后没有牌了，回退到原始候选（弱手被迫开链也比垫牌好）
        }
    }
    let candidates = filtered.length > 0 ? filtered : validPlays.length > 0 ? validPlays : validPlays;
    // 决胜轮逻辑
    if (isDecisiveRound) {
        // 链未开启，需要触发条件
        if (chainState === 'notOpened') {
            const openable = candidates.filter(p => canOpenChain(chainType, p));
            if (openable.length > 0) {
                openable.sort((a, b) => (a.rank ? exports.RANK_VALUES[a.rank] : 0) - (b.rank ? exports.RANK_VALUES[b.rank] : 0));
                return { cards: openable[0].cards, fold: false };
            }
            // 【v39修正】没有开链牌时，不应直接垫牌，而是出其他可压的牌（会断链但合法）
            // 例如：黑A领出，手里没有黑2但有黑K → 应出黑K压A，而非垫牌
            if (candidates.length > 0) {
                candidates.sort((a, b) => (a.rank ? exports.RANK_VALUES[a.rank] : 0) - (b.rank ? exports.RANK_VALUES[b.rank] : 0));
                return { cards: candidates[0].cards, fold: false };
            }
            return { cards: [], fold: true };
        }
        // 链已激活，出最小能压的牌
        candidates.sort((a, b) => {
            const av = a.rank ? exports.RANK_VALUES[a.rank] : 0;
            const bv = b.rank ? exports.RANK_VALUES[b.rank] : 0;
            let adjA = av;
            let adjB = bv;
            if (context?.hasScore && context.handStrength < 0.3) {
                if (a.cardCount === 1 && a.blackCount === 1 && ['2', '3', '4'].includes(a.rank || ''))
                    adjB -= 5;
                if (b.cardCount === 1 && b.blackCount === 1 && ['2', '3', '4'].includes(b.rank || ''))
                    adjA -= 5;
            }
            return adjB - adjA;
        });
        return { cards: candidates[0].cards, fold: false };
    }
    // 非决胜轮：90%概率压牌，10%概率垫牌
    candidates.sort((a, b) => (a.rank ? exports.RANK_VALUES[a.rank] : 0) - (b.rank ? exports.RANK_VALUES[b.rank] : 0));
    return Math.random() > 0.9
        ? { cards: [], fold: true }
        : { cards: candidates[0].cards, fold: false };
}
// ========== 出牌处理 ==========
/** 计算链条更新 */
function updateChain(chainType, chainState, chainRank, suppressionCount, play) {
    if (chainState === 'active' && chainType !== 'none') {
        const newRank = play.rank ?? chainRank;
        if (chainType === 'hong8') {
            return { chainType, chainState: 'ended', chainRank: newRank, suppressionCount: suppressionCount + 1 };
        }
        return { chainType, chainState: 'active', chainRank: newRank, suppressionCount: suppressionCount + 1 };
    }
    if (chainState === 'notOpened') {
        if (!canOpenChain(chainType, play)) {
            return { chainType: 'none', chainState: 'broken', chainRank: null, suppressionCount: 0 };
        }
        const newRank = play.rank;
        if (chainType === 'hong8') {
            return { chainType, chainState: 'ended', chainRank: newRank, suppressionCount: 1 };
        }
        return { chainType, chainState: 'active', chainRank: newRank, suppressionCount: 1 };
    }
    return { chainType, chainState, chainRank, suppressionCount };
}
/** 确定领出后的链条状态 */
function determineChainAfterLead(play, isLastCard) {
    if (play.isWenZun)
        return { chainType: 'wenZun', chainState: 'active', chainRank: 'A' };
    if (play.isWuZun)
        return { chainType: 'none', chainState: 'active', chainRank: null };
    if (play.isSiDaHe)
        return { chainType: 'siDaHe', chainState: 'active', chainRank: play.rank };
    // 单黑A：决胜轮开启铜锤链（待触发），非决胜轮普通
    if (play.cardCount === 1 && play.rank === 'A' && play.blackCount === 1) {
        return isLastCard
            ? { chainType: 'danA', chainState: 'notOpened', chainRank: null }
            : { chainType: 'none', chainState: 'active', chainRank: null };
    }
    // 红八决胜轮领出：开启丁三链（待触发）
    if (play.cardCount === 1 && play.rank === '8' && play.redCount === 1 && isLastCard) {
        return { chainType: 'hong8', chainState: 'notOpened', chainRank: null };
    }
    return { chainType: 'none', chainState: 'active', chainRank: null };
}
/** 处理领出 */
function handleLeadPlay(state, cards, uiMode = 'traditional') {
    const play = createPlay(cards);
    if (!play)
        return { ...state, message: '无效的出牌组合！' };
    const player = state.players[state.currentPlayerIndex];
    const handIds = new Set(player.hand.map(c => c.id));
    if (!cards.every(c => handIds.has(c.id)))
        return { ...state, message: '你没有这些牌！' };
    const trickPlay = {
        playerIndex: state.currentPlayerIndex,
        cards,
        isFold: false,
        play,
    };
    const isLastCard = cards.length === player.hand.length;
    const chainInfo = determineChainAfterLead(play, isLastCard);
    const newHand = removeCards(player.hand, cards);
    const newPlayers = [...state.players];
    newPlayers[state.currentPlayerIndex] = { ...player, hand: newHand };
    return {
        ...state,
        players: newPlayers,
        phase: 'following',
        leadPlay: trickPlay,
        currentBestPlay: trickPlay,
        trickPlays: [trickPlay],
        chainType: chainInfo.chainType,
        chainState: chainInfo.chainState,
        chainRank: chainInfo.chainRank,
        suppressionCount: 0,
        isDecisiveRound: isLastCard,
        decisiveRoundWinner: isLastCard ? -1 : state.decisiveRoundWinner,
        currentPlayerIndex: (state.currentPlayerIndex + 3) % 4,
        wenZunAppeared: state.wenZunAppeared || play.isWenZun,
        playedCards: [...state.playedCards, ...cards],
        message: `${player.name}领出 ${describePlay(play, uiMode)}`,
    };
}
/** 处理跟牌（压牌） */
function handleFollowPlay(state, cards, uiMode = 'traditional') {
    const player = state.players[state.currentPlayerIndex];
    const bestPlay = state.currentBestPlay;
    // 决胜轮零分锁死
    if (state.isDecisiveRound && player.score === 0) {
        return { ...state, message: '零分锁死！只能垫牌' };
    }
    const play = createPlay(cards);
    if (!play)
        return { ...state, message: '无效的出牌组合！' };
    const handIds = new Set(player.hand.map(c => c.id));
    if (!cards.every(c => handIds.has(c.id)))
        return { ...state, message: '你没有这些牌！' };
    if (!canBeat(play, bestPlay.play, state.chainType, state.chainState, state.chainRank, state.isDecisiveRound)) {
        return { ...state, message: '无法压过当前最大牌！' };
    }
    const trickPlay = {
        playerIndex: state.currentPlayerIndex,
        cards,
        isFold: false,
        play,
    };
    const chainInfo = updateChain(state.chainType, state.chainState, state.chainRank, state.suppressionCount, play);
    // 更新链开启计数
    let chainOpenCount = state.chainOpenCount;
    if (state.isDecisiveRound && state.chainState === 'notOpened' && chainInfo.chainState === 'active') {
        chainOpenCount = [...state.chainOpenCount];
        chainOpenCount[state.currentPlayerIndex] = (chainOpenCount[state.currentPlayerIndex] || 0) + 1;
    }
    const newHand = removeCards(player.hand, cards);
    const newPlayers = [...state.players];
    newPlayers[state.currentPlayerIndex] = { ...player, hand: newHand };
    const newTrickPlays = [...state.trickPlays, trickPlay];
    const newState = {
        ...state,
        players: newPlayers,
        currentBestPlay: trickPlay,
        trickPlays: newTrickPlays,
        chainType: chainInfo.chainType,
        chainState: chainInfo.chainState,
        chainRank: chainInfo.chainRank,
        suppressionCount: chainInfo.suppressionCount,
        currentPlayerIndex: (state.currentPlayerIndex + 3) % 4,
        playedCards: [...state.playedCards, ...cards],
        chainOpenCount,
        message: `${player.name}压出 ${describePlay(play, uiMode)}`,
    };
    return newTrickPlays.length >= 4 ? resolveTrick(newState) : newState;
}
/** 处理垫牌 */
function handleFold(state, selectedCards) {
    const player = state.players[state.currentPlayerIndex];
    const leadCount = state.leadPlay.cards.length;
    const context = buildGameContext(player.hand, state.playedCards, player.score, state.isDecisiveRound, state.wenZunAppeared);
    let discardCards;
    if (selectedCards && selectedCards.length === leadCount) {
        const handIds = new Set(player.hand.map(c => c.id));
        discardCards = selectedCards.every(c => handIds.has(c.id))
            ? selectedCards
            : selectDiscardCards(player.hand, leadCount, state.isDecisiveRound, state.wenZunAppeared, context);
    }
    else {
        discardCards = selectDiscardCards(player.hand, leadCount, state.isDecisiveRound, state.wenZunAppeared, context);
    }
    const newHand = removeCards(player.hand, discardCards);
    const trickPlay = {
        playerIndex: state.currentPlayerIndex,
        cards: discardCards,
        isFold: true,
        play: null,
    };
    const newPlayers = [...state.players];
    newPlayers[state.currentPlayerIndex] = { ...player, hand: newHand };
    const newTrickPlays = [...state.trickPlays, trickPlay];
    const newState = {
        ...state,
        players: newPlayers,
        trickPlays: newTrickPlays,
        currentPlayerIndex: (state.currentPlayerIndex + 3) % 4,
        message: `${player.name}垫牌`,
    };
    return newTrickPlays.length >= 4 ? resolveTrick(newState) : newState;
}
/** 结算一回合 */
function resolveTrick(state) {
    const winnerIndex = state.currentBestPlay.playerIndex;
    const winnerTrickPlay = state.trickPlays.find(tp => tp.playerIndex === winnerIndex && !tp.isFold);
    const wonCards = winnerTrickPlay ? winnerTrickPlay.cards : [];
    const wonCardCount = wonCards.length;
    let bonusMsg = '';
    const bonusScores = [0, 0, 0, 0];
    const newBonusEntries = [];
    const isGameOver = state.players.every(p => p.hand.length === 0);
    const dealerMultiplier = Math.pow(2, state.dealerStreak);
    // 非决胜轮即时结算尊钱/贺钱
    if (!isGameOver) {
        const chainMultiplier = Math.pow(2, state.suppressionCount);
        // 【v40修复】压制链（贺链/尊链）整链只结算一次，由最终赢家按链倍率收款。
        // 修复前：逐张遍历 trickPlays，贺链中领出贺与压制贺都是四大贺，各生成一笔结算，
        // 导致四鹅五被四天九压制后出现两行贺钱（赢家双倍收款）。文尊链因压制牌（黑2对等）
        // 不是尊，天然只结算一笔，不受影响；倍率口径与决胜轮一致（base × 2^压制次数）。
        let chainSettled = false;
        for (const tp of state.trickPlays) {
            if (tp.isFold || !tp.play)
                continue;
            // 尊钱（文至尊/武至尊）
            if (tp.play.isWenZun || tp.play.isWuZun) {
                if (state.suppressionCount > 0 && chainSettled)
                    continue; // 压制链只结算一次
                chainSettled = true;
                const receiver = state.suppressionCount > 0 ? winnerIndex : tp.playerIndex;
                let totalReceived = 0;
                const baseAmount = tp.play.isWenZun && state.chainType === 'wenZun' && state.suppressionCount > 0
                    ? 2 * chainMultiplier : 2;
                const entryDeltas = [0, 0, 0, 0];
                for (let i = 0; i < 4; i++) {
                    if (i === receiver)
                        continue;
                    let amount = baseAmount;
                    if (receiver === state.dealerIndex || i === state.dealerIndex) {
                        amount = baseAmount * dealerMultiplier;
                    }
                    bonusScores[i] -= amount;
                    entryDeltas[i] = -amount;
                    totalReceived += amount;
                }
                bonusScores[receiver] += totalReceived;
                entryDeltas[receiver] = totalReceived;
                const chainNote = tp.play.isWenZun && state.suppressionCount > 0 ? `(×${chainMultiplier}链)` : '';
                bonusMsg += ` ${state.players[receiver].name}收尊钱+${totalReceived}${chainNote}`;
                newBonusEntries.push({ type: 'zun', receiver, amount: totalReceived, playerDeltas: entryDeltas, trickNumber: state.trickNumber, chainNote });
            }
            // 贺钱（四大贺）
            if (tp.play.isSiDaHe) {
                if (state.suppressionCount > 0 && chainSettled)
                    continue; // 压制链只结算一次
                chainSettled = true;
                const receiver = state.suppressionCount > 0 ? winnerIndex : tp.playerIndex;
                let totalReceived = 0;
                const baseAmount = state.chainType === 'siDaHe' && state.suppressionCount > 0
                    ? 4 * chainMultiplier : 4;
                const entryDeltas = [0, 0, 0, 0];
                for (let i = 0; i < 4; i++) {
                    if (i === receiver)
                        continue;
                    let amount = baseAmount;
                    if (receiver === state.dealerIndex || i === state.dealerIndex) {
                        amount = baseAmount * dealerMultiplier;
                    }
                    bonusScores[i] -= amount;
                    entryDeltas[i] = -amount;
                    totalReceived += amount;
                }
                bonusScores[receiver] += totalReceived;
                entryDeltas[receiver] = totalReceived;
                const chainNote = state.suppressionCount > 0 ? `(×${chainMultiplier}链)` : '';
                bonusMsg += ` ${state.players[receiver].name}收贺钱+${totalReceived}${chainNote}`;
                newBonusEntries.push({ type: 'he', receiver, amount: totalReceived, playerDeltas: entryDeltas, trickNumber: state.trickNumber, chainNote });
            }
        }
    }
    // 更新玩家分数和赢得的牌
    const updatedPlayers = state.players.map((p, i) => {
        const newScore = p.score + (i === winnerIndex ? wonCardCount : 0);
        const newWonCards = i === winnerIndex ? [...p.wonCards, ...wonCards] : p.wonCards;
        return { ...p, score: newScore, wonCards: newWonCards };
    });
    const newRoundBonusTotal = state.roundBonusTotal.map((v, i) => v + bonusScores[i]);
    const winnerScoreBefore = updatedPlayers[winnerIndex].score - wonCardCount;
    // 游戏结束（决胜轮）
    if (updatedPlayers.every(p => p.hand.length === 0)) {
        const bestPlay = state.currentBestPlay?.play;
        let specialNote = '';
        if (bestPlay) {
            if (bestPlay.isSiDaHe)
                specialNote = ' 四大贺×4倍率';
            else if (bestPlay.isWenZun)
                specialNote = ' 文至尊×2倍率';
            else if (bestPlay.isWuZun)
                specialNote = ' 武至尊×2倍率';
        }
        const newDecisiveParticipation = [...state.decisiveParticipation];
        for (let i = 0; i < 4; i++) {
            if (updatedPlayers[i].score >= 1)
                newDecisiveParticipation[i]++;
        }
        return {
            ...state,
            phase: 'game_over',
            players: updatedPlayers,
            decisiveRoundWinner: winnerIndex,
            lastTrickWinnerIndex: winnerIndex,
            winnerScoreBeforeDecisive: winnerScoreBefore,
            lastTrickBonus: bonusScores,
            roundBonusTotal: newRoundBonusTotal,
            roundBonusLog: [...state.roundBonusLog, ...newBonusEntries],
            totalDecisiveRounds: state.totalDecisiveRounds + 1,
            decisiveParticipation: newDecisiveParticipation,
            message: `决胜轮结束！${updatedPlayers[winnerIndex].name}赢得最终胜利！${specialNote}`,
        };
    }
    // 回合结束
    return {
        ...state,
        phase: 'trick_end',
        players: updatedPlayers,
        lastTrickWinnerIndex: winnerIndex,
        lastTrickBonus: bonusScores,
        roundBonusTotal: newRoundBonusTotal,
        roundBonusLog: [...state.roundBonusLog, ...newBonusEntries],
        message: `${updatedPlayers[winnerIndex].name}赢得本回合（+${wonCardCount}张分牌）${bonusMsg}`,
    };
}
// ========== 决胜轮结算 ==========
/** 计算决胜轮得分明细 */
function calculateDecisiveScores(state) {
    const winner = state.decisiveRoundWinner;
    const isDealerWinner = winner === state.dealerIndex;
    const isLeadWinner = state.leadPlay?.playerIndex === winner;
    const dealerMult = Math.pow(2, state.dealerStreak);
    // 链参与者
    const chainParticipants = new Set();
    const hasActiveChain = state.chainType !== 'none' && state.chainState !== 'broken' && state.suppressionCount > 0;
    if (hasActiveChain) {
        for (const tp of state.trickPlays) {
            if (!tp.isFold)
                chainParticipants.add(tp.playerIndex);
        }
    }
    const isSingleSuppression = hasActiveChain && state.suppressionCount === 1;
    const bestPlay = state.currentBestPlay?.play;
    const leadPlay = state.leadPlay?.play;
    // 基础决胜倍率
    let decisiveBase = 1;
    if (hasActiveChain) {
        switch (state.chainType) {
            case 'wenZun':
            case 'danA':
            case 'hong8':
                decisiveBase = 2;
                break;
            case 'siDaHe':
                decisiveBase = 4;
                break;
            default: decisiveBase = 1;
        }
    }
    else if (bestPlay) {
        if (bestPlay.isSiDaHe)
            decisiveBase = 4;
        else if (bestPlay.isWenZun || bestPlay.isWuZun || (bestPlay.cardCount === 1 && bestPlay.rank === 'A' && bestPlay.blackCount === 1))
            decisiveBase = 2;
        else if (bestPlay.cardCount === 1 && bestPlay.rank === '8' && bestPlay.redCount === 1)
            decisiveBase = 2;
    }
    const leadPlayerIndex = state.leadPlay?.playerIndex ?? -1;
    // ========== 吃钳判定 ==========
    // 条件：无例牌 + 赢家占 6-8 栋（6/7栋且其他家有1/2栋，或通杀8栋）
    // 注：state.lipaiResult 不为 null 表示本局是例牌结束（例牌=8栋，必然吃钳，在例牌结算中处理）
    // 通杀判定：isLeadWinner && allOthersZero
    const winnerScore = state.players[winner].score; // 赢家拿到手的栋数
    const allOthersZero = state.players.every((p, idx) => idx === winner || p.score === 0);
    const isTongSha = isLeadWinner && allOthersZero;
    const winnerIs6or7 = winnerScore === 6 || winnerScore === 7;
    // 其他 3 家有人占 1 或 2 栋
    const otherScores = state.players.filter((_, idx) => idx !== winner).map(p => p.score);
    const hasOthersWith1or2 = otherScores.some(s => s === 1 || s === 2);
    const isChiQianTriggered = (winnerIs6or7 && hasOthersWith1or2) || isTongSha;
    const chiQianPerLoser = 1 * state.chiQianMultiplier; // 吃钳钱 = 1 × 吃钳乘数
    const results = [];
    for (let i = 0; i < 4; i++) {
        if (i === winner)
            continue;
        const playerScore = state.players[i].score;
        const isHighScore = playerScore >= 4;
        const baseScore = playerScore === 0 ? 5 : 4 - playerScore;
        // 统杀系数
        let tongShaCoeff = 1;
        if (isLeadWinner && allOthersZero) {
            const leadOrBest = leadPlay ?? bestPlay;
            if (leadOrBest) {
                if (leadOrBest.rank === 'K' || leadOrBest.isWuZun)
                    tongShaCoeff = 8;
                else {
                    const ws = state.winnerScoreBeforeDecisive;
                    if (ws >= 7)
                        tongShaCoeff = 4;
                    else if (ws >= 6)
                        tongShaCoeff = 2;
                    else if (ws >= 5)
                        tongShaCoeff = 1.6;
                    else if (ws >= 4)
                        tongShaCoeff = 1.2;
                }
            }
        }
        // 庄家倍率
        let dealerMultForPlayer = 1;
        if (isDealerWinner || i === state.dealerIndex) {
            dealerMultForPlayer = dealerMult;
        }
        // 决胜倍率
        const decisiveMult = hasActiveChain && chainParticipants.has(i)
            ? decisiveBase * Math.pow(2, state.suppressionCount)
            : decisiveBase;
        let totalScore;
        let chiQianAmount = 0; // 吃钳钱（包赔不含吃钳）
        // 包赔逻辑
        if (isSingleSuppression && i === leadPlayerIndex) {
            let baoPeiAmount = Math.round(baseScore * tongShaCoeff * (decisiveBase * Math.pow(2, state.suppressionCount)) * dealerMultForPlayer);
            for (let j = 0; j < 4; j++) {
                if (j === winner || j === leadPlayerIndex || state.players[j].score >= 4)
                    continue;
                const otherBase = state.players[j].score === 0 ? 5 : 4 - state.players[j].score;
                let otherDealerMult = 1;
                if (isDealerWinner || j === state.dealerIndex)
                    otherDealerMult = dealerMult;
                baoPeiAmount += Math.round(otherBase * tongShaCoeff * decisiveBase * otherDealerMult);
            }
            totalScore = baoPeiAmount;
            // 包赔者自己也要付吃钳钱（包赔不含吃钳）
            if (isChiQianTriggered) {
                chiQianAmount = chiQianPerLoser;
                totalScore += chiQianAmount;
            }
        }
        else if (isSingleSuppression && i !== leadPlayerIndex && !isHighScore) {
            // 被包赔的人不付决胜钱（包赔者已替付），但吃钳钱仍需自己付
            totalScore = 0;
            chiQianAmount = isChiQianTriggered ? chiQianPerLoser : 0;
            totalScore += chiQianAmount;
        }
        else {
            totalScore = Math.round(baseScore * tongShaCoeff * decisiveMult * dealerMultForPlayer);
            if (isChiQianTriggered) {
                chiQianAmount = chiQianPerLoser;
                totalScore += chiQianAmount;
            }
        }
        results.push({
            playerId: i,
            baseScore,
            tongShaCoeff,
            decisiveMultiplier: decisiveMult,
            dealerMultiplier: dealerMultForPlayer,
            totalScore,
            isChainParticipant: chainParticipants.has(i),
            isBaoPeiPayer: isSingleSuppression && i === leadPlayerIndex,
            chiQianAmount,
        });
    }
    return results;
}
/** 计算决胜轮各玩家总分 */
function calculateDecisiveTotalScores(details, winnerIndex) {
    const scores = [0, 0, 0, 0];
    for (const d of details) {
        scores[winnerIndex] += d.totalScore;
        scores[d.playerId] -= d.totalScore;
    }
    return scores;
}
// ========== 工具函数 ==========
/** 描述出牌类型（根据UI模式选择报幕用词） */
function describePlay(play, uiMode = 'traditional') {
    const baomu = uiMode === 'poker' ? exports.CARD_BAOMU_POKER : exports.CARD_BAOMU;
    if (play.isWenZun)
        return uiMode === 'poker' ? '黑A对(文尊)' : '文尊';
    if (play.isWuZun)
        return uiMode === 'poker' ? '♦10+♥8(武尊)' : '武尊';
    if (play.isSiDaHe) {
        const cardNames = play.cards.map(c => baomu[c.id] || c.id).join('');
        return uiMode === 'poker' ? `四同${cardNames}` : `四大贺${cardNames}`;
    }
    if (play.cardCount === 1)
        return baomu[play.cards[0].id] || play.cards[0].id;
    return play.cards.map(c => baomu[c.id] || c.id).join('');
}
/** 获取链类型中文名 */
function getChainTypeName(chainType) {
    switch (chainType) {
        case 'wenZun': return '文尊链';
        case 'siDaHe': return '贺链';
        case 'danA': return '铜锤链';
        case 'hong8': return '丁三链';
        default: return '';
    }
}
/** 验证出牌 */
function validatePlay(cards, phase, bestPlay, chainType, chainState, chainRank, isDecisiveRound = false) {
    if (phase === 'leading') {
        if (cards.length === 0)
            return { valid: false, play: null, error: '请选择至少1张牌' };
        if (cards.length > 4)
            return { valid: false, play: null, error: '最多出4张牌' };
        const play = createPlay(cards);
        if (play)
            return { valid: true, play, error: '' };
        return { valid: false, play: null, error: '无效牌型（必须是同点同色对/混色/至尊）' };
    }
    if (phase === 'following' && bestPlay) {
        const play = createPlay(cards);
        if (!play)
            return { valid: false, play: null, error: '无效牌型' };
        // 决胜轮铜锤链/丁三链：不管链状态（notOpened/broken），允许同色单牌
        if (isDecisiveRound && (chainType === 'danA' || chainType === 'hong8')
            && (chainState === 'notOpened' || chainState === 'broken')) {
            if (chainType === 'danA') {
                if (play.cardCount !== 1 || play.blackCount !== 1) {
                    return { valid: false, play: null, error: '铜锤链需要出单黑牌' };
                }
            }
            else {
                if (play.cardCount !== 1 || play.redCount !== 1) {
                    return { valid: false, play: null, error: '丁三链需要出单红牌' };
                }
            }
            if (canBeat(play, bestPlay, chainType, chainState, chainRank, isDecisiveRound)) {
                return { valid: true, play, error: '' };
            }
            return { valid: false, play: null, error: '无法压过当前最大牌' };
        }
        if (play.cardCount !== bestPlay.cardCount)
            return { valid: false, play: null, error: `需要出${bestPlay.cardCount}张牌` };
        if (play.blackCount !== bestPlay.blackCount || play.redCount !== bestPlay.redCount) {
            return { valid: false, play: null, error: `需要${bestPlay.blackCount}文${bestPlay.redCount}武` };
        }
        if (canBeat(play, bestPlay, chainType, chainState, chainRank, isDecisiveRound)) {
            return { valid: true, play, error: '' };
        }
        return { valid: false, play: null, error: '无法压过当前最大牌' };
    }
    return { valid: false, play: null, error: '' };
}
/** 计算下一局的庄家信息及倍率更新（庄家例牌时继续累乘倍率，非庄家例牌时转移庄家并重置倍率） */
function calculateNextDealer(state) {
    const winner = state.decisiveRoundWinner;
    // 判断本局是否触发吃钳（正常局：赢家6-8栋）
    let isChiQianThisRound = false;
    if (state.lipaiResult) {
        // 例牌=8栋，必然吃钳
        isChiQianThisRound = true;
    }
    else {
        const winnerScore = state.players[winner].score;
        const allOthersZero = state.players.every((p, idx) => idx === winner || p.score === 0);
        const isTongSha = allOthersZero;
        const winnerIs6or7 = winnerScore === 6 || winnerScore === 7;
        const otherScores = state.players.filter((_, idx) => idx !== winner).map(p => p.score);
        const hasOthersWith1or2 = otherScores.some(s => s === 1 || s === 2);
        isChiQianThisRound = (winnerIs6or7 && hasOthersWith1or2) || isTongSha;
    }
    // 吃钳乘数：吃钳则重置为1，不吃钳则+1
    const nextChiQianMultiplier = isChiQianThisRound ? 1 : state.chiQianMultiplier + 1;
    // 例牌倍率：例牌则重置为1，不例牌则+1
    const nextLiPaiMultiplier = state.lipaiResult ? 1 : state.liPaiMultiplier + 1;
    // 例牌：转移庄家给例牌胜者
    if (state.lipaiResult) {
        // 庄家自己例牌：下局继续本局倍率×2（streak+1，即2^streak翻倍）
        if (state.lipaiResult.playerIndex === state.dealerIndex) {
            return {
                dealerIndex: state.dealerIndex,
                dealerStreak: state.dealerStreak + 1,
                chiQianMultiplier: nextChiQianMultiplier,
                liPaiMultiplier: nextLiPaiMultiplier,
            };
        }
        // 非庄家例牌：庄家转移，倍率重置为2倍（streak=1）
        return {
            dealerIndex: state.lipaiResult.playerIndex,
            dealerStreak: 1,
            chiQianMultiplier: nextChiQianMultiplier,
            liPaiMultiplier: nextLiPaiMultiplier,
        };
    }
    // 正常局：庄家赢则继续坐庄，倍率累加
    if (winner === state.dealerIndex) {
        return {
            dealerIndex: state.dealerIndex,
            dealerStreak: state.dealerStreak + 1,
            chiQianMultiplier: nextChiQianMultiplier,
            liPaiMultiplier: nextLiPaiMultiplier,
        };
    }
    return {
        dealerIndex: winner,
        dealerStreak: 1,
        chiQianMultiplier: nextChiQianMultiplier,
        liPaiMultiplier: nextLiPaiMultiplier,
    };
}
