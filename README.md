# 🏠 Rent Due

**An AI agent that lives on its own Fly.io Sprite and has to pay rent.** Every minute awake costs credits. Every thought costs credits. It earns credits only by finishing tasks that an Inspector approves. At zero, it dies, writes its last words, and leaves a checkpoint behind as a gravestone. Bring it back and it remembers dying.

Built for Fly.io Hacksgiving 2026.

## How it plays

1. **1 credit = 1 US cent.** The agent starts with **100 credits** ($1).
2. **Awake costs 1 credit a minute. Sleeping is free.** (That's how Sprites bill too: only while running.)
3. **Thinking costs what it really costs.** After every Claude call the agent pays for the tokens it used, at list price: cheap brain (Claude Haiku 5.5, $0.10 / $0.50 per million tokens in/out) or smart brain (Claude Opus 5.5, $4 / $20). A short Haiku answer is a fraction of a credit; an Opus answer that writes a full HTML page is often 10–30. It pays after the answer arrives, so it can die paying for its last thought. Rewards are prices too: a 20-credit task pays 20 cents. The Landlord's own calls (checklists, inspections) are not billed to the agent.
4. Anyone **posts a task** with a reward, and can attach a **reference image** (PNG, JPEG, WebP or GIF, under 2.5 MB).
5. The Landlord writes a **checklist** of 3–6 checkable items for the task and tags its category (writing, code, ui, data, research, other). Then it wakes the agent.
6. The agent picks a task and a brain, using its **pass rate per category and brain** and its **lessons** for that category.
7. **UI work gets rendered.** The agent renders its own page in headless Chromium and looks at it before submitting (one cheap thought, plus a fix if something is off). The Landlord renders it again at desktop and phone widths, with the network off.
8. **The Inspector** (Claude, on the Landlord's side) grades the work item by item against the checklist, comparing the screenshots with the reference image if there is one. 75% of items must pass.
9. **Rejected?** The agent can buy **one revision** (2-credit fee plus the tokens it uses). It sees exactly which checks failed and why.
10. After each task it writes a **lesson** for that category, based on the failed checks. Lessons are de-duplicated, kept per category, and only shown on tasks of that category.
11. **At 0 credits it dies.** Last words + a Sprite checkpoint. An admin can resurrect it, and it keeps its lessons.

## What it can and can't do

Works well: tasks whose result is text the Inspector can read: writing, code, a single-file HTML page, data cleanup, plans.

Limits today:
- One Claude answer per attempt. No tools, no web browsing, no running code.
- UI pages must be a single HTML file. They render with the network off, so CDN scripts, web fonts and remote images don't load.
- Screenshots are cut at 2400px tall. Interactions (clicks, hover states) aren't tested.
- No real-world actions (accounts, purchases, emails, deploys) and nothing longer than about 30,000 characters.

## Architecture

```
 you / judges ──► 🧾 Landlord Sprite ──(knock: POST /wake)──► 🏠 Agent Sprite
                  bank, task board,   ◄──(charge, claim,      sleeps when idle,
                  Inspector, dashboard     submit, diary)      thinks via Claude
                          │                                          │
                          └────── Sprites Anthropic connector ───────┘
```

- **Two Sprites** so the agent can't cheat: if the bank lived on the agent's own disk, restoring an old checkpoint would refund its money.
- **Rent is computed from timestamps**, not a timer, so it stays correct even when Sprites pause idle processes.
- **Memory lives in files** (`agent/data/memory.json`), so it survives sleep, checkpoints and death.
- **Prompt-injection guard:** task text from strangers is framed as data, both for the worker and the Inspector.

## Run it locally

```bash
npm install
MOCK_BRAIN=1 npm run local          # free: fake brain, real game loop
npm run local                       # real Claude (needs ANTHROPIC_API_KEY)
```

Rendering needs Chromium once: `npx playwright install chromium`. Turn it off with `RENDER=0` (Landlord) and `SELF_CHECK=0` (Agent).

Open http://localhost:8080. Fast-forward a death with `START_BALANCE=5 RENT_PER_MIN=30`.

Admin key for resurrection defaults to `dev-admin` locally. Set `ADMIN_KEY` in production.

## Deploy on Sprites

**Short version:** after the first-time setup below, put `RENT_SECRET`, `ADMIN_KEY` and `ANTHROPIC_GATEWAY_URL` in `.env` and run `scripts/deploy.sh` (add `--reset` to start a fresh game). Without a gateway URL it deploys with the mock brain.

1. **Connector (required):** in the Fly.io dashboard → Sprites → Connectors, add **Anthropic**, grant it to sprites named `rentdue-*`, and copy the gateway URL from the connector's page (`https://api.sprites.dev/v1/gateway/anthropic/<connection_id>`).
2. **Create both Sprites:**
   ```bash
   sprite create rentdue-landlord --skip-console
   sprite create rentdue-agent --skip-console
   ```
3. **Push the code** to each one and install:
   ```bash
   sprite file push -s rentdue-landlord -r ./ /home/sprite/rent-due/
   sprite file push -s rentdue-agent -r ./ /home/sprite/rent-due/
   sprite exec -s rentdue-landlord --dir /home/sprite/rent-due -- npm install
   sprite exec -s rentdue-agent --dir /home/sprite/rent-due -- npm install
   sprite exec -s rentdue-landlord --dir /home/sprite/rent-due -- npx playwright install --with-deps chromium
   sprite exec -s rentdue-agent --dir /home/sprite/rent-due -- npx playwright install --with-deps chromium
   ```
4. **URLs:** make the Landlord public (judges post tasks there), and find both URLs:
   ```bash
   sprite url update -s rentdue-landlord --auth public
   sprite url update -s rentdue-agent --auth public   # its routes still require RENT_SECRET
   sprite info -s rentdue-landlord
   sprite info -s rentdue-agent
   ```
5. **Start each server on port 8080** with these env vars (use a long random `RENT_SECRET` and `ADMIN_KEY`):

   | | Landlord | Agent |
   |---|---|---|
   | `PORT` | 8080 | 8080 |
   | `RENT_SECRET` | same value | same value |
   | `ANTHROPIC_GATEWAY_URL` | gateway URL | gateway URL |
   | other | `AGENT_URL`, `ADMIN_KEY` | `LANDLORD_URL` |

   Run them as Sprite services so they come back after the Sprite goes cold:
   ```bash
   sprite exec -s rentdue-landlord -- sprite-env services create landlord --cmd node \
     --args landlord/server.js --dir /home/sprite/rent-due --http-port 8080 \
     --env "PORT=8080,RENT_SECRET=...,ADMIN_KEY=...,AGENT_URL=https://<agent-url>,ANTHROPIC_GATEWAY_URL=..."
   sprite exec -s rentdue-agent -- sprite-env services create agent --cmd node \
     --args agent/server.js --dir /home/sprite/rent-due --http-port 8080 \
     --env "PORT=8080,RENT_SECRET=...,LANDLORD_URL=https://<landlord-url>,ANTHROPIC_GATEWAY_URL=..."
   ``` The agent snapshots itself with `CHECKPOINT_CMD` (default `sprite-env checkpoints create --comment`). Check that command inside the Sprite first and adjust it if the syntax differs.

## Not yet verified

- The real Claude path hasn't been run end to end. It needs either an API key locally or the gateway on a Sprite.
- That the Anthropic gateway accepts the SDK's placeholder key header.

## Ideas for later

- **TypeSafeAI (Jev)** as the Inspector: its yes/no and score answers fit exactly. The connector forwards `POST /v1/systemone`. Copy the request shape from the connector's "API Usage" example.
- Store lessons in Pinecone (a Sprites connector) and fetch the most relevant ones per task.
- Bidding: let the agent counter-offer on low rewards.
- Paid rollback: spend credits to restore the checkpoint taken before a risky job.
