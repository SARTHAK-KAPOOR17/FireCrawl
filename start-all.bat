@echo off
title FireCrawl Launcher
echo ===================================================
echo Starting FireCrawl Distributed Scraping Platform...
echo ===================================================

echo [1/4] Ensuring Docker containers (Redis & MongoDB) are running...
docker compose -f docker-compose.dev.yml up -d

echo [2/4] Starting Backend API Gateway (Port 5000)...
start "FireCrawl - Backend API" cmd /k "npm run dev:server"

echo [3/4] Starting Scraping Worker Pool...
start "FireCrawl - Worker Engine" cmd /k "npm run dev:worker"

echo [4/4] Starting React Frontend Dashboard (Port 5173)...
start "FireCrawl - Frontend UI" cmd /k "npm run dev:client"

echo.
echo All services launched! Waiting 3 seconds before opening browser...
timeout /t 3 >nul

echo Opening browser at http://localhost:5173...
start http://localhost:5173

echo ===================================================
echo FireCrawl is running!
echo ===================================================
pause
