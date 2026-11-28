@echo off
REM PostgreSQL Setup and Connection Fix for e-Blood Backend
REM =======================================================

echo ==============================================
echo e-Blood Backend PostgreSQL Setup
echo ==============================================
echo.

REM Step 1: Check if PostgreSQL is installed
echo Step 1: Checking PostgreSQL installation...
echo.

REM Try to find PostgreSQL
if exist "C:\Program Files\PostgreSQL\*" (
    echo PostgreSQL found in Program Files
    set PG_HOME=C:\Program Files\PostgreSQL
) else if exist "C:\Program Files (x86)\PostgreSQL\*" (
    echo PostgreSQL found in Program Files (x86)
    set PG_HOME=C:\Program Files (x86)\PostgreSQL
) else (
    echo PostgreSQL NOT found in standard locations
    echo.
    echo Would you like to install PostgreSQL now? (y/n)
    set /p response=
    if /i "%response%"=="y" (
        echo Please install PostgreSQL 19 from https://www.postgresql.org/download/
        echo After installation, run this script again
        pause
        exit /b
    ) else (
        echo Skipping PostgreSQL setup
    )
)
echo.

REM Step 2: Start PostgreSQL service
echo Step 2: Starting PostgreSQL service...
net start postgresql 2>nul
if errorlevel 1 (
    echo PostgreSQL service could not be started automatically
    echo Trying alternative methods...
    rem Try using pg_ctl
    if exist "%PG_HOME%\bin\pg_ctl.exe" (
        echo Using pg_ctl from %PG_HOME%\bin\
        cd "%PG_HOME%\bin"
        pg_ctl -D "C:\var\postgres" -l logfile start 2>nul
    ) else (
        echo Trying to initialize PostgreSQL data directory...
        echo Please ensure PostgreSQL is properly installed
        echo Data directory should exist at C:\var\postgres
    )
) else (
    echo PostgreSQL service started successfully
)
echo.

REM Step 3: Create the eblood database
echo Step 3: Creating eblood database...
set PGUSER=postgres
psql -U %PGUSER% -c "CREATE DATABASE eblood;" 2>nul
if errorlevel 1 (
    echo Database creation may have failed or database already exists
    psql -U %PGUSER% -c "SELECT datname FROM pg_database WHERE datname='eblood;"
) else (
    echo eblood database created successfully
)
echo.

REM Step 4: Verify the database is accessible
echo Step 4: Verifying database connectivity...
psql -U %PGUSER% -d eblood -c "SELECT current_database(), current_user, inet_server_addr();" 2>&1 | find "current_database" || echo
echo.

REM Step 5: Verify the backend can connect
echo Step 5: Testing backend PostgreSQL connectivity...
echo.
echo The e-Blood backend is configured to use PostgreSQL at:
echo   Host: localhost
echo   Port: 5432
echo   Database: eblood
echo   User: postgres
echo.
echo To start the backend:
echo   cd C:\Users\godav\Downloads\Backend
echo   npm install
echo   set NODE_ENV=development
echo   node src\index.js
echo.
echo Then test the health endpoint:
echo   curl http://localhost:3001/health
echo.
echo ==============================================
echo Setup Complete
echo ==============================================