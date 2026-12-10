# ---------- 构建阶段：编译前端 + 规则引擎 ----------
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build \
 && npm run build:game

# ---------- 运行阶段：只保留静态文件 + 服务端脚本 ----------
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production

# 权威服务器只需要 ws 一个运行时依赖
COPY server-package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund

COPY server-game.js ./
COPY --from=build /app/out ./out
COPY --from=build /app/server-dist ./server-dist

# Koyeb 会注入 PORT，默认 8000
EXPOSE 8000
CMD ["node", "server-game.js"]
