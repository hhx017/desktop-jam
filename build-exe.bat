@echo off
setlocal
cd /d "%~dp0"
set LOG=build-log.txt
del build-result.txt 2>nul

echo ============================================
echo  Desktop Jam - einzelne EXE wird gebaut
echo  Das dauert ein paar Minuten. Bitte warten.
echo ============================================
echo [%date% %time%] Start > "%LOG%"

rem Die alte EXE laesst sich nicht ersetzen, solange die App laeuft
tasklist /FI "IMAGENAME eq DesktopJam.exe" 2>nul | find /I "DesktopJam.exe" >nul
if not errorlevel 1 goto running

node --version >> "%LOG%" 2>&1
if errorlevel 1 goto nonode

echo Schritt 1/2: Abhaengigkeiten pruefen (npm install)
echo --- npm install --- >> "%LOG%"
call npm install >> "%LOG%" 2>&1
if errorlevel 1 goto fail

echo Schritt 2/2: EXE bauen (npm run dist:portable)
echo --- npm run dist:portable --- >> "%LOG%"
call npm run dist:portable >> "%LOG%" 2>&1
if errorlevel 1 goto fail
if not exist "dist\DesktopJam.exe" goto fail

echo [%date% %time%] Fertig >> "%LOG%"
echo OK> build-result.txt
echo.
echo Fertig: dist\DesktopJam.exe
timeout /t 6 >nul
exit /b 0

:running
echo Desktop Jam laeuft noch. >> "%LOG%"
echo.
echo Desktop Jam laeuft noch. Bitte die App zuerst beenden
echo (auch im Infobereich neben der Uhr nachsehen) und dann
echo diese Datei noch einmal starten.
goto failed

:nonode
echo Node.js wurde nicht gefunden. >> "%LOG%"
echo Node.js wurde nicht gefunden.

:fail
echo [%date% %time%] Fehler >> "%LOG%"
echo.
echo Build fehlgeschlagen. Details stehen in build-log.txt

:failed
echo FEHLER> build-result.txt
timeout /t 15 >nul
exit /b 1
