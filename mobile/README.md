# Herdr Chat (mobile)

An Android app (iOS later) for following and answering the coding agents running in Herdr on
your computer. It talks to the `herdr-claude-view` bridge over `/m/` (HTTP plus one WebSocket),
or to a built-in demo with invented data.

Stack: Expo SDK 58 (React Native 0.88, New Architecture), expo-router, Uniwind (Tailwind 4),
Reanimated 4, Gesture Handler 3, keyboard-controller, `@legendapp/list`, zustand, expo-secure-store,
expo-camera. TypeScript is strict. Tests use vitest.

## Install on your phone

The phone reaches the bridge on your Mac over Tailscale. Both must be on the same tailnet (the
Tailscale app signed in on the phone). The bridge is part of the desktop ⌘I server (port 7841):

1. **Let the server listen on this Mac's Tailscale address too.** Once; the setting is saved:

   ```sh
   herdr-claude-view listen tailscale
   herdr-claude-view restart
   ```

   `restart` prints `phone API also on 100.x.y.z`. Only `/m/` is served there, and only with the
   token. The setting takes only `tailscale`, loopback or Tailscale (100.x) addresses
   (`HERDR_CLAUDE_VIEW_LISTEN_INSECURE=1` allows others; don't). `listen off` undoes it.
2. **Show the pairing QR code:**

   ```sh
   herdr-claude-view pair
   ```

   The link under the code should start `herdrchat://pair?url=http%3A%2F%2F100.`. Anyone with it
   can read your agents' chats and terminals, type into them, start new terminals and spaces, and
   see your folders' names: that is,
   run any command as you on this computer. Treat it like an SSH key; `pair --rotate` makes a new
   token and unpairs every phone.
3. **Install the app**: `mobile/dist/herdr-chat.apk` (build it with `npm run android:release` in
   `mobile/`). Either `adb install -r mobile/dist/herdr-chat.apk` with the phone on USB and USB
   debugging on, or copy the file to the phone and open it there (Android asks once to allow
   installs from that app). It is signed with your own release key (see
   [Release signing](#release-signing)), so a newer build installs over it and keeps the pairing.
4. **Pair**: open Herdr Chat, tap **Scan the QR code**, scan the code from step 2, tap **Pair**.
   Or paste the `herdrchat://pair?...` link into the field under the button. The phone keeps the
   token in its secure storage; a lost phone is a leaked key, so run `pair --rotate`.

To take the phone API off the tailnet again: `herdr-claude-view listen off`, then `restart`.

### Updating the app

After the first install, the phone updates itself from the computer it's paired with.
`npm run android:release` builds the APK, and `scripts/publish-apk.mjs` then puts it in
`mobile/dist/`. It writes `herdr-chat.apk` and, last, `herdr-chat.json` (version and versionCode
read from the APK with aapt2, size, sha256, md5). The bridge offers that build at `GET /m/app`
(see `../src/protocol.ts`). Raise `version` and `android.versionCode` in `app.json` for every
release, because the app only offers a build with a higher versionCode.

On the phone, Settings → About shows an **Update to x.y.z** row and the Settings button gets a dot.
There is no dialog. The app checks when a computer connects and when it comes to the
foreground, at most once an hour per computer; the row's **Check again** always checks. A tap on
the row then:

1. downloads the APK to the app's cache, with progress and Cancel;
2. checks the size and sha256, and deletes a damaged file;
3. hands the file to Android's installer.

The first time, Android asks to allow installs from Herdr Chat. The row says how, and the
install continues when you come back. Android accepts the APK only if it's signed with the same
key (see [Release signing](#release-signing)), so the update keeps the pairing. Downloads are
deleted the next time the app starts. A computer whose bridge predates `/m/app` shows nothing.
The demo offers a fake next build and walks the same steps, up to a pretend installer.

## Prerequisites (macOS)

- Node 22+ and npm. The app has its own `node_modules`. Run `npm install` here, not at the repo root.
- Java 17 (`mise install java@temurin-17`), and the Android SDK in `~/Library/Android/sdk`
  with NDK 27.x. The NDK version is pinned by `plugins/withAndroidNdkVersion.cjs`; override it
  with `HCV_ANDROID_NDK_VERSION`.
- An emulator called `hcv-phone` (Pixel 7, android-34, arm64), or set `HCV_AVD`.

`source env.sh` sets `JAVA_HOME`, `ANDROID_HOME`, `PATH` and `HCV_AVD` for the current shell.
Every command below assumes you did that.

## Run it

```sh
cd mobile && source env.sh
npm install

# 1. Generate the native project (android/ is generated and git-ignored)
npm run prebuild

# 2. Build and install the debug dev client. The first clean build takes about 5-6 min.
emulator -avd hcv-phone -no-audio -no-boot-anim &   # or start it from Android Studio
(cd android && ./gradlew assembleDebug)
adb install -r android/app/build/outputs/apk/debug/app-debug.apk

# 3. Start Metro and open the app on it
npm start                                            # Metro on :8081
adb reverse tcp:8081 tcp:8081
adb shell am start -a android.intent.action.VIEW \
  -d "herdrchat://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081" dev.honke.herdrchat
```

`npm run android` does steps 2 and 3 in one go through `expo run:android`. You only need to
rebuild when native code or `app.json` changes. JS changes hot-reload.

Tap **Try the demo** on the first screen to use the app without a computer.

### Against a dev bridge

```sh
# repo root: a throwaway bridge on 7843 (never 7841, the real one)
HERDR_CLAUDE_VIEW_PORT=7843 HERDR_CLAUDE_VIEW_STATE=/tmp/hcv-dev bun src/cli.ts serve
HERDR_CLAUDE_VIEW_PORT=7843 HERDR_CLAUDE_VIEW_STATE=/tmp/hcv-dev bun src/cli.ts pair --url http://127.0.0.1:7843
adb reverse tcp:7843 tcp:7843
```

Pair with a link whose `url` is `http://127.0.0.1:7843`. The bridge refuses `10.0.2.2`, because
the Host header must be one of its listen addresses. To pair, paste the link on the Pair screen
or open it with `adb shell am start -a android.intent.action.VIEW -d '<herdrchat://pair?...>'`.

## Release signing

Release builds (`npm run android:release`) are signed with a private key that lives outside the
repo, never with the debug key (that key is public: anyone could build an app that installs
over ours). `plugins/withAndroidReleaseSigning.cjs` reads it from
`~/.config/herdr-chat/signing.properties`, or the file `HERDR_CHAT_SIGNING` names. Without it, a
release build stops at once and says so; debug builds don't need it.

Create the key once per computer you build releases on:

```sh
D=~/.config/herdr-chat && mkdir -p $D && chmod 700 $D && umask 077
PW=$(openssl rand -base64 33 | tr -d '/+=\n' | cut -c1-40)
keytool -genkeypair -storetype PKCS12 -keystore $D/release.keystore -alias herdr-chat \
  -keyalg RSA -keysize 4096 -validity 36500 -storepass "$PW" -keypass "$PW" -dname "CN=Herdr Chat"
printf 'storeFile=%s\nstorePassword=%s\nkeyAlias=herdr-chat\nkeyPassword=%s\n' \
  $D/release.keystore "$PW" "$PW" > $D/signing.properties
```

Back both files up. **If the keystore is lost, no build can update the installed app**: Android
only installs an update signed with the same key. Uninstall the app first (which forgets its
paired computers; pair them again), then install a build signed with the new key. The same goes
once for phones that have a build signed with the debug key from before this existed.

## Checks

```sh
npm run typecheck   # tsc --noEmit
npm test            # vitest: reconnect state machine, op applying, demo, pairing links, tokens, update
npm run gen:theme   # after editing src/theme/tokens.ts (a test fails if you forget)
```

## Layout

```
app.json, plugins/        Expo config; config plugins (NDK pin, Gradle heap, foldables)
assets/                   icon, splash, brand SVG sources (scripts/render-brand.sh makes the PNGs), fonts (Geist, Geist Mono)
global.css                Uniwind entry and font utilities
src/app/                  routes (expo-router), thin: each file renders a feature screen
  _layout.tsx             providers, theme, splash, root Stack
  (main)/_layout.tsx      redirects to /pair when nothing is paired; wide list + detail layout
                          (the frame, drag handle and list toggle are features/shell/ListPane.tsx)
  (main)/index.tsx        Inbox          (main)/t/[terminal]/index.tsx   Chat
  (main)/t/[terminal]/screen.tsx Screen  pair.tsx, settings.tsx
src/features/             screens: pair, settings, inbox, chat, screen; shell (the wide frame and
                          its two panes, the agent header's space bar and tabs, the new
                          terminal sheet, the connection banner)
src/ui/                   design system primitives, see DESIGN.md
src/theme/                tokens.ts (source of truth), generated CSS, appearance hooks
src/client/               Connection interface, BridgeConnection, reconnect state machine,
                          demo/ (DemoConnection and its invented data)
src/state/                zustand stores, session reducer, settings, paired machines, hooks
src/features/update/      in-app update: model.ts (pure states and rules), updater.ts (the steps,
                          injected deps), runtime.ts (bridge, download, Android installer, demo)
src/lib/                  cn, time, pairing link parser, haptics
scripts/publish-apk.mjs   puts a built APK and its herdr-chat.json in dist/ for the bridge
src/navigation.ts         route helpers (openAgent, goHome)
```

## How data flows

`src/state/connect.ts` builds a `Connection` for the active machine: `BridgeConnection`, or
`DemoConnection` in demo mode. It hands the connection `storeSink`, which writes every event
into the stores. Screens read the stores through the hooks in `src/state/hooks.ts`
(`useAgents`, `useAgent`, `useSession`, `useConnectionStatus`). They call the connection for
actions (`useConnection()?.send(...)`; it is null before anything is paired). A chat holds its session live with
`useWatch(terminal)`. The bridge connection re-sends every watch after a reconnect.

The app reconnects on its own. Backoff is jittered, from 0.5 s up to 30 s. It retries at once
when the app comes to the foreground or the network comes back. It pings every 15 s. After the
bridge refuses the token (a `denied` frame or close code 4001), it stops and offers to pair again.

Paired machines live in expo-secure-store. Each token is stored under its own key. Appearance
settings are kept in AsyncStorage.

## The agent list

The inbox mirrors the desktop sidebar. The bridge sends it as a `sidebar` frame (spaces in the
desktop's order with color, workspace, priority and git; hibernated spaces; the current
workspace), which lands in `sidebarStore`. All list logic is pure and tested in
`src/features/inbox/`: `spaces.ts` resolves agents to spaces and decides the shown workspace,
`model.ts` builds the rows (`buildInbox`), and `options.ts` holds the List options and reads
saved ones of any older shape. `prefs.ts` persists them.

- **Space and tab actions** (0.5.0, when the bridge lists `"manage"`): a long press on a space
  (its header, or its row in the Spaces view) and a tap on the space's name above an open chat
  open a sheet with *New terminal*, *Rename space…* and *Close space…*; a long press on a tab in
  the tab strip offers *Open beside*, *Rename tab…* and *Close tab…*, and the agent actions
  sheet has the last two as well. Closing asks first and says how many terminals end; a chat
  whose terminal was closed goes back to the list. `ManageSheet.tsx`, wording in `manage.ts`.
- **View Spaces** (0.4.2; *Agents* is the default): one row per open space and no agent rows,
  in the order of *Group by space* below, also a space without agents, as on the desktop. A row
  shows the avatar, name and git state, a state dot and counts ("1 needs you · 2 working · 3
  idle", from `spaceLine`), the time of the newest activity and the unread dot. A tap opens the
  space on the agent that most needs you (it stays on the agent open there already); in a space
  without agents it starts a terminal there, as a long press does in any space; a swipe marks
  the whole space read. The chips and the idle and low-priority toggles shape the rows as they
  shape the agents; a search lists agents again, under their spaces. Group by, Sort and the
  preview and helpers toggles don't apply, so the sheet hides them.
- **Group by space** (default): the desktop's order with Match on, lowered spaces dimmed in
  place and high ones tinted; with Match off, the space with the most urgent agent first. Spaces
  the sidebar doesn't know follow, then agents in no space.
- **Group by state**: *Needs you*, *Done*, *Working*, *Idle*. **None**: one list.
- **Sort Priority**: pinned, then urgency, then (Match on) the space's priority, then newest.
  **Recent**: pinned, then newest.
- **Workspace**: with Match on the list follows the Mac's workspace; a pick on the phone holds
  until the Mac switches. Search always looks at both.
- **No sidebar** (older bridge, or Herdr's state unreadable): spaces by name, a color from the
  name, no workspaces.
- **Space headers** show the avatar, the name and the git state, with no agent count or
  priority label (screen readers still hear the count).
- **Filter chips** (All / Needs you / Unread) are off by default and turn on in List options.
  While they are off the list shows everyone: turning them off, or reading prefs saved with
  them off, resets the filter to All (`setShowOption`, `readSavedPrefs`).
- **A tap on a space's header** opens the space on the agent that most needs you (Needs you,
  Done, Working, Idle, then the newest), whatever the list's filter, search or options hide
  (`spaceEntry` in `spaceTabs.ts`).

## Inside a space

An open agent whose space the desktop knows (chat, or the screen of an agent without a chat) shows
the space on top: avatar, name, branch, and a tab per agent of the space (`spaceTabs` in
`src/features/inbox/spaceTabs.ts`, drawn by `src/features/shell/SpaceBar.tsx`). The tabs keep a
fixed order (pinned, then the bridge's order, helpers after their parent) so they never jump
when states change, and they ignore the list's search, chips and options. A tab switches the
agent in place (`router.setParams`): no animation, nothing pushed, so Back returns to the list.
If that agent's page is already lower in the stack (a notification opened another page on top),
the tab goes back to it instead (`pagesAbove` in `src/features/shell/stack.ts`), so one agent
never has two pages. Each chat keeps its draft, and a chat reached by a tab resumes where you
were reading (`savePlace` and `switchingTab` in `chatStore.ts`); opened from the list, a
notification or a link it starts at the end. An agent without a chat gets the same page on every
path: a link to its screen (`/t/x/screen`) redirects to it. Agents in no known space keep the
plain header.

## The wide layout

On 700 dp and wider (an unfolded Fold) the list sits left of the open agent
(`src/features/shell/ListPane.tsx`, pure rules in `listWidth.ts`):

- **Resize**: drag the line between the panes. A drag starts on the line or up to 22 dp into
  the agent's side, never on the list's side, so a row's swipe that starts at its right edge
  stays a swipe. The list is 280 dp at least and leaves the agent
  360 dp; a saved width is clamped to the window, so folding or rotating never breaks the
  layout. A double tap restores the default 380 dp. Letting go under 200 dp hides the list.
  TalkBack can adjust it too ("List width", with Wider, Narrower, Restore and Hide actions).
- **Hide**: the list toggle at the top left of the agent's header. While hidden it carries an
  amber count of the agents that need you (both workspaces, the open one left out). The list
  only hides while an agent is open; back on the empty pane it shows again and stays.
- Width and hidden state are saved with the list's prefs.

### Two agents side by side

From 720 dp (two panes of 360 dp) a second agent can sit right of the first
(`src/features/shell/panes.ts` holds every rule and its tests, `paneStore.ts` saves them,
`pane.tsx` gives each agent page its pane's navigation):

- **Open**: the split button in the space bar opens the space's most urgent other agent; *Open
  beside* in the agent sheet (long press a row) and a long press on a tab open any agent. They are
  only offered where two panes fit.
- **The second pane** is a whole agent page: its own space bar and tabs, chat or screen, blocked
  card and composer. Its Screen button swaps that pane to the screen and back. Its X closes it.
- **Widths**: the line between the panes drags like the list's (same grab rule; double tap gives
  halves; TalkBack: "Width of the two agents"). The list narrows to fit beside both, 280 dp at
  least (at 1050 dp: 330 dp); with no room for that it steps aside while the second pane is open,
  and its toggle then closes the second pane.
- **Where things open**: list taps, links and notifications go to the first pane. One agent is
  never in both: opening the other pane's agent swaps the two, and both chats keep their place.
  The first pane emptying closes the second.
- **Back**: closes the second pane's screen, then the second pane, then goes back in the first.
- **Restarts and unfolding**: both agents and the split come back on a wide launch. A remembered
  second pane is checked before it shows again (at launch, on unfolding, after switching
  computer): it comes back only beside the agent it was remembered with, on the same computer,
  with both agents still in the list and still the same ones (when each terminal started tells a
  reused terminal id from them; from an older bridge, their space and folder do, and a shell's space
  alone, as its folder changes with every cd). Otherwise it closes quietly; a link or notification that opened another
  agent first wins. Rules in `checkRemembered` (`panes.ts`).

Screenshots: `docs/screenshots/mobile/{light,dark}-inbox.png`, `{light,dark}-list-options.png`,
`{light,dark}-wide.png` (a space open beside the list), `{light,dark}-wide-collapsed.png` (the list
hidden), `{light,dark}-chat-{folded,unfolded}.png` (a chat with its space's tabs),
`{light,dark}-two-panes.png` (two agents beside the list), `{light,dark}-new-terminal.png`, `{light,dark}-new-space.png` and `{light,dark}-spaces-view.png`.

## New terminal

When the bridge lists the `terminals` feature (`useFeature`), a **+** pinned at the right end of an agent's tabs
and a long press on a space's header in the list (TalkBack: *New terminal*) open a sheet
(`src/features/shell/NewTerminalSheet.tsx`, steps in `newTerminal.ts`): the space, an optional
*Run* line typed into the shell once it is ready (the last one comes back), and Start. Start posts
`/m/terminals`, then waits for the terminal in the agents list and opens it in the pane the + was
in (in place of the open tab), or in the first pane from the list. Progress shows in the sheet;
after 15 s it says it is taking longer than usual and keeps waiting. Once the bridge has started
the terminal, Start is not offered again (a retry would start a second shell); a refusal or a
request that didn't get through says why and offers it. A terminal that runs no agent has a
terminal glyph instead of the state dot and "No agent running"; once Claude Code starts in it and
gets its first message it becomes a normal chat. An older bridge shows no +.

## Pictures in a message

The composer's picture button (TalkBack: *Add pictures*) offers *Choose from photos* (several at
once) and *Take a photo*. It shows only when the bridge lists the `pictures` feature (0.4.0). A message takes up to 4 pictures, with or without text. Pure rules are in
`src/features/chat/pictures.ts`, the upload steps in `uploads.ts`, the phone side (picker, resize,
upload) in `src/lib/pictureIo.ts`:

- **Prepare**: the picture is scaled to a long edge of 2000 px and saved again. A PNG (a
  screenshot) stays PNG while it is under 1.5 MB, otherwise it becomes JPEG at 0.82; a GIF goes as
  it is. One picture is prepared at a time across all chats (each decodes the full photo); the
  others wait with a spinner, and uploads overlap.
- **Upload**: right away, to `POST /m/t/:id/attach`. Each thumbnail shows a progress ring, then
  nothing (ready) or a retry mark with a red edge (failed; a tap uploads it again). Its X removes it.
- **Send** waits for every picture: the note above the composer says why ("Waiting for 2 pictures
  to upload", "The picture didn't upload…"). A closed gate disables the picture button with the
  same reason as the field. A send queued while Claude works carries its pictures.
- **Draft**: the pictures belong to the chat's draft and survive switching tabs, folding and a
  failed send. If the bridge no longer has a picture (404 on send), the picture turns failed and
  a tap uploads it again; a 404 for a terminal that ended says so instead.
- **Not sent, or not confirmed** (`unfinishedAfter` in `draft.ts`, kept per chat in
  `chatStore.ts` as an `UnfinishedSend`, so tab switches, pane swaps and leaving the chat keep
  it): a send the bridge answers with `unsent` (pasted, but Claude Code lost the Enter) turns the
  input-box notice into the bridge's reason with *Press Enter* and *Clear it*, and Send stays off
  until one of them works: a new send would paste over the waiting message. It ends on its own
  once a fresh meta shows the box empty or holding other text (`unsentSettled`). A send answered
  with `unconfirmed` (the box changed at the desktop, or typing timed out, also for text only),
  and an unsent one cleared with *Clear it*, are kept in a notice with the message (text and the
  pictures by their bridge ids) and *Put back*, which returns it to the field after the owner has
  checked the terminal; its X forgets it, a later send replaces it. Nothing is put back or sent
  again without a tap. Every other refusal puts the message back at once: nothing was typed.
- **Files**: the picker's and the scaled copies live in the app's cache and are deleted once no
  draft, pending bubble or kept message needs them (`pictureFiles.ts`), and a copy prepared for a
  picture removed meanwhile as soon as its preparation ends. At start, copies left in the two cache
  folders are deleted once they are over an hour old (drafts live in memory only). Newer ones
  stay: Android may have restarted the app to hand it a picture just picked or taken.
- **Feed**: a user message shows its pictures above the bubble, 168 dp for one and 104 dp tiles
  for more (`MessagePictures.tsx`). Pictures pasted at the desktop show a quiet placeholder, as
  does one that fails to load. A tap opens the viewer.
- **Viewer** (`PictureViewer.tsx`, the `/picture` route): black, light status bar, pinch and
  double tap to zoom, drag to pan when zoomed, swipe sideways for the next picture and down to
  close. A tap hides the controls. It is a route, not a `Modal`, because Android gives a modal
  its own window whose status bar icons can't be made light. The chat it was opened from keeps
  following its agent (`useViewerOpen`): a look at a picture never makes the chat catch up on return.
- **Demo**: the demo has three invented pictures (`assets/demo/pictures/`), refuses
  non-chat terminals like the bridge, and fails every third new upload once, so the retry path
  can be seen. Every second picture send stays in the input box (Enter sends it) and every fourth
  goes but is answered unconfirmed.

Screenshots: `docs/screenshots/mobile/{light,dark}-chat-pictures.png`,
`{light,dark}-picture-viewer.png` and `{light,dark}-wide-pictures.png`.

## Typing in the Screen view

The Screen view ends in a text line (*Type into the terminal*) above the key bar. Its send button
types the text, then Enter (`POST /m/t/:id/send`), so keyboard dictation works as it does in chat.
For a shell the line has no autocapitalize and no autocorrect, because it takes commands. The
bridge's refusals (a terminal not in `HERDR_CLAUDE_VIEW_WRITE_ALLOW`, a closed gate) show as a
plain reason under the line. With the keyboard up, the key bar and the text line stay as two rows
above it, and the terminal keeps the rest (about 300 dp on a folded phone, 230 dp on the wide
layout). Screenshots: `docs/screenshots/mobile/{light,dark}-screen-typing.png`.

## Where the next work goes

- **Inbox**: replace `src/features/inbox/InboxScreen.tsx`. It renders both the phone screen and
  the wide list pane (`InboxPane`).
- **Chat**: replace `src/features/chat/ChatScreen.tsx`. `useSession` gives blocks, tool results,
  `meta` (prompt and gate) and paging. `loadEarlier` from `src/state/stores.ts` pages back.
- **Screen**: replace `src/features/screen/TerminalScreen.tsx`.

The routes, stores and connection API stay as they are. Read `DESIGN.md` before adding UI.
