#!/bin/bash

set -e

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "🔍 Checking prerequisites..."

# Check if pnpm is installed (required for workspaces)
if ! command -v pnpm &> /dev/null; then
  echo "❌ pnpm is not installed. Please install it with:"
  echo "   npm install -g pnpm"
  exit 1
fi

echo "✅ pnpm is installed"

# Check if Bun is installed (required for backend)
if ! command -v bun &> /dev/null; then
  echo "❌ Bun is not installed. Please install it from https://bun.sh"
  exit 1
fi

source "$REPO_ROOT/scripts/lib/bun-version.sh"
BUN_SUPPORTED_FLOOR="$(sed -n 's/^ARG BUN_MIN_VERSION=//p' "$REPO_ROOT/Dockerfile" | head -1)"
BUN_VERSION_OUTPUT="$(bun --version 2>&1)" || BUN_VERSION_OUTPUT=""
BUN_VERSION="$(parse_bun_version_output "$BUN_VERSION_OUTPUT")"

if [ -z "$BUN_SUPPORTED_FLOOR" ] || ! is_supported_bun_version "$BUN_VERSION"; then
  echo "❌ Bun ${BUN_VERSION:-unknown} is not supported; Bun >=${BUN_SUPPORTED_FLOOR:-unknown} is required. Please upgrade it with:"
  echo "   bun upgrade"
  exit 1
fi

echo "✅ Bun ${BUN_VERSION} is installed"

# Check if Git is installed
if ! git --version &> /dev/null; then
  echo "❌ Git is not installed. Please install Git and try again."
  exit 1
fi

echo "✅ Git is installed"

# Check if OpenCode TUI is installed
if ! opencode --version &> /dev/null; then
  echo "❌ OpenCode TUI is not installed. Please install it with:"
  echo "   curl -fsSL https://opencode.ai/v2/install | bash"
  exit 1
fi

source "$REPO_ROOT/scripts/lib/opencode-release.sh"
OPENCODE_SUPPORTED_FLOOR="$(sed -n 's/^ARG OPENCODE_MIN_VERSION=//p' "$REPO_ROOT/Dockerfile" | head -1)"
OPENCODE_VERSION_OUTPUT="$(opencode --version 2>&1)" || OPENCODE_VERSION_OUTPUT=""
OPENCODE_VERSION="$(parse_opencode_version_output "$OPENCODE_VERSION_OUTPUT")"

if [ -z "$OPENCODE_SUPPORTED_FLOOR" ] || ! is_supported_opencode_version "$OPENCODE_VERSION"; then
  echo "❌ OpenCode ${OPENCODE_VERSION:-unknown} is not supported; OpenCode $(supported_opencode_range) is required. Please install it with:"
  echo "   curl -fsSL https://opencode.ai/v2/install | bash"
  exit 1
fi

echo "✅ OpenCode TUI is installed"

# Create workspace directory if it doesn't exist
WORKSPACE_PATH="./workspace"
if [ ! -d "$WORKSPACE_PATH" ]; then
  echo "📁 Creating workspace directory at $WORKSPACE_PATH..."
  mkdir -p "$WORKSPACE_PATH/repos"
  echo "✅ Workspace directory created"
else
  echo "✅ Workspace directory exists"
fi

# Install dependencies using pnpm (handles workspaces)
echo "📦 Installing dependencies..."
pnpm install

echo "✅ Dependencies installed"

# Copy environment file if it doesn't exist
if [ ! -f ".env" ]; then
  echo "📝 Creating environment file..."
  cp .env.example .env
  echo "✅ Environment file created from .env.example"
else
  echo "✅ Environment file exists"
fi

echo "✅ Dev environment ready!"
echo ""
echo "🚀 To start development:"
echo "   pnpm dev              # Start both backend and frontend"
echo "   pnpm dev:backend      # Start backend only"
echo "   pnpm dev:frontend     # Start frontend only"
