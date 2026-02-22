#!/usr/bin/env bash
set -e

cd "$(dirname "$0")"

echo "Stopping Video Relay..."
docker compose down
echo "Stopped."
