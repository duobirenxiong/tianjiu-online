# 天九 · 公网联机部署指南（房间码版）

现在的架构是**服务器权威**：牌局和 AI 全部跑在服务器上，所有人（包括建房间的人）都只是浏览器客户端。

- 一个服务同时提供静态页面和 WebSocket，**不需要 Cloudflare，也不需要任何人当"主机"**
- 一个人点「创建房间」→ 得到 4 位房间码 → 朋友输入房间码加入
- 手机浏览器打开网址即可玩，不用装 APK
- 掉线/锁屏/刷新后，用房间码可以回到原来的座位；座位会暂时由 AI 接管，牌局不会卡住

```
浏览器 A ┐
浏览器 B ┼──wss──> Koyeb: server-game.js（牌局 + AI + 房间）
浏览器 C ┘              └── 同一端口返回 out/ 静态页面
```

---

## 0. 本地验证

```powershell
npm ci
npm run build
npm run build:game      # 编译规则引擎到 server-dist/game.js
node server-game.js     # 默认 8000 端口
```

打开 `http://localhost:8000`：

1. 输入昵称 → 创建房间，顶部会显示「房间码 1234」
2. 再开一个无痕窗口 → 输入昵称 → 输入房间码 → 加入
3. 房主点「开始游戏」，两边同步出牌
4. 刷新任一窗口 → 大厅点「回到刚才的房间 1234」→ 回到牌桌

> 端口可用环境变量改：`$env:PORT=8080; node server-game.js`

---

## 1. 把代码放到 GitHub

Koyeb 从 GitHub 仓库构建最省事。

1. 安装 Git 或 GitHub Desktop
2. 新建一个 GitHub 仓库（私有也可以）
3. 在本目录执行：

```powershell
git init
git add .
git commit -m "deploy tianjiu"
git branch -M main
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git push -u origin main
```

`.gitignore` 已排除 `node_modules/`、`.next/`、`out/`，不用提交。

---

## 2. 部署到 Koyeb（一个服务就够）

1. 登录 <https://app.koyeb.com>
2. **Create Service → GitHub** → 选择仓库
3. 配置：
   - **Builder**：Dockerfile（仓库根目录已提供）
   - **Port**：`8000`
   - **Health check path**：`/health`
   - **Instance**：Free / 最低配
   - **Region**：Singapore（离国内较近）或 Frankfurt
4. Deploy，等到状态 Healthy

得到地址，例如：

```
https://tianjiu-xxxx.koyeb.app
```

验证：

```powershell
curl https://tianjiu-xxxx.koyeb.app/health
# ok
curl https://tianjiu-xxxx.koyeb.app/api/stats
# 返回当前房间数、连接数
```

`PORT` 由 Koyeb 注入，不要手动设置。

---

## 3. 开始联机

把这个网址直接发给朋友（微信里点开即可）：

```
https://tianjiu-xxxx.koyeb.app
```

1. 每个人输入昵称
2. 一个人点「创建房间」，把顶部的 **4 位房间码** 发给朋友
3. 朋友输入房间码点「加入」
4. 房主点「开始游戏」，四家由真人 + AI 自动补位

同一台服务器支持**多个房间同时开打**，不同朋友群互不影响。

---

## 4. 可选：绑定自己的域名

Koyeb 服务 → **Settings → Domains** → 添加 `game.example.com`，按提示在域名服务商处加 CNAME。Koyeb 会自动签发 HTTPS 证书，WebSocket 也会自动走 `wss://`，前端无需改配置（同源连接）。

---

## 5. 架构说明 / 限制

- 服务器权威：出牌校验、AI 出牌、发牌、算分都在服务器，客户端改状态无效
- 4 位房间码，最多同时几百个房间（空房间 2 分钟后回收）
- 只有房主能点「开始游戏」；房主退出后，房主身份自动转给房间里其他有座位的人
- 玩家掉线后座位立即由 AI 接管，重连回到原座位会恢复真人控制
- 没有账号系统，知道网址的人都能加入；适合朋友之间玩，不要发到大流量社区
- Koyeb 免费实例空闲可能休眠，第一条连接会慢几秒，被访问后自动唤醒

---

## 6. 常见问题

**房间码提示"房间不存在或已结束"**

- 确认房主没有关掉页面、房间码没输错
- 空房间只保留 2 分钟；房主退出太久后房间会被回收，重新创建即可

**加入后一直显示"等待房主开始游戏…"**

- 只有房主能开始，等建房的人点「开始游戏」即可
- 如果房主自己刷新了页面，他从大厅点「回到刚才的房间」回来，房主身份会恢复

**刷新后想回到牌桌**

- 大厅里有「回到刚才的房间 XXXX」按钮，点一下即可
- 如果房间已结束，会提示房间不存在，重新创建或加入新房间

**Koyeb 冷启动很慢**

- 免费实例空闲后会休眠，第一次打开等 5~10 秒；之后会保持一段时间

**想恢复纯局域网模式**

- 运行原来的 `npm run start:lan`（`server.js`），打开 `http://本机IP:3000`
- 公网改动不影响局域网路径，`server-public.js` 已不再使用，可以删除
