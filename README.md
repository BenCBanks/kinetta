<p align="center">
  <picture>
    <source srcset="docs/assets/logo-dark.svg" media="(prefers-color-scheme: dark)">
    <img src="docs/assets/logo.svg" alt="Kinetta" width="320">
  </picture>
</p>

<p align="center"><b>Your workouts and your food, in one app.</b><br>
Activity tracking + food and health: runs, rides, walks, lifting, training plans, calories and macros. You choose what you share.</p>

<p align="center"><a href="https://login.kinetta.app/beta">Join the beta</a> · <a href="https://kinetta.app">kinetta.app</a></p>

> **Status (December 2026): paused.** Kinetta reached an external iPhone beta through TestFlight and stops there for now;
> App Store submission is deferred. The hosted app keeps running, but no new features are planned. Parked work is listed in
> [#1190](https://github.com/BenCBanks/kinetta/issues/1190).

---

Kinetta is a made-up word: *kinetic*, for the energy of moving every day, and *kin*, for the people you move with.

It started as one family's replacement for Strava and a food-tracking app. New accounts share activities and achievements
with everyone signed in to their Kinetta server by default; each person can change that in Settings → Sharing & privacy. Existing
accounts keep their saved choices. Food and body records stay in the account unless an owner chooses to share a summary.

## What it does

**Activities**
- Upload FIT, GPX or TCX files, or your whole Strava export, with duplicates detected automatically
- Automatic sync of new Garmin activities after your watch syncs (Garmin Connect, through Garmin's developer program), and Apple Watch workouts (through the Health app in the iPhone app, or Health Auto Export). Import older history from a Strava export or the Health app; Garmin Starter access does not include history ([details](docs/garmin-history.md))
- Manage Apple Health workout import, weight import and nutrition sharing separately in Me → Settings → Connections
- Maps, splits, pace, heart rate, elevation, heart-rate zones, effort score and VO2max estimate
- Matched routes: the same loop recognised automatically, with your pace on it over time
- Personal records, race predictions, a fitness/fatigue/form chart, goals, gear mileage and a heatmap. Strength records by exercise are in Progress → Records → Lifting
- Training plans for 5K, 10K, half marathon and marathon, from first-timer to advanced
- Lifting: log exercises, sets, reps and weight as you go, with last time beside every set; records and a history for each exercise

**Food**
- Search (USDA + Open Food Facts), barcode scanning, quick add, your own foods, meals and recipes
- Optional photo logging: an AI estimate you check before it's saved
- Calories and macros against your targets, a weight trend, and Nutrition Insights that summarize logged days without treating unlogged days as zero

**For your people**
- Each person has their own account. New accounts share activities and achievements with everyone signed in to their Kinetta server by default; change this in Settings → Sharing & privacy. Existing accounts keep their saved choices.
- Invite someone with a link: they pick their own username and password. When open sign-up is enabled, new accounts confirm their email before becoming visible to others; resending replaces the previous unused link. If email recovery is unavailable, you can still sign in with your username and password. Installations can use invite-only, waitlist or open sign-up
- Comment on shared activities, with retry and delete confirmation in the comments sheet
- Share achievement images for a single sport or a compact all-sports highlights card
- Works on any phone as an app on the home screen, also offline for logging food
- Optional AI coach notes and food estimates (off until you turn them on)
- Optional read-only SQL access to your own data (including every lifting set), if you like digging into numbers

## Run a development copy

For contributors: a throwaway copy on your own machine for testing changes. You need
**[Docker](https://docs.docker.com/get-docker/)**.

```sh
git clone https://github.com/BenCBanks/kinetta.git
cd kinetta
KINETTA_PORT=8798 docker compose -p kinettatest up -d --build
```

Open **http://localhost:8798**; the first account you create is the administrator. Optional settings go in `.env`
(copy `.env.example`): `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` turns on AI features, `FDC_API_KEY` improves US food
search. Load made-up demo data with `dev/demo/seed.py` (see [dev/demo/README.md](dev/demo/README.md)), run the tests
with `dev/tests/run.sh`, and remove the copy with `docker compose -p kinettatest down -v`. See [AGENTS.md](AGENTS.md)
for how changes are made.

## Privacy

- Activities and achievements are visible to their selected audience. New accounts share them with everyone signed in to their
  Kinetta server by default; heart rate is shared with that audience, while calories are not. Existing accounts keep their saved
  choices. Food, weight and body details stay with the account unless an owner chooses to share a summary. Requests are checked
  against the signed-in person, and the database enforces account boundaries with row-level security.
- External services receive only data needed for features you turn on: food searches send search words, barcode lookups send
  the barcode, and optional AI features send the person's own numbers (or food photo) to the configured provider.
- Be honest with your people: **whoever runs the server can technically read the database**. Kinetta is meant for
  people who trust each other, such as a family, friends or a running club.

## For the curious

- **Developing in VS Code and releasing server/iPhone/database changes**: see [the update guide](docs/development-and-updates.md).
- **Read-only SQL access** to your own data (DBeaver, pgAdmin, psql): see [docs/sql.md](docs/sql.md).
- **How it's built**: Python ([FastAPI](https://fastapi.tiangolo.com)) and PostgreSQL with PostGIS on the server; a
  plain-JavaScript phone app with no build step (`app/static/`). Database changes are numbered migrations in
  `app/db.py`. Feature checklist: [FEATURES.md](FEATURES.md).

## License

Kinetta is **source-available** under the **[PolyForm Noncommercial License 1.0.0](LICENSE)**:

- **Free for noncommercial use.** Use it, study it, change it and share it for noncommercial purposes. Charities, schools and other noncommercial organizations may use it too.
- **Not for commercial use without a license.** Selling it, offering it as a paid or hosted service, or using it in or
  for a business needs a commercial license from the author. Ask about one by opening an issue or through kinetta.app.

Previously published versions keep the license that accompanied them. Current versions are under the PolyForm
Noncommercial License 1.0.0.

The name **Kinetta** and the Kinetta logo are not covered by the code license. Please don't use them for your own
fork or product without permission.

Copyright © 2026 Ben Banks.

Map backgrounds: [operator configuration and costs](docs/maps.md).
Fixed courses and moderation: [segments](docs/segments.md).

Website writing: [edit Markdown copy without changing layouts](docs/website-content.md). Apple Watch maps: [requirements and troubleshooting](docs/apple-watch-routes.md).
