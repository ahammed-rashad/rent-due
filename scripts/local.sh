#!/usr/bin/env bash
# Run the Landlord (:8080) and the Agent (:8081) on your machine.
# MOCK_BRAIN=1 bash scripts/local.sh   -> free test run with no Claude calls
set -euo pipefail
cd "$(dirname "$0")/.."
export RENT_SECRET="${RENT_SECRET:-dev-secret}" CHECKPOINT_CMD="${CHECKPOINT_CMD-}"
PORT=8080 AGENT_URL=http://localhost:8081 node landlord/server.js &
LANDLORD=$!
trap 'kill $LANDLORD $AGENT 2>/dev/null' EXIT
sleep 0.5
PORT=8081 LANDLORD_URL=http://localhost:8080 node agent/server.js &
AGENT=$!
echo "Dashboard: http://localhost:8080"
wait
