@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo ============================================
echo  Desktop Jam - auf GitHub hochladen + Release
echo ============================================
echo.

where git >nul 2>&1
if errorlevel 1 goto nogit
where gh >nul 2>&1
if errorlevel 1 goto nogh
where node >nul 2>&1
if errorlevel 1 goto nonode

for /f "delims=" %%V in ('node -p "require('./package.json').version"') do set "VER=%%V"
set "TAG=v!VER!"
echo Version: !VER!
echo.

rem 1) Bei GitHub anmelden (nur beim ersten Mal, oeffnet den Browser)
gh auth status >nul 2>&1
if errorlevel 1 (
  echo Schritt 1/5: Bei GitHub anmelden - folge den Anweisungen im Browser.
  gh auth login --hostname github.com --git-protocol https --web
  if errorlevel 1 goto fail
) else (
  echo Schritt 1/5: Bei GitHub bereits angemeldet.
)
gh auth setup-git >nul 2>&1

rem 2) Lokales Git-Repository anlegen
echo Schritt 2/5: Lokales Repository vorbereiten
if not exist ".git" (
  git init -b main
  if errorlevel 1 goto fail
)

git config user.name >nul 2>&1
if errorlevel 1 git config user.name "Elias Thamm"
git config user.email >nul 2>&1
if errorlevel 1 (
  for /f "delims=" %%L in ('gh api user --jq .login') do set "GHLOGIN=%%L"
  for /f "delims=" %%I in ('gh api user --jq .id') do set "GHID=%%I"
  git config user.email "!GHID!+!GHLOGIN!@users.noreply.github.com"
)

rem 3) Alle Projektdateien committen (.gitignore filtert node_modules, dist usw.)
echo Schritt 3/5: Dateien committen
git add -A
git diff --cached --quiet
if errorlevel 1 (
  git commit -m "Desktop Jam !VER!"
  if errorlevel 1 goto fail
) else (
  echo Keine neuen Aenderungen.
)

rem 4) Privates Repository auf GitHub anlegen bzw. aktualisieren
echo Schritt 4/5: Code auf GitHub hochladen
git remote get-url origin >nul 2>&1
if errorlevel 1 (
  gh repo create desktop-jam --private --source=. --remote=origin --push --description "Teile den Sound deines Rechners live als Jam - andere treten per Code bei."
  if errorlevel 1 goto fail
) else (
  git push -u origin main
  if errorlevel 1 goto fail
)

rem 5) Release mit der EXE erstellen
echo Schritt 5/5: Release !TAG! erstellen
if not exist "dist\DesktopJam.exe" (
  echo dist\DesktopJam.exe fehlt - wird jetzt gebaut ...
  goto build
)
choice /c JN /t 15 /d N /m "EXE vor dem Release neu bauen (empfohlen nach Code-Aenderungen)"
if errorlevel 2 goto release

:build
call build-exe.bat
cd /d "%~dp0"
if not exist "dist\DesktopJam.exe" goto fail
findstr /x "OK" build-result.txt >nul 2>&1
if errorlevel 1 goto fail

:release
for /f "delims=" %%H in ('powershell -NoProfile -Command "(Get-FileHash 'dist\DesktopJam.exe' -Algorithm SHA256).Hash.ToLower()"') do set "HASH=%%H"
> "dist\DesktopJam.exe.sha256" echo !HASH!  DesktopJam.exe

gh release view "!TAG!" >nul 2>&1
if errorlevel 1 (
  echo Lade die EXE hoch - das kann je nach Internet ein paar Minuten dauern ...
  gh release create "!TAG!" "dist\DesktopJam.exe" "dist\DesktopJam.exe.sha256" --title "Desktop Jam !VER!" --notes-file RELEASE-NOTES.md --target main
  if errorlevel 1 goto fail
) else (
  echo Release !TAG! gibt es schon - die EXE darin wird ersetzt.
  echo Fuer ein neues Release vorher "version" in package.json erhoehen.
  gh release upload "!TAG!" "dist\DesktopJam.exe" "dist\DesktopJam.exe.sha256" --clobber
  if errorlevel 1 goto fail
)

echo.
for /f "delims=" %%U in ('gh repo view --json url --jq .url') do echo Fertig: %%U/releases/tag/!TAG!
gh release view "!TAG!" --web >nul 2>&1
echo.
pause
exit /b 0

:nogit
echo Git ist nicht installiert. Installieren mit:
echo     winget install --id Git.Git -e
echo Danach dieses Fenster schliessen und die Datei erneut starten.
goto failed

:nogh
echo Die GitHub-CLI (gh) ist nicht installiert. Installieren mit:
echo     winget install --id GitHub.cli -e
echo Danach dieses Fenster schliessen und die Datei erneut starten.
goto failed

:nonode
echo Node.js wurde nicht gefunden (https://nodejs.org).
goto failed

:fail
echo.
echo Es ist ein Fehler aufgetreten - siehe Meldung oben.

:failed
echo.
pause
exit /b 1
