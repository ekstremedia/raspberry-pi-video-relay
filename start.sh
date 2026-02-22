#!/usr/bin/env bash
set -e

cd "$(dirname "$0")"

# Copy .env from example if it doesn't exist
if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example — edit it to customize settings."
fi

echo "Building and starting Video Relay..."
docker compose up -d --build

echo ""
echo "==================================="
echo "  Video Relay is running!"
echo "==================================="
echo ""
echo "  Control Panel:  http://$(hostname -I | awk '{print $1}'):${WEB_PORT:-8080}"
echo "  RTMP Ingest:    rtmp://$(hostname -I | awk '{print $1}'):${RTMP_PORT:-1935}/incoming"
echo "  HLS Playback:   http://$(hostname -I | awk '{print $1}'):${HLS_PORT:-8888}/live"
echo ""
echo "Push a stream to the RTMP ingest URL to get started."
