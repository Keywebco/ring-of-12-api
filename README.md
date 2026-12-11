# ring-of-12-api

Node.js + Express backend for the Ring of 12 — the 12-archetype AI perspective tool with Agent Zero synthesis. It serves the twelve archetype perspectives combined through Agent Zero's truth verification.

This is a backend API, not a website — there is no GitHub Pages site.

## Live service

Deployed on Render via `render.yaml` (web service `ring-of-12-api`, Node runtime, `npm install` build, `node server.js` start, port 3000). Providers are tried in a fixed chain — OpenRouter free, MiMo, DeepSeek, Gemini (Grok and DeepAI were removed Dec 11, 2026) — each skipped when its key is not set; Fireworks stays as a legacy last leg until the chain is proven live. No Emergent host is referenced anywhere. Environment variables: `MIMO_API_KEY`, `DEEPSEEK_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `FIREWORKS_API_KEY` (legacy backup).

## What's here

- `server.js` — the Express server (entry point)
- `start.js` — alternate start script
- `astris-route.js` — the Astris route
- `package.json` — dependencies (`express`, `cors`), Node >= 18
- `render.yaml` — Render deployment configuration

Part of the [NextXus Federation](https://next-xus.net/).
