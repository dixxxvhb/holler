# Holler: the iPhone app pass (build plan)

Written 2026-12-08 on the PC by the session that made the mockups. Nothing is built yet. This file is everything a fresh session needs to start.

## What Dixon asked

> "i want over view of holler and how to make it look and act more like an ios app. it currently still has the blur at the top. but take it from pwa to ios as close as possible without losing any features or abilities. also make sure to not lose any information. show me mock ups before any building"

Then, after seeing the mockups: he is moving the Neo to the Team account and wants the Neo to do this build. He gave no notes by number and did not answer calls A to D.

Three hard rules for the build, from his words:
1. **No feature or ability lost.** Every button, switch, game and gesture that works today works after.
2. **No information lost.** Every sentence on You and in Chat info stays word for word. The "Nothing lost: where each thing goes" list at the bottom of the mockup is the checklist.
3. **Holler stays Holler.** Color cards, patterns, Tilt Warp for names and titles, the dark ground. This pass changes how it sits and moves, not what it is.

## Where everything is

- **Mockup (the spec):** `mockup/holler-ios.html` in this repo, with today's screens in `mockup/ios/today-*.jpg`. Open it in a browser. Ten numbered screens, today left and new right. Screen 2 plays on a loop. Same page as an artifact: https://claude.ai/artifact/H7MKvZPH5k6yG2n9jp1oy5 (private to the account that published it; the repo file is the source of truth).
- **Branch:** `ui/ios-feel`, pushed. It holds the mockup commit and this plan. Build here, merge to main when a stage passes.
- **Status:** `~/.claude/next-sessions/status/holler.md` (QA commands, deploy, every past pass).
- **Earlier look specs** it builds on: `docs/plans/2026-11-28-holler-depth.md` (the glass and cards it has now), `docs/plans/2026-11-27-holler-layout.md` (three tabs, thread, camera tile), `docs/plans/2026-11-26-holler-look.md` (the color blocks).

## The four calls (not answered yet)

Build the first option of each unless Dixon says otherwise in the session. Build each so the other option is a small switch, and tell him which way each went when you show him.

| | Screen | Build this | The other option |
|---|---|---|---|
| A | 3, a chat | Header floats on a glow of the chat's color from the top edge | Keep the solid color band, only run its color up behind the clock |
| B | 4, camera | Picture runs to the top edge. The recorded holler is unchanged; a sliver at each side of it is off screen while recording | Keep today's shorter picture |
| C | 6, Play | Game names in the small system font under icon tiles | Keep game names in Tilt Warp |
| D | 9, hold | Add press-and-hold menus | Skip them |

## What is wrong today (found in the code)

1. **The blur at the top.** `src/styles.css:293-294`: `.home-top` is sticky with the large title in it, and `.home-top.scrolled` turns the whole thing (about 128pt tall) into frosted glass. `scrolled` is set in `HomeScreen.tsx:65,145` and `PlayScreen.tsx:25,71`.
2. **Sheets blur the whole app.** `src/styles.css:260`: `.sheet-wrap` has `backdrop-filter: blur(8px)`.
3. **Screens fade.** `src/styles.css:291`: `.home, .page { animation: fade }`. No slide, no drag back from the left edge. On an iPhone Home Screen app the route lives in memory (`routeInMemory`, `src/lib/device.ts:7`, used in `src/App.tsx:46-61`) because WebKit bug 215884 drops the camera grant on an address change. So there is no browser history to swipe through; back has to be ours.
4. **Dark strip above the chat's color band.** `src/ui/thread.css:99`: `.chat-top` paints `var(--on-color)` over the safe area.
5. **Small text is a web font.** `--body: 'Figtree'` at `src/styles.css:60`.
6. **You is form cards** (`src/ui/Settings.tsx`, 173 lines), and Chat info (`src/ui/ChatInfo.tsx`, 88 lines) is the same.
7. **Nothing answers a press and hold, a pull down, or a tap on the top edge.** No haptics. No launch image (`index.html` has no `apple-touch-startup-image`).

## Build order

