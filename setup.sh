#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

echo "=== Jarvis Command Setup ==="

# 1. Check Node.js and npm
if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js is not installed. Please install Node.js 20+ (22 recommended)."
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Warning: Detected Node.js v$(node -v). Node.js 20+ is recommended."
else
  echo "[OK] Node.js $(node -v)"
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "Error: npm is not installed."
  exit 1
fi
echo "[OK] npm $(npm -v)"

# 2. Prepare .env from .env.example without overwriting existing secrets
if [ ! -f ".env" ]; then
  if [ -f ".env.example" ]; then
    cp .env.example .env
    echo "[CREATED] .env from .env.example"
  else
    echo "Warning: .env.example not found; skipping .env creation."
  fi
else
  echo "[OK] Existing .env preserved"
fi

# 3. Install dependencies
echo "Installing npm packages..."
npm install

# 4. Run TypeScript check
echo "Running TypeScript typecheck (npm run lint)..."
npm run lint

# 5. Detect optional local/LAN integrations
echo ""
echo "=== Optional Runtime Checks ==="
if command -v claude >/dev/null 2>&1; then
  echo "[OK] Claude Code CLI detected: $(claude --version 2>/dev/null || echo 'installed')"
else
  echo "[INFO] Local 'claude' CLI not found on PATH (use OpenRouter, Ollama Local/Cloud, Anthropic API, or Gemini 4)."
fi

if command -v ollama >/dev/null 2>&1; then
  echo "[OK] Ollama detected: $(ollama --version 2>/dev/null || echo 'installed')"
else
  echo "[INFO] Local 'ollama' CLI not found on PATH (remote LAN Ollama or Ollama Cloud can still be configured in .env)."
fi

if command -v docker >/dev/null 2>&1; then
  echo "[OK] Docker detected: $(docker --version)"
else
  echo "[INFO] Docker not found locally."
fi

if [ -f ".env" ]; then
  if grep -qE '^GEMINI_API_KEY="?(MY_GEMINI_API_KEY|"")?' .env; then
    echo "[ACTION NEEDED] Set GEMINI_API_KEY for the Gemini Agent and speech transcription. Gemini TTS uses the separate GEMINI_TTS_API_KEY."
  fi
  if grep -qE '^JARVIS_TOKEN_ENCRYPTION_KEY=""' .env; then
    echo "[NOTE] Generate JARVIS_TOKEN_ENCRYPTION_KEY (openssl rand -base64 32) before persisting OAuth MCP tokens."
  fi
fi

echo ""
echo "=== Setup Complete ==="
echo "Next steps:"
echo "  1. Review .env and add the provider keys you intend to use (GEMINI_API_KEY for Agent/STT; GEMINI_TTS_API_KEY for Gemini TTS)."
echo "  2. For production, set JARVIS_APP_PASSWORD_HASH, JARVIS_SESSION_SECRET, JARVIS_PUBLIC_URL, and JARVIS_TOKEN_ENCRYPTION_KEY."
echo "  3. Start development server: npm run dev"
echo "  4. Or run in Docker:         docker compose up -d --build"
echo "  5. Open http://localhost:3000 (or http://<host>:8087 in Docker)"
