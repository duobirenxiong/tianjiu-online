@echo off
chcp 65001 >nul
echo ========================================
echo   天九 LAN Server - Windows局域网测试版
echo ========================================
echo.
echo 正在检查Node.js...
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [错误] 未检测到Node.js，请先安装: https://nodejs.org/
    echo 下载LTS版本，安装时勾选"Add to PATH"
    pause
    exit /b 1
)
echo Node.js已安装.
echo.
echo 正在安装依赖...
if not exist node_modules (
    call npm install
    if %errorlevel% neq 0 (
        echo [错误] npm install失败
        pause
        exit /b 1
    )
)
echo.
echo 正在启动服务器...
echo 其他机器请在浏览器中访问 http://本机IP:3000
echo.
node server.js
pause
