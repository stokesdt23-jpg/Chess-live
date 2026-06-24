# Chess Live

A full chess web app: play a bot (easy/medium/hard) or live opponents online,
join paid tournaments, subscribe to plans, and earn points/rewards with a
daily streak.

Built with **zero npm dependencies** — plain Node.js (`http`, built-in
`node:sqlite`, a hand-rolled WebSocket server) plus vanilla HTML/CSS/JS on
the front end. Nothing to install, nothing to compile.

## Requirements

- Node.js **22.5 or newer** (uses the built-in `node:sqlite` module).
  Check your version: `node -v`

## Running it

```bash
cd "chess-live"
npm start
```

Then open **http://localhost:3000** in your browser.

To let other devices on your home network play against you, find your
computer's local IP (e.g. `192.168.1.42`) and have them open
`http://192.168.1.42:3000`.

The first run creates a local SQLite database at `data/chesslive.db` with
seed data (plans, rewards, a few upcoming tournaments).

## Payments (Stripe)

Plan purchases and paid tournament entries use Stripe Checkout. By default,
with no Stripe keys configured, the app runs in **mock payment mode**: every
"purchase" succeeds instantly with no real card or money involved, so you
can try the whole app immediately.

To process real payments:

1. Create a [Stripe account](https://dashboard.stripe.com/register) (test
   mode is fine to start).
2. Copy `.env.example` to `.env`.
3. Add your secret key from the Stripe dashboard:
   ```
   STRIPE_SECRET_KEY=sk_test_...
   ```
4. Set up a webhook so payments still get fulfilled even if a user closes
   the tab right after paying (the in-browser confirm call is just a fast
   path — the webhook is the real source of truth):
   - In the Stripe dashboard, go to **Developers → Webhooks → Add endpoint**.
   - Endpoint URL: `https://<your-public-host>/api/webhooks/stripe`
     (use a tool like `stripe listen --forward-to localhost:3000/api/webhooks/stripe`
     for local testing, since Stripe needs a reachable URL).
   - Subscribe to the `checkout.session.completed` event (and
     `checkout.session.async_payment_succeeded` if you expect delayed
     payment methods).
   - Copy the signing secret it gives you into:
     ```
     STRIPE_WEBHOOK_SECRET=whsec_...
     ```
5. Restart the server (`npm start`).

Stripe test cards (e.g. `4242 4242 4242 4242`, any future expiry/CVC) work
once a real test-mode key is set.

## What's included

- **Play**: vs Bot (easy / medium / hard, each with a different search
  depth and "blunder rate" so easy is genuinely beatable) or Play Online
  (live matchmaking with another connected player over WebSockets).
- **Analytics**: win rate and accuracy (a centipawn-loss based heuristic),
  plus your overall W/L/D record.
- **Tournament**: upcoming tournaments with entry fees and prize pools —
  pay to join (or join free ones instantly).
- **Plan**: five tiers (Free, $5, $10, $20, $30/mo) with increasing perks
  and a points-earning bonus.
- **Points**: a points balance earned from every game (more for wins, more
  for harder bot difficulty, boosted by your plan), a daily login streak
  with flame counter, and a rewards shop to redeem points for cosmetics and
  perks.

## Project structure

```
chess-live/
  server/
    chess/engine.js   – full chess rules engine (legal moves, check/mate,
                         castling, en passant, promotion) written from scratch
    chess/bot.js       – minimax bot AI with 3 difficulty presets
    db.js              – node:sqlite schema + seed data
    auth.js            – password hashing (PBKDF2) + cookie sessions
    stripe.js          – minimal Stripe REST client (no SDK needed)
    ws.js              – minimal WebSocket server (RFC 6455) for live games
    game.js            – game state, points, accuracy calculations
    server.js          – HTTP routing + WebSocket wiring (the entry point)
  public/
    index.html, css/styles.css, js/app.js  – the whole front end
  data/                – SQLite database lives here once you run it
```

## Notes & limitations

- This is a real, runnable full-stack app, but it's sized for personal /
  local-network use: SQLite (not a hosted database), in-memory matchmaking
  queue, and no production deployment config. If you want to put it on the
  public internet, you'd want a process manager (pm2/systemd), HTTPS
  (reverse proxy via Caddy/nginx), and a real Stripe webhook endpoint
  (currently the app confirms payment by polling Stripe after checkout
  redirect rather than via webhook).
- Accuracy is a heuristic (compares your move's evaluation to the best
  available move at shallow search depth) — it's a reasonable approximation
  but not identical to engines like Stockfish-based accuracy scores.
