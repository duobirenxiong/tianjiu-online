# 运行时镜像：静态页面 (out/) 和规则引擎 (server-dist/) 已经提交在仓库里，
# 所以镜像里不需要 npm ci / next build，只需要 ws 一个依赖。
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production

# 只装 ws，不读仓库里的 package.json，避免前端锁文件影响服务端构建
RUN printf '{"name":"tianjiu-server","private":true}\n' > package.json \
 && npm install ws --no-audit --no-fund

COPY server-game.js ./
COPY server-dist ./server-dist
COPY out ./out

# 托管平台会注入 PORT，默认 8000
EXPOSE 8000
CMD ["node", "server-game.js"]
