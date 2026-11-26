#!/bin/sh
# Push the code to both Sprites and (re)create their services.
# Reads .env: RENT_SECRET, ADMIN_KEY, and ANTHROPIC_GATEWAY_URL (without it, the brain is mocked).
# Usage: scripts/deploy.sh            push code + restart services
#        scripts/deploy.sh --reset    also wipe the game state (fresh agent, 100 credits)
set -e
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$PATH"
. ./.env

LANDLORD=rentdue-landlord
AGENT=rentdue-agent
L=$(sprite info -s $LANDLORD | awk '/^URL:/ {print $2}')
A=$(sprite info -s $AGENT | awk '/^URL:/ {print $2}')

if [ -n "$ANTHROPIC_GATEWAY_URL" ]; then BRAIN="ANTHROPIC_GATEWAY_URL=$ANTHROPIC_GATEWAY_URL"; else BRAIN="MOCK_BRAIN=1"; echo "No ANTHROPIC_GATEWAY_URL in .env: using the mock brain."; fi

STAGE=$(mktemp -d)
rsync -a --exclude node_modules --exclude landlord/data --exclude agent/data --exclude .env ./ "$STAGE/"

for S in $LANDLORD $AGENT; do
  echo "→ pushing to $S"
  sprite file push -s $S -p -r "$STAGE/" /home/sprite/rent-due/ > /dev/null
done
rm -rf "$STAGE"

if [ "$1" = "--reset" ]; then
  sprite exec --no-stdin -s $LANDLORD -- rm -rf /home/sprite/rent-due/landlord/data
  sprite exec --no-stdin -s $AGENT -- rm -rf /home/sprite/rent-due/agent/data
fi

sprite exec --no-stdin -s $LANDLORD -- sprite-env services delete landlord > /dev/null 2>&1 || true
sprite exec --no-stdin -s $LANDLORD -- sprite-env services create landlord --cmd node --args landlord/server.js \
  --dir /home/sprite/rent-due --http-port 8080 --no-stream \
  --env "PORT=8080,RENT_SECRET=$RENT_SECRET,ADMIN_KEY=$ADMIN_KEY,AGENT_URL=$A,$BRAIN"

sprite exec --no-stdin -s $AGENT -- sprite-env services delete agent > /dev/null 2>&1 || true
sprite exec --no-stdin -s $AGENT -- sprite-env services create agent --cmd node --args agent/server.js \
  --dir /home/sprite/rent-due --http-port 8080 --no-stream \
  --env "PORT=8080,RENT_SECRET=$RENT_SECRET,LANDLORD_URL=$L,$BRAIN"

echo "Landlord: $L"
echo "Agent:    $A"
