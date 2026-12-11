@echo off
chcp 65001 >nul
title Antigravity add Model - Estado del Sistema
cd /d "%~dp0"

echo.
where node >nul 2>&1
if %ERRORLEVEL%==0 (
    node "%~dp0scripts\surgical-patcher.mjs" status
) else (
    "C:\Program Files\nodejs\node.exe" "%~dp0scripts\surgical-patcher.mjs" status
)
echo.
pause
