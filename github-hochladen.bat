@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo ============================================
echo  Desktop Jam - GitHub-Repository anlegen
echo ============================================
echo.

where git >nul 2>&1
if errorlevel 1 goto nogit
where gh >nul 2>&1
if errorlevel 1 goto nogh

rem 1) Bei GitHub anmelden (nur beim ersten Mal, oeffnet den Browser)
gh auth status >nul 2>&1
if errorlevel 1 (
  echo Schritt 1/4: Bei GitHub anmelden - folge den Anweisungen im Browser.
  gh auth login --hostname github.com --git-protocol https --web
  if errorlevel 1 goto fail
) else (
  echo Schritt 1/4: Bei GitHub bereits angemeldet.
)
gh auth setup-git >nul 2>&1

rem 2) Lokales Git-Repository anlegen
echo Schritt 2/4: Lokales Repository vorbereiten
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
echo Schritt 3/4: Dateien committen
git add -A
git diff --cached --quiet
if errorlevel 1 (
  git commit -m "Desktop Jam v0.6.2"
  if errorlevel 1 goto fail
) else (
  echo Keine neuen Aenderungen.
)

rem 4) Privates Repository auf GitHub anlegen und hochladen
echo Schritt 4/4: Auf GitHub hochladen
git remote get-url origin >nul 2>&1
if errorlevel 1 (
  gh repo create desktop-jam --private --source=. --remote=origin --push --description "Teile den Sound deines Rechners live als Jam - andere treten per Code bei."
  if errorlevel 1 goto fail
) else (
  git push -u origin main
  if errorlevel 1 goto fail
)

echo.
for /f "delims=" %%U in ('gh repo view --json url --jq .url') do echo Fertig: %%U
gh repo view --web >nul 2>&1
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

:fail
echo.
echo Es ist ein Fehler aufgetreten - siehe Meldung oben.

:failed
echo.
pause
exit /b 1