Five stages. Each one can ship on its own. Run the QA for the stage, look at the screens, then go on. One writer per set of files; stages 1 and 2 both touch `styles.css`, so do them in order, not side by side.

### Stage 1: the top, the sheets, the strip (what he named)
- **Shrinking title.** Take the large title and summary line out of the sticky header and put them at the top of the scrolling content. Add a slim fixed bar (safe area + 44pt): round glass button on the right (the plus on Chats), small centered title that fades in once the large title has scrolled under it. Behind the bar, a soft gradient from the ground color to clear, no `backdrop-filter`. The mockup's `.topfade` and `.bar .st` show the exact look. Do this for Chats and Play (`.home-top`), and for You and Saved, which use a different header (`.page-top`, `src/styles.css:355`, in `Settings.tsx:76` and `Saved.tsx:20`). Delete `.home-top.scrolled`.
- **Sheets dim, not blur.** Drop the `backdrop-filter` on `.sheet-wrap`; keep a dim around `rgba(8,7,12,.5)`.
- **Short sheets float.** New chat, Join, and other short sheets sit 8px off the sides and bottom with large corners. Tall sheets (Chat info, Leaving soon) stay attached to the bottom. `Sheet` is `src/ui/bits.tsx:31`; keep its pull-down-to-close.
- **Questions are centered.** `ask()` / `Asker` at `src/ui/bits.tsx:83-84` become the centered iPhone question: title, line, two buttons, the destructive one in red. Words unchanged.
- **Tab bar.** Soften the selected pill (mockup screens 1, 6, 7). `src/ui/Tabs.tsx`, `src/ui/shell.css`.
- **Dead strip.** Remove the `--on-color` layer from `.chat-top` so the chat's color runs behind the clock. (This is all of call A's second option, and step one of its first.)

### Stage 2: rows
- **You** (`Settings.tsx`) and **Chat info** (`ChatInfo.tsx`) become grouped iPhone rows: rounded group, hairline between rows, label left, value or switch or chevron right, small grey footnote under the group. Mockup screens 5 and 7 show every row.
- **Every string stays.** Before you start, save the text of both files from main. After, check that every sentence a person reads is still there. `Toggle` (`bits.tsx:98`) already carries `label` and `hint`; restyle it, don't rewrite its callers.
- Profile, Saved, Leaving soon, the update card and toasts keep their content; they pick up the new sheet and row styles.

### Stage 3: the chat and the camera
- **Chat header (call A).** Back button as a floating glass circle, name centered with the sub line under it, glass capsule on the right with the avatars and info. Color glow from the top (`.wash` in the mockup: the room color mixed into the ground, strong at the top, gone by about 40% down). The deck at the bottom floats with 40px corners.
- **Camera (call B).** Picture to the top edge, controls float over it. The recording is still 720x1280; only the preview is taller. Do this one last and carefully: draw and text overlays are placed on the picture, so check that a drawing made near the left or right edge lands in the same spot in the sent file. `qa-features.mjs`, `qa-flip.mjs`, `qa-looks.mjs`, `qa-sleep.mjs`, `qa-after-act.mjs`, `qa-spot-stuck.mjs` all drive this screen. `ChatScreen.tsx` is 1,058 lines and holds the record state machine; change layout and classes, not the logic.

### Stage 4: Play
- Games become a four-across icon grid (call C for the name font). Your go and Waiting on them (with Nudge) stay above it, Just finished below. `src/ui/PlayScreen.tsx`, `src/games/catalog.ts`.
- **Bundle rule (from 11-26):** nothing in the first download imports `games/all`, a game screen, or `games/content/*` except `cardDecks.ts`. After a build, `grep -c pearlfish dist/assets/index-*.js` must print 0.

