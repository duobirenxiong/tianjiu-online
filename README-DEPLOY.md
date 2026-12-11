# 天九 · 公网联机部署指南（房间码版）

现在的架构是**服务器权威**：牌局和 AI 全部跑在服务器上，所有人（包括建房间的人）都只是浏览器客户端。

- 一个服务同时提供静态页面和 WebSocket，**不需要任何人当“主机”**
- 一个人点「创建房间」→ 得到 4 位房间码 → 朋友输入房间码加入
- 手机浏览器打开网址即可玩，不用装 APK
- 掉线/锁屏/刷新后，用房间码可以回到原来的座位；座位会暂时由 AI 接管，牌局不会卡住

## 线上地址

```
https://tianjiu.duobirenxiong.cc.cd
```

把这个网址直接发给朋友（微信里点开即可）。

> 为什么不用 `*.workers.dev`：那个域名在国内被 DNS 污染，手机打不开。
> 绑定自己的域名后解析正常（Cloudflare 的 IP 段）。

---

## 0. 架构

```
浏览器 A ┐
浏览器 B ┼──wss──> Cloudflare Worker
浏览器 C ┘             ├─ 静态页面（Next 导出的 out/）
                       └─ Durable Object（全部房间 + 牌局 + AI）
```

- **Worker**（`worker/src/index.ts`）：静态资源、`/health`、`/api/stats`、WebSocket 升级
- **Durable Object**（`worker/src/game-do.ts`）：所有房间的状态、发牌、算分、AI 计时器
  - 用一个 DO 实例承载全部房间，保证所有人看到同一个房间状态，不会出现“房间分裂”
  - 房间状态会写进 DO 存储，Worker 重启/重新部署后房间仍在
- **规则引擎**：直接复用 `src/lib/game.ts`，和本地 Node 版完全同一份代码

### 出牌/垫牌由服务器裁决

客户端只负责表达**意图**（点「出牌」= 想出牌，点「垫牌」= 想垫牌），
**能不能压过上一手**完全由服务器判定并广播权威状态。

- 压得住 → 服务器执行出牌，广播牌面
- 压不住 → 服务器直接改判为垫牌并广播，同时给该玩家一条提示
  （`无法压过当前最大牌，已自动垫牌`）
- 领出牌型非法 → 服务器报错让玩家重选，状态不变

这样做的原因：客户端的 `currentBestPlay` / 链条状态可能比服务器旧一帧，
如果客户端自己先判"压不住"就画成垫牌，服务器随后广播能压的权威状态，
就会出现「牌先背面朝上、又突然翻过来」的闪烁。改为服务器单点裁决后，
客户端永远只显示服务器给出的那一个结论。

---

## 1. 本地验证

Node 版（不用 Cloudflare 也能跑）：

```powershell
npm ci
npm run build
npm run build:game      # 编译规则引擎到 server-dist/game.js
node server-game.js     # 默认 8000 端口
```

Worker 版（线上真正跑的）：

```powershell
npm run build           # 重新生成 out/（改过前端后必须执行）
cd worker
npm install
npx wrangler dev        # 默认 http://127.0.0.1:8787
```

自动化测试：

```powershell
node test-server.js        # 房间/权限/计分协议测试
node test-reconnect.js     # 掉线重连测试
node test-authoritative.js # 服务器权威裁决测试（压不住必须由服务器改判垫牌）
node e2e-room.js           # 浏览器 E2E（建房→加入→开局→出牌→刷新重连）
node probe-online.js       # 线上服务器行为探测（需配 URL 环境变量）
```

> 端口可用环境变量改：`$env:PORT=8080; node server-game.js`
>
> 测试公网时需要走代理（国内直连 Cloudflare 不通）：
> `$env:URL='wss://tianjiu.duobirenxiong.cc.cd/ws'; $env:HTTPS_PROXY='http://127.0.0.1:7890'; node test-server.js`

---

## 2. 部署到 Cloudflare（免费、不用信用卡、永久网址）

### 2.1 前置

- 一个 Cloudflare 账号（免费计划够用，不需要信用卡）
- 域名托管在 Cloudflare（这里用的是 `duobirenxiong.cc.cd`）
- 安装 wrangler 并登录：

```powershell
cd worker
npm install
npx wrangler login
```

### 2.2 部署

```powershell
cd worker
npx wrangler deploy
```

输出里会显示：

```
Deployed tianjiu triggers
  tianjiu.duobirenxiong.cc.cd (custom domain)
```

自定义域名在 `worker/wrangler.toml` 里配：

```toml
[[routes]]
pattern = "tianjiu.duobirenxiong.cc.cd"
custom_domain = true
```

证书由 Cloudflare 自动签发，第一次部署后等几十秒生效。

### 2.3 验证

```powershell
curl https://tianjiu.duobirenxiong.cc.cd/health
# ok
curl https://tianjiu.duobirenxiong.cc.cd/api/stats
# {"rooms":0,"players":0}
```

### 2.4 之后的更新

改完代码后：

```powershell
npm run build           # 改过前端的话
cd worker && npx wrangler deploy
```

---

## 3. 开始联机

1. 每个人用手机浏览器打开 `https://tianjiu.duobirenxiong.cc.cd`
2. 输入昵称
3. 一个人点「创建房间」，把顶部的 **4 位房间码** 发给朋友
4. 朋友输入房间码点「加入」
5. 房主点「开始游戏」，四家由真人 + AI 自动补位

同一台服务器支持**多个房间同时开打**，不同朋友群互不影响。

---

## 4. 限制与说明

- 服务器权威：出牌校验、AI 出牌、发牌、算分都在服务器，客户端改状态无效
- 4 位房间码，最多同时 100 个房间
- 只有房主能点「开始游戏」；房主退出后，房主身份自动转给房间里其他有座位的人
- 玩家掉线后座位立即由 AI 接管，重连回到原座位会恢复真人控制
- 没有账号系统，知道网址的人都能加入；适合朋友之间玩，不要发到大流量社区
- 免费额度：Workers 每天 10 万请求、Durable Objects 每天 10 万请求 + 13,000 GB-s 计算时间，朋友局完全够用
- 想恢复纯局域网模式：运行 `npm run start:lan`（`server.js`），打开 `http://本机IP:3000`

---

## 5. 其他部署方式（备用）

仓库根目录的 `Dockerfile` 仍然可用，任何支持 Docker 的平台都能跑 `node server-game.js`，端口 `8000`，健康检查 `/health`。
注意：`out/` 已经提交进仓库，镜像里不再执行 `npm ci` / `next build`。

---

## 6. 常见问题

**房间码提示“房间不存在或已结束”**

- 确认房主没有关掉页面、房间码没输错
- 空房间只保留 2 分钟；房主退出太久后房间会被回收，重新创建即可

**加入后一直显示“等待房主开始游戏…”**

- 只有房主能开始，等建房的人点「开始游戏」即可
- 如果房主自己刷新了页面，他从大厅点「回到刚才的房间」回来，房主身份会恢复

**刷新后想回到牌桌**

- 大厅里有「回到刚才的房间 XXXX」按钮，点一下即可
- 如果房间已结束，会提示房间不存在，重新创建或加入新房间

**手机打不开网址**

- 试 `https://tianjiu.duobirenxiong.cc.cd`（不是 `workers.dev`，后者国内被污染）
- 换网络（移动/联通/电信有时差别很大）
