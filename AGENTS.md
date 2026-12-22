# Krikbuzz Live: project rules

Real-time cricket match centre. `SPEC.md` (the official problem statement) is the source of truth. If this file and SPEC.md disagree, SPEC.md wins: tell me.

## How you work
- Build ONE phase at a time. Never start the next phase until I say "next".
- Show a short plan first and wait for my approval.
- A phase is done only when its tests pass and you have run it yourself.
- End each phase with: files changed, how I test it by hand, and a plain explanation of the key logic. I will be interviewed on this code.
- Append that explanation to `docs/WALKTHROUGH.md`.
- Commit after each working step with a clear message.
- Prefer simple, readable code. No new dependency without saying why.
- Disagree with me if my request would break the spec.

## Stack
- client: React + Vite + TypeScript, plain CSS with variables
- server: Node + Express + TypeScript, `ws` library (NOT Socket.IO: tests use a raw WebSocket)
- DB: MongoDB Atlas with Mongoose
- One deployed service: Express serves the API, `/ws` and the built client
- Tests: Vitest + Supertest

## Contract (exact paths and shapes)
- GET /api/health -> {"status":"ok"}
- POST /api/auth/signup {email,password,name}, POST /api/auth/login {email,password} -> {token,user}. Bearer auth
- GET /api/matches
- GET /api/matches/:id/balls?since=<seq> -> {balls:[...]} (all balls after seq, in order)
- WS /ws?matchId=<id>&since=<seq>; each ball is {"type":"ball","seq":n,...}
- POST /api/matches/:id/predictions {innings,over,bucket}; bucket is "0-5" | "6-10" | "11+"
- GET /api/matches/:id/leaderboard
- POST /api/matches/:id/chat {text}
- POST /api/matches/:id/ask {question} -> {answer}
- POST /api/matches/:id/simulate (admin only)

## Rules that must never break
- `seq` is per match, only increases, never resets, even when the demo loops. Unique index (matchId, seq).
- Demo match id is `demo`; one ball every 2.5 s, forever, with no pause between overs, innings or loops.
- Each loop is a new `cycle`. Scores, predictions and Q&A refer to the current cycle.
- Wides and no-balls add runs but are not legal balls.
- Scoreboard is derived from stored balls by one pure function.
- WS connect: subscribe and buffer live balls, send replay from DB, flush buffer, drop duplicates by seq.
- Predictions: only for the next unstarted over; server locks at its first delivery. Unique (matchId,cycle,innings,over,userId). Exact bucket 10 points, neighbouring bucket 3.
- Role is never accepted from the client. Admin is seeded from env.
- Chat: 5 messages per 10 s per user (429); moderation blocks abuse including Hindi/Hinglish (422). If the LLM fails or times out, a word list still filters.
- Ball broadcast never waits for the LLM.
- The LLM never calculates or states a number on its own.
- LLM keys stay on the server. All inputs validated. Passwords hashed with bcrypt.

## AI design
- Commentary: send the ball at once with a template line. Generate the AI line in the background from that ball's facts only, then push {"type":"commentary","seq":n,"text":...}.
- The demo uses a seeded, repeating T20 script, so cache AI lines by a hash of the ball facts. Never call the LLM again for a cached ball. Batch uncached balls ahead of time and respect provider rate limits.
- Ask the match: the LLM only maps the question to one allowed query (top scorer, batter runs, bowler figures, score, run rate, last over, etc.) with arguments. The server runs it on the DB and writes the answer from a template. Unknown question -> polite refusal.
- LLM provider sits behind one interface so it can be swapped.

## Design direction: "scorebook that wakes up"
Calm by default, loud only when the match is.
- Colours: paper #F6F8F7, ink #14213D, pitch #1F6F50, four #2455E6, six #6B2FD6, wicket #D7263D
- Type: Barlow Semi Condensed for scores (tabular numbers), Figtree for text
- Signature: an "over strip" of the current over's balls under a big score
- Moments: on 4, 6 or wicket the scoreboard floods with that colour, the number rolls, and it settles back within about 1.5 s. Always show the word too (colour is not the only signal). Optional vibration toggle.
- Motion appears only for match events or user actions. Respect prefers-reduced-motion.
- Mobile first at 360 px: sticky compact score, bottom tabs Live / Predict / Chat / Ask. Desktop: score and feed left, the others right.
- Banned: purple gradients, glassmorphism, emoji as icons, identical shadow cards everywhere, fade-in on every section, all-caps eyebrow labels.
- Every view has loading, empty, error and reconnecting states. Keyboard focus visible; score changes announced with aria-live="polite".
