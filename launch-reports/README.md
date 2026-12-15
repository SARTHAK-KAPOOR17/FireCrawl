# Launch checks (14 December 2026)

All runs were on one Windows development machine, with MongoDB and Redis in Docker Desktop. Treat the numbers as a baseline for this setup, not as production capacity.

## Load test (autocannon): `load.json`, `load-jobs.json`

The API ran in production mode (`NODE_ENV=production`) with the per-IP API limit turned off, because all 100 connections come from one address.

```
npx autocannon -c 100 -d 10 -j http://localhost:5001/health > launch-reports/load.json
npx autocannon -c 100 -d 10 -j -H "Authorization=Bearer <token>" "http://localhost:5001/jobs?limit=10" > launch-reports/load-jobs.json
```

| Endpoint | Requests/s | Avg latency | p99 latency | Errors / non-2xx |
| :--- | ---: | ---: | ---: | :---: |
| `GET /health` (no database) | 6,291 | 15 ms | 42 ms | 0 / 0 |
| `GET /jobs?limit=10` (signed in, 3 database queries) | 317 | 311 ms | 570 ms | 0 / 0 |

On this machine, MongoDB in Docker Desktop answers about 2,400 simple queries per second from the host, which caps the database-backed endpoint. On a server next to its database, expect much more. The jobs list now has a `{ userId, createdAt }` index so it stays fast as users add jobs.

## Speed and quality (Lighthouse 13.8): `lighthouse.report.html`, `lighthouse.report.json`

Run against the production client build (`vite build` and `vite preview`), sign-in page, mobile emulation:

```
npx lighthouse http://localhost:4173/login --output json --output html --output-path launch-reports/lighthouse
```

| Performance | Accessibility | Best practices | SEO |
| :---: | :---: | :---: | :---: |
| 100 | 100 | 100 | 100 |

First and largest contentful paint 0.8 s, total blocking time 50 ms, layout shift 0. The only open item is the optional "agentic browsing" ARD manifest (`/.well-known/ard.json`).

## Secret scan (gitleaks, official Docker image): `gitleaks.json`

```
docker run --rm -v "<repo>:/repo" ghcr.io/gitleaks/gitleaks:latest git /repo -v --redact --report-path /repo/launch-reports/gitleaks.json
```

38 commits scanned: **no leaks found**. The changes in this commit were also scanned as staged files before committing. `.env` files are git-ignored and were never committed. Only `.env.example` files with placeholders are tracked.
