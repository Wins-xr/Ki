@ECHO off
SETLOCAL
SET "node=node"
"%node%" "%~dp0ki-launcher.js" %*
SET "ki_exit_code=%ERRORLEVEL%"
IF "%ki_exit_code%"=="9009" (
  IF "%node%"=="node" (
    "%SystemRoot%\System32\where.exe" /Q node
    IF ERRORLEVEL 1 GOTO node_missing
  ) ELSE IF NOT EXIST "%node%" GOTO node_missing
)
EXIT /B %ki_exit_code%
:node_missing
ECHO ki could not find Node.js. Install Node.js 22.19.0 or newer. 1>&2
EXIT /B %ki_exit_code%
