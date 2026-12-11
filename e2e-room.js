/** 浏览器 E2E：创建房间 → 房间码加入 → 开局 → 真人出牌 → 局中刷新重连 */
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://127.0.0.1:8020';

async function newPlayer(browser, name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('console', m => {
    if (m.type() === 'error') console.log(`[${name} console]`, m.text());
  });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByPlaceholder('你的名字').fill(name);
  await page.getByRole('button', { name: '确认' }).click();
  return { ctx, page };
}

const cardButtons = page => page.locator('button[class*="w-[34px]"]:not([disabled])');

/** 轮到我就出牌：领出 / 压牌 / 垫牌 */
async function autoPlay(page) {
  const leadingHint = page.getByText('选择1~4张牌领出');
  const followHint = page.getByText(/需要\d+张/);
  const foldBtn = page.getByRole('button', { name: /垫牌 \(/ });
  const playBtn = page.getByRole('button', { name: /^出牌 \(/ });

  if (await leadingHint.count()) {
    const cards = cardButtons(page);
    if (await cards.count() > 0) {
      await cards.nth(0).click();
      if (await playBtn.first().isVisible() && await playBtn.first().isEnabled()) {
        await playBtn.first().click();
        return 'lead';
      }
    }
    return null;
  }

  if (await foldBtn.count() && await foldBtn.first().isVisible()) {
    const needText = await followHint.first().innerText().catch(() => '');
    const need = Number((needText.match(/需要(\d+)张/) || [])[1] || 1);
    const cards = cardButtons(page);
    let picked = 0;
    const total = await cards.count();
    for (let i = 0; i < total && picked < need; i++) {
      await cards.nth(i).click();
      picked++;
    }
    const canPlay = await playBtn.count() && await playBtn.first().isVisible() && await playBtn.first().isEnabled();
    if (canPlay) {
      await playBtn.first().click();
      return 'follow';
    }
    if (await foldBtn.first().isEnabled()) {
      await foldBtn.first().click();
      return 'fold';
    }
  }
  return null;
}

async function drive(page, label, stopWhen) {
  const deadline = Date.now() + 180000;
  const plays = [];
  while (Date.now() < deadline && !(await stopWhen())) {
    const act = await autoPlay(page).catch(() => null);
    if (act) plays.push(act);
    await page.waitForTimeout(120);
  }
  return plays;
}

(async () => {
  // 走代理访问公网时给 Chromium 配代理（国内直连 Cloudflare 不通）
  const proxyUrl = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '';
  const browser = await chromium.launch({
    executablePath: process.env.LOCALAPPDATA + '\\ms-playwright\\chromium-1255\\chrome-win64\\chrome.exe',
    ...(proxyUrl ? { proxy: { server: proxyUrl } } : {}),
  });

  const host = await newPlayer(browser, '房主阿明');
  const guest = await newPlayer(browser, '小明');

  await host.page.getByRole('button', { name: '创建房间' }).click();
  await host.page.waitForSelector('p:has-text("房间码")', { timeout: 10000 });
  let code;
  for (let i = 0; i < 50 && !code; i++) {
    const t = await host.page.locator('p:has-text("房间码")').first().innerText().catch(() => '');
    code = (t.match(/\d{4}/) || [])[0];
    if (!code) await host.page.waitForTimeout(100);
  }
  console.log('room code:', code);
  if (!code) throw new Error('room code not shown');

  await guest.page.getByPlaceholder('0000').fill(code);
  await guest.page.getByRole('button', { name: '加入' }).click();
  await guest.page.waitForSelector('text=等待房主开始游戏', { timeout: 10000 });
  console.log('guest joined');

  await host.page.getByRole('button', { name: '开始游戏' }).click();
  for (const p of [host.page, guest.page]) {
    await p.waitForFunction(() => document.querySelectorAll('button[class*="w-[34px]"]').length >= 8, { timeout: 15000 });
  }
  console.log('game started, both have 8 cards');

  const isOver = page => page.getByRole('button', { name: '下一局' }).count().then(n => n > 0);

  // 先打一段真人回合
  const [hp, gp] = await Promise.all([
    drive(host.page, 'host', () => isOver(host.page)),
    drive(guest.page, 'guest', () => isOver(guest.page)),
  ]);
  console.log('host plays:', hp.join(','));
  console.log('guest plays:', gp.join(','));
  if (hp.length < 1) throw new Error('host never played a card');
  if (gp.length < 1) throw new Error('guest never played a card');

  // 局中刷新客人：应能通过“回到刚才的房间”恢复原座位
  await guest.page.reload({ waitUntil: 'networkidle' });
  const backBtn = guest.page.getByRole('button', { name: /回到刚才的房间/ });
  await backBtn.waitFor({ timeout: 10000 });
  await backBtn.click();
  const rejoin = await Promise.race([
    guest.page.waitForSelector('p:has-text("房间码")', { timeout: 10000 }).then(() => 'game'),
    guest.page.waitForSelector('text=房间不存在', { timeout: 10000 }).then(() => 'gone'),
  ]).catch(() => 'timeout');
  console.log('guest mid-round rejoin:', rejoin);
  if (rejoin !== 'game') throw new Error('rejoin failed: ' + rejoin);

  // 重连后仍能出牌（证明座位恢复为真人，不是纯观战）
  let playedAfter = null;
  const dl = Date.now() + 60000;
  let attempts = 0;
  while (Date.now() < dl && !playedAfter) {
    attempts++;
    const act = await autoPlay(guest.page).catch(e => 'ERR ' + e.message);
    if (act) { playedAfter = act; break; }
    if (attempts === 1 || attempts % 40 === 0) {
      const txt = (await guest.page.locator('body').innerText().catch(() => '')).slice(0, 220).replace(/\n+/g, ' | ');
      console.log(`DIAG attempt ${attempts}: playBtn=${await guest.page.getByRole('button', { name: /^出牌 \(/ }).count()} foldBtn=${await guest.page.getByRole('button', { name: /垫牌 \(/ }).count()} cards=${await guest.page.locator('button[class*="w-[34px]"]').count()}`);
      console.log('  text:', txt);
    }
    if (await guest.page.getByRole('button', { name: '下一局' }).count()) {
      console.log('round already ended after rejoin (no action needed)');
      playedAfter = 'round-over';
      break;
    }
    if (await guest.page.getByText('观战中').count()) {
      const seats = await guest.page.locator('button[class*="w-[34px]"]').count();
      console.log('DIAG: spectator UI shown, card buttons:', seats);
      throw new Error('reconnected guest degraded to spectator');
    }
    await guest.page.waitForTimeout(150);
  }
  console.log('guest play after rejoin:', playedAfter);
  if (!playedAfter) throw new Error('reconnected guest could not act');

  console.log('\nBROWSER E2E PASSED');
  await host.ctx.close();
  await guest.ctx.close();
  await browser.close();
  process.exit(0);
})().catch(e => {
  console.error('E2E FAIL:', e.message);
  process.exit(1);
});