### Stage 5: how it acts
- **Slide in, drag back.** A small stack in `App.tsx`: tabs are the root, a chat is one level in, chat info and the camera are above that. Going deeper slides in from the right; going back slides out. In the Home Screen app, a drag from the left 20px follows the finger and goes back past about a third of the way. It must call the same back function the back button does, so "Back while recording asks" still asks. Turn the edge drag off while the Draw tool is open on the camera. In a Safari tab, leave back to Safari.
- **Pull to refresh** on Chats and Play, calling the refresh those screens already have.
- **Tap the top edge** scrolls the current list to the top. Holler scrolls inner boxes, so iOS won't do it for us: put a clear strip the height of the safe area over the top.
- **Press and hold (call D).** Hold a holler in the thread: it lifts, the six reactions (the ones the player already has, `REACTIONS` in `src/ui/icons.tsx`) sit above, a menu below with Reply, Film my reaction, Save, Save to camera roll; your own add Seen by and Delete. Hold a chat card on Chats: Mute, Send invite, Chat info, Leave chat. Every item calls what already exists. Nothing moves out of the player or chat info. The live tile already uses hold to record; don't put a menu on it. Set `-webkit-touch-callout: none` and `user-select: none` on anything that takes a hold.
- **Haptics.** iPhone Safari has no vibrate. The side door: a hidden `<input type="checkbox" switch>` with a label; clicking the label makes the system tick on iOS 18. Wrap it in one `tap()` helper that does nothing where it isn't supported. Use it on tab change, switches, send, and the hold lift. This needs his phone to confirm.
- **Launch image.** `apple-touch-startup-image` links in `index.html`, one per iPhone size, dark ground with the wordmark. `scripts/icons.mjs` is the place to generate them.
- **System font for small text.** `--body` becomes `-apple-system, BlinkMacSystemFont, 'Figtree', system-ui, sans-serif`: Apple's font on iPhones, Figtree everywhere else. Tilt Warp and Chivo Mono stay.

## What does not change

The player (already full screen, already closes with a swipe down), all twelve games and their screens, onboarding, the camera's six tools and the More tray, the per-chat limit, pings, everything on the server. No SQL in this pass.

## Checking it

- Dev server: `npm run dev` (port 5188). Production build: `npm run build`, then `npm run preview` (port 5189).
- Phone-sized sheets with fake safe areas: `node scripts/layout.mjs`, then `python scripts/sheet.py i15 out.png` (also `se`, `mini`, `max`). Look at them next to the mockup.
- QA suites, on the production build, with `PW_CHANNEL=chrome` on the Neo: `qa.mjs`, `qa-simple.mjs`, `qa-play.mjs` (13), `qa-polish.mjs` (19), `qa-boards.mjs` (26), `qa-rounds.mjs` (24), `qa-cards.mjs` (20), `qa-faces.mjs` (11, pass the base URL), `qa-features.mjs`, `qa-flip.mjs`, `qa-looks.mjs`, `qa-sleep.mjs` (14), `qa-sound.mjs` (10), `qa-after-act.mjs` (4), `qa-spot-stuck.mjs` (3), `qa-leaving-ui.mjs` (16), `qa-zoom-said.mjs` (needs the PC's `sb.mjs`). They find things by class name (`.g-chip`, `.side-btn`, `.rec.live-tile`, and more; none of them use `.home-top`). Keep the class names where you can; where you can't, fix the script in the same commit.
- **Always after QA:** `node scripts/clean-qa-remote.mjs` from the Neo (`clean-qa.mjs` on the PC), so test people don't pile up in the real database.
- Ship: merge to main, `bash scripts/deploy.sh`, then read the live site and run `qa-simple` and `qa-play` on it. Holler is a personal site on GitHub Pages; it ships on your own judgment once build, tests and the rendered check pass.

## What only his phone can tell us

Put these to him in one go after the first ship: the title shrinking under his thumb, the drag back from the left edge, pulling a sheet down, the haptic tick (does he feel one at all), the launch image, the taller camera picture (call B), and whether older phones in his group stutter.

## Not in this pass

Three things a Home Screen web app cannot fix: the camera question on each launch, sends pausing when the app leaves the screen, and installing by Share then Add to Home Screen. Only a real app shell through TestFlight fixes them, and that needs Apple's developer membership at $99 a year. That is Dixon's money call. Don't start it.
