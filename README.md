# Jetrail Sniper

A small single-player 3D trick-shot game for the browser, made with ORC BLOOD (Blood 0.0.23, WebGPU).

You hover in a sunlit sanctuary above a brilliant blue void. Snipe all 15 hovering magenta orbs in one
airborne chain. Every snipe refills your jet boost at once. If your boots touch the marked floor after
takeoff, you are grounded.

## Screenshots

![Title screen](screenshots/menu.png)
![In flight, six orbs shattered](screenshots/gameplay.png)
![Win screen](screenshots/win.png)

## Play

- **Online:** https://jetrail-sniper.pages.dev (once deployed to Cloudflare Pages, see below)
- **On your computer:** needs Node 22 or newer, Git, and a browser with WebGPU (current Chrome or Edge).
  Run these from the game folder:

```sh
git clone https://github.com/TheOrcDev/orc-blood ../orc-blood
node ../orc-blood/cli/orc.mjs doctor --install   # once: fetches the toolchain (about 940 MB)
node ../orc-blood/cli/orc.mjs open               # play in your own browser; Ctrl+C ends it
```

## Controls

### Desktop (Keyboard & Mouse)

| Input | Action |
|---|---|
| W A S D | air drift |
| Mouse | aim (the turn slows down near an orb) |
| Left Click | fire the rail beam |
| Space | jet boost up (two charges; every snipe refills them) |
| R | restart |
| Esc | pause / menu |
| M | sound on or off |

### Mobile / Touch WebView (Android & iOS)

| Input | Action |
|---|---|
| Left Virtual Stick | air drift |
| Right Drag | aim camera |
| FIRE Button | fire beam (drag while holding to track orbs) |
| BOOST Button | jet boost up |
| Top Pill Bar | sound toggle, restart, pause / menu |

Use the **TAKE OFF** button (or press any movement key / click) on the main menu to start.

## Rules

- Win by shattering all 15 orbs in one unbroken airborne chain.
- Lose if your boots touch the floor after takeoff.
- Time moves in fixed 1/60 s steps. The orbs are always in the same places, and the seed changes only
  visual sparkles, so nothing in the rules depends on chance.

## Project layout

| Path | What |
|---|---|
| `game/game.blood` | rules: flight, aiming, boost, rail shots, win and lose, the game's own player |
| `game/world.blood` | triangle meshes built in code: columns, orbs, rifle, ranger, floor, rings |
| `game/picture.blood` | what is drawn: light and air, sanctuary, orbs, beams, cameras |
| `game/hud.blood` | HUD words, win and lose panels, fallback title card |
| `web/` | responsive main menu, mobile Android/iOS WebView support, multi-touch controls |
| `scripts/build.mjs` | runs `orc publish` and overlays `web/` into `publish/` |
| `game/web.blood`, `game/package.blood` | page exports and package manifest (leave as generated) |
| `plays/` | written input scripts that `orc check` replays: win, lose, restart |
| `engine/` | the ORC BLOOD engine packages, vendored unchanged (do not edit) |
| `assets/` | empty: the game loads no files of its own |

## Development

```sh
node ../orc-blood/cli/orc.mjs check        # types, build, sounds, picture, plays and unit tests
node ../orc-blood/cli/orc.mjs see --at 1s  # render a picture into .orc/see/
node ../orc-blood/cli/orc.mjs play --auto  # the game's own player plays a full run
node scripts/build.mjs                     # build the static site with mobile & main menu into publish/
```

## Deploy to Cloudflare Pages

`node scripts/build.mjs` runs `orc publish` and applies the mobile WebView & Main Menu overlay from `web/` into `publish/`. It needs no server and no special settings.

**Direct upload from your computer** (set up once, then one command per release):

```sh
npx wrangler login
npx wrangler pages project create jetrail-sniper --production-branch main
node scripts/build.mjs
npx wrangler pages deploy publish --project-name jetrail-sniper
```

The game is then at `https://jetrail-sniper.pages.dev`. Repeat the last two lines for every new release.

**Git integration** (optional, builds on every push): in the Cloudflare dashboard choose
Workers & Pages, Create application, Pages, Import an existing Git repository, and this repository.
Use these settings:

| Setting | Value |
|---|---|
| Production branch | `main` |
| Build command | `git clone --depth 1 https://github.com/TheOrcDev/orc-blood /tmp/orc-blood && node /tmp/orc-blood/cli/orc.mjs doctor --install && node scripts/build.mjs /tmp/orc-blood/cli/orc.mjs` |
| Build output directory | `publish` |

This build downloads the ORC BLOOD toolchain on every deploy and takes a few minutes. Check the log
of the first build. Direct upload is faster and simpler.

## Licence

MIT, see `LICENSE`. The files in `engine/` are the ORC BLOOD engine and stay under their own licences
(MIT or Apache-2.0, see `engine/LICENSE-MIT` and `engine/LICENSE-APACHE`). See `CREDITS.md`.
