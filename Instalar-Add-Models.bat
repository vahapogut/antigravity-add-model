@echo off
chcp 65001 >nul
title Antigravity add Model - Instalar Parche
cd /d "%~dp0"

echo.
echo Verificando si Antigravity 2.0 esta cerrado...
tasklist /FI "IMAGENAME eq Antigravity.exe" 2>nul | find /I "Antigravity.exe" >nul
if %ERRORLEVEL%==0 (
    echo.
    echo [AVISO] Antigravity 2.0 todavia esta abierto.
    echo         Cierra Antigravity por completo ^(tambien en la bandeja del sistema junto al reloj^).
    echo.
    choice /C SN /M "Deseas que cierre Antigravity.exe y language_server.exe automaticamente ahora"
    if errorlevel 2 (
        echo Cancelado por el usuario. Cierra Antigravity manualmente y vuelve a ejecutar este archivo.
        pause
        exit /b 1
    )
    taskkill /IM Antigravity.exe /F >nul 2>&1
    taskkill /IM language_server.exe /F >nul 2>&1
    timeout /t 2 /nobreak >nul
)

echo.
where node >nul 2>&1
if %ERRORLEVEL%==0 (
    node "%~dp0scripts\surgical-patcher.mjs" install
) else (
    "C:\Program Files\nodejs\node.exe" "%~dp0scripts\surgical-patcher.mjs" install
)
echo.
pause
