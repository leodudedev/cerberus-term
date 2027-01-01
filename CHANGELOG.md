# Changelog

All notable changes to Cerberus. Format loosely follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); this project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html), and while it's
pre-1.0 minor bumps can still change behaviour.

Installers for each version are on the
[releases page](https://github.com/leodudedev/cerberus-term/releases).

## [0.27.0] — 2027-01-01

### Added

- **Start an AI agent from the right-click menu.** Right-click a pane that's at
  its prompt and pick `claude`, `codex` or one of your own aliases: it starts
  right there, in that folder. Only the commands your machine has are listed,
  and you choose which ones to look for in Settings → Terminal. A line you had
  half typed is cleared first, so it never runs by accident. Not available on
  Windows yet.

### Changed

- **The right-click menu stays out of the way in an AI session.** Clearing the
  screen, switching folder and closing the pane made no sense there and were
  easy to hit by mistake, so only the favorite toggle is left. The pane header
  and the keyboard shortcuts still do the rest. An agent running over SSH or
  inside tmux can't be recognised, and keeps the usual menu.

### Fixed

- **No more flicker while resizing on Retina and zoomed displays.** The fix in
  0.26.1 only covered some screens: on the others the text still blinked as you
  dragged the border between two panes.

## [0.26.1] — 2026-12-31

### Fixed

- **Text no longer flickers while you resize a pane.** Dragging the border
  between two panes, or the edge of the window, blanked their contents over and
  over until you let go. Text now stays on screen and rewraps as you drag, so
  you can see where the lines will break before releasing. Full-screen programs
  like Claude Code or vim adjust when you pause rather than at every step, so
  they can look out of place while the border is moving.

## [0.26.0] — 2026-12-31

### Changed

- **The favorites list and the project config have their own buttons again.**
  They sit in the pane header where the `…` was, one click away instead of two:
  a menu with only two entries wasn't earning its place. On a narrow pane `…` is
  still there, holding these two along with documents and splits.

## [0.25.0] — 2026-12-31

### Added

- **A new look, in both themes.** New colours, icons and interface font, and
  every window redrawn to match. Your terminal font stays the same, and so do
  the shortcuts.
- **You can tell a pane's state from its background.** The pane you're typing in
  is lit, the others are dimmer, and one whose agent is asking for a permission
  turns yellow, with a "Waiting for permission" label. It goes back to normal
  when you focus it.
- **A zoomed pane says what it's covering.** The zoom button stays pressed and
  the header counts the hidden panes, so a zoomed tab no longer looks like one
  where the other sessions are gone.
- **The interface works from the keyboard.** Tabs, menus and dialogs can be
  reached and used with Tab, arrows, Enter and Esc, with the focus always
  visible, and they have names for screen readers. If your system asks for
  reduced motion, nothing animates.

### Changed

- **A tab stays marked until you've dealt with every pane in it.** Opening the
  tab used to clear the mark, even when the pane that was asking wasn't the one
  you landed on. The tab you're on shows it now too.
- **The favorites list and the project config moved into a `…` menu** in the
  pane header, and the star is now next to the pane's name. On a narrow pane the
  menu also takes documents and splits, so the name stays readable.
- **Settings are split into five sections**, still with a single Save. A failed
  save explains why next to the button.
- **A search that finds nothing says "No results"** instead of showing a 0.
- **The Telegram button shows four different shapes**: on, muted, offline and
  not set up. They used to differ mostly by colour.
- Dividers between panes are thinner but easier to grab.
- New tabs are called "Terminal 1", "Terminal 2" and so on, no longer
  "Terminale".

### Fixed

- **`Ctrl+B` no longer acts behind an open dialog or menu.** It could split or
  close a pane you couldn't see.

## [0.24.0] — 2026-12-31

### Added

- **Cerberus tells you when there's a new version, and on a Mac installs it for
  you.** It looks shortly after launch and once a week while it stays open; you
  can update, put it off, or skip that version. On an Apple Silicon Mac with the
  app in `/Applications`, **Update** downloads and verifies the release while
  your sessions keep running, then asks before restarting. The restart stops
  whatever runs in your panes; tabs and folders come back. If the install fails,
  the version you had is put back. On Windows and Linux the prompt opens the
  download page instead.
- **Check for Updates… in the menu**, to look whenever you like. The check asks
  GitHub for the latest release and sends nothing about you or your machine;
  turn the automatic one off with **Check for updates automatically** in
  Settings.

Versions before this one can't update themselves, so getting here still takes
the install command or a download.

### Fixed

- **A folder that isn't there yet at launch is no longer forgotten.** If a pane
  was in a folder on an external or network disk that hadn't mounted yet after a
  reboot, it opened in your home folder and home was saved in its place. The
  pane still opens in home, but the original folder is remembered and used the
  next time it's available, unless you `cd` somewhere else first.
- **Panes no longer go blank with many tabs open.** Past a certain number of
  panes some stayed empty for a few seconds, then fell back to slower drawing.
  Only the panes on screen use the graphics card now.
- **A failed install can't leave you without the app.** On macOS the install
  command removed the old version before putting the new one in place. The new
  one is now fully prepared first, and the old one is restored if anything goes
  wrong.

## [0.23.2] — 2026-12-31

### Fixed

- **Panes reopen in the folders you left them in.** Tabs and splits came back
  after quitting or restarting your computer, but the panes could all land in
  your home folder. Each pane now keeps its last known folder even when it
  can't be read at the moment of quitting. Paths already lost can't be
  recovered: `cd` back once and they stick from then on. Only folders are
  restored — programs that were running need to be started again.

## [0.23.1] — 2026-12-12

### Fixed

- **Links in a terminal open straight in your browser.** Clicking a link
  printed by Claude Code (or any tool that emits terminal hyperlinks) used to
  pop up a "this link could potentially be dangerous" dialog before going
  anywhere. Now a click opens it in your default browser, no prompt. Only web
  links (`http`/`https`) are opened; anything else is ignored, as before.

## [0.23.0] — 2026-10-24

### Changed

- **A Telegram button only answers the prompt it was sent for.** Before, an
  Approve left on an older notification acted on whatever the session was
  asking *now* — so a tap on a message you'd scrolled past could approve a
  command you never read. Every notification's buttons are now tied to that
  one request: once it's been answered (on the phone or at the keyboard), or a
  newer prompt has replaced it, its buttons reply "Outdated" and type nothing.
  A double tap acts once. A reminder Claude sends for the same prompt still
  pending keeps the buttons you already have working.
- **Replies stay with the chat and the notification they answer.** A plain
  message now goes to the session that last notified *that* chat, not the most
  recent session anywhere, and a reply the bot can't trace — to a notification
  from before a restart, for instance — is refused with a note instead of
  landing on a guess. A reply to a session that has ended says so.

### Fixed

- **Nothing is typed into a pane whose agent is gone.** If Claude crashed or was
  killed without signing off, the pane went back to its shell, and a reply or a
  tap could have run there as a command. Cerberus now checks that the shell
  isn't the one listening before typing anything, and a delivery that didn't
  happen is reported as such — no 👍 or "Approved" for keys that never landed.
- **Clearing Telegram settings takes effect immediately.** Emptying the bot
  token, the chat id or the allowed chats in Settings used to change nothing
  until the next launch: the bot kept polling and the removed chat kept its
  access. Now the bot stops, or the chat is cut off, the moment you save. A
  value that comes from a `.env` file still applies, as it would after a
  restart — remove it there to switch it off. Switching to a different bot
  token starts clean, without the old bot's message history.
- **Releases are published whole.** A release is now assembled as a draft and
  only made public once every installer and the notes are in, so the download
  links can no longer point at a release that is missing files.

## [0.22.0] — 2026-10-24

### Added

- **Links to text files open in the document viewer.** A README pointing at
  `LICENSE`, `install.sh` or a config file used to swallow the click without a
  word. Those files now open in place, exactly as written — scripts and code
  highlighted, Back to return to the document you came from. Only known text
  types qualify: a link to `.env` or another dotfile, an image or a binary is
  refused with a short message saying so, and nothing outside the project is
  read, as before.

### Fixed

- **Clicking a web link no longer freezes the panes.** Opening a link from a
  document handed it to the browser correctly, but every pane in the window
  stopped showing output afterwards — typing still reached the shells, nothing
  came back. Links now open in the browser without touching the window, and
  the panes stay live.
- **A renderer killed by the system recovers on its own.** When the window's
  content was terminated — memory pressure, a forced quit of the process — it
  stayed blank. It now reloads and reattaches the running sessions, like after
  a crash; if it fails again within seconds, Cerberus asks what to do instead
  of looping.

## [0.21.1] — 2026-10-16

### Fixed

- **Notifications no longer spike memory on long sessions.** Every
  notification used to read and parse the agent's whole transcript — twice for
  Claude — so a session with hundreds of MB of tool output could push the app
  up by several hundred MB for each prompt, more when several sessions asked at
  once. Now only the end of the transcript is read, with a fixed ceiling, and
  memory stays flat whatever the transcript's size. The text shown is still
  strictly from the current turn: when a turn is so long that its start is out
  of reach, the notification arrives without the quote rather than with one
  from an earlier turn. On a very large transcript the `/rename` name may be
  missing from the first notification or two before it shows up.
- **Closing a pane or tab now closes its document.** A document left open —
  full window especially — stayed on screen after its pane was gone, and kept
  checking the file for changes in the background. It now closes with the
  pane, and nothing that was still loading for it lands afterwards.
- **Web images in documents are kept in check.** A badge or image is now cut
  off the moment it passes the size limit, instead of being downloaded whole
  and only then refused; images declaring an enormous canvas are skipped; a
  document fetches a few at a time, each address once, within an overall
  budget. Turning web images off, or closing the document, stops late
  downloads from filling them back in.

## [0.21.0] — 2026-10-03

### Added

- **Drag a tab to reorder the strip.** Press a tab and move it sideways; a
  marker shows where it will land, and the new order survives a restart. A
  plain click still selects, double-click still renames, and the close button
  still closes — the drag only starts once the pointer has actually moved.
  With more tabs than fit, holding the tab near either edge scrolls the strip.
  Escape, or switching away from the window, drops the drag and leaves the
  order as it was. Unnamed tabs keep numbering by position, so dragging
  "Terminale 3" to the front makes it "Terminale 1" — the same thing closing
  a tab already does. Name a tab if you want its label to stay put.

### Changed

- **The README now leads multi-agent use with named sessions.** Running several
  interactive agents side by side, each renamed with `/rename`, needs nothing
  from Cerberus and every permission prompt still reaches your phone with the
  agent's name on it — so that's the path the docs show first. The headless
  worker setup with live follower panes is unchanged and still documented,
  now scoped to what it's for: batch runs of agents that never prompt.

## [0.20.0] — 2026-09-30

### Added

- **Telegram notifications carry the session's name.** Rename a Claude Code
  session with `/rename` and every notification it sends shows that name after
  the project — `🦈 Claude · my-app · orchestrator` — so when several
  sessions run in the same folder you can tell which one is asking without
  opening the chat. Renaming again takes effect on the next notification. Only
  names you set yourself count: the title Claude generates on its own is left
  out, and a session you never renamed looks exactly as before. Claude Code
  only for now — Codex and Copilot CLI have no equivalent of `/rename`.

## [0.19.0] — 2026-09-22

### Added

- **Codex CLI sessions now reach your phone.** The third agent Cerberus knows
  about, alongside Claude Code and Copilot CLI. When a Codex session asks to run
  something, the request arrives in Telegram with the command, its risk icon,
  and Codex's own explanation of why it wants permission — the sentence it would
  have put on screen, in whatever language it wrote it.

  Approving from the phone works differently here, and better. For the other two
  agents Cerberus types the answer into the pane, which means reading the dialog
  off the screen and trusting that the option numbers haven't moved since. Codex
  lets the answer be given to it directly, so Approve and Deny are handed back as
  a decision rather than as keystrokes: nothing is typed into the session, and a
  pane that has scrolled or repainted in the meantime cannot be answered wrong.

  The phone has about 25 seconds before Codex falls back to asking at the
  keyboard, so a permission never waits on a phone left in another room — and if
  no notification went out at all, because the project is muted or you haven't
  set up a bot, Codex asks on screen immediately rather than pausing first.
  Answering on the PC retires the buttons in the chat, the same as elsewhere.

  Two things worth knowing. Codex reviews a hook before it will run it: the
  first time, it asks you to trust this one from its own `/hooks` screen, and
  until you do, nothing arrives — Settings says *awaiting trust* while that is
  outstanding. And Codex is not offered on Windows yet, for the same reason
  Copilot CLI isn't: nobody has run it there to find out whether the hook field
  behaves the way it does on macOS and Linux.

### Fixed

- A second copy of Cerberus run from a checkout no longer borrows the installed
  app's settings. It shared the same stored bot token and chat id, so a copy
  started for development pushed to the real bot whatever it was told to use
  instead, and a port set through an environment file was read too late to have
  any effect. Both now hold; `.env.dev.example` describes the arrangement.

## [0.18.0] — 2026-09-11

### Fixed

- **A dropped Telegram connection no longer takes remote control down for
  good.** Two things could end the bot's connection for the rest of the session:
  a token that stopped being valid, and a second Cerberus polling with the same
  token — a laptop and a desktop sharing one bot, or a development copy running
  beside the installed app. Neither said anything. Every notification simply
  stopped arriving, and since a quiet phone is also what "nothing needs you"
  looks like, there was no way to tell the two apart. The connection now comes
  back on its own, waiting a little longer between attempts for as long as the
  problem lasts, and the ✈ button in the tab bar turns red with the reason in
  its tooltip when it can't.
- Waking the Mac no longer leaves the phone silent for minutes. A connection
  that went to sleep mid-request can come back to a socket that never answers
  again; Cerberus now reopens it on wake instead of waiting for it to time out.
  A moment of silence right after the lid opens is still normal — the network
  itself has to come back first.

### Changed

- A new bot token or chat ID in Settings takes effect immediately. It used to
  need a restart of the app, which was easy to miss: the settings said one thing
  and the bot kept using the old credentials until the next launch.

## [0.17.0] — 2026-09-08

### Added

- **An open document reloads itself when the file changes.** Reading a spec
  while an agent rewrites it used to show you the version you opened; the viewer
  now notices the new file and re-renders it where you were reading, scroll
  position kept. It follows a save that replaces the file wholesale — a temp
  file plus a rename — which is how editors and agents usually write, and waits
  for the writing to stop before re-rendering. A document in a background tab
  isn't watched at all; it catches up when you come back to it.

### Changed

- **Documents load their remote images by default.** The badge row of a README
  now fills in on its own instead of waiting for the globe button, which was one
  click too many for something every git host renders without asking. The button
  and the Settings checkbox still turn it off, per machine, and everything else
  about the fetch is unchanged: no cookies, https only, 2 MB and 6 seconds per
  image.

## [0.16.0] — 2026-09-08

### Added

- **Documents can load the images they point at, once you ask.** A README whose
  badge row lives on a remote host used to render as a line of broken-image
  glyphs, because the viewer refuses to let a document reach the network on its
  own. Remote images now stand in as a small chip carrying their alt text, and a
  globe button in the viewer bar fetches them on demand and swaps them in.

  It is off by default and stays off until you turn it on, per the checkbox in
  Settings: opening a markdown file should not tell a third-party host that this
  machine just opened it. When you do turn it on, the fetch happens outside the
  browser session — no cookies go out — over https only, capped at 2 MB and 6
  seconds per image, and limited to the image formats the viewer already shows
  from disk.

### Fixed

- The document list opened behind an already-open document, so reaching for
  another file from inside one gave you a dropdown you could not see.

## [0.15.0] — 2026-09-07

### Added

- **A markdown reader in every pane.** The new document button in a pane header lists
  the markdown of the project that pane is in — the repo root plus configurable
  folders (`docs/`, `doc/`, `documenti/`, `.claude/` by default), newest first
  with `CLAUDE.md`, `AGENTS.md` and `README.md` pinned — and opens the one you
  pick as a rendered document over the pane: headings, tables, highlighted code
  and mermaid diagrams in the app's own palette, with find-in-document
  (`Cmd+F`), links between documents followed in place, an expand button to take
  over the whole window, and close or Esc back to the CLI. The document is an overlay, not a pane,
  so the pty underneath is never resized and the session in it never redraws.

  The scan is rooted at the project (nearest `.git`, else the pane's cwd) and
  cannot leave it: symlinks out are skipped, and a read outside the root is
  refused in main whatever the renderer asks for. The folder list is global in
  Settings and overridable per project with `docs.globs` in `.cerberus.json`.

### Changed

- **The pane header's buttons are drawn icons now, in groups.** They were
  Unicode glyphs from half a dozen blocks, each landing at its own weight and
  optical size at 12px — the settings gear was a dot, the document one an
  anonymous block. They're one stroked set on a single grid, a little larger,
  ordered document · favourites · splits · window and separated by hairlines,
  with the close button last.
- **The focused pane is framed on all four sides.** The highlight was an inset
  outline, which the terminal canvas painted straight over, leaving the accent
  only above and below the pane.
- **Scrollbars follow the theme.** The platform scrollbar was a bright slab
  against the dark panels; every scrolling surface — the document list, the
  document itself, the settings, the terminals — now gets a thin one in the
  app's own tones.

### Fixed

- **The installer no longer replaces Cerberus while it's running.** Its guard
  used `pgrep`, which by default excludes its own ancestors — so run from a
  Cerberus pane, the one place an update is most likely to be typed, it never
  saw the app it was looking for and went ahead anyway. It now reads the process
  list directly, and a pane is recognised before that: `CERBERUS_PANE_ID` says
  outright that the shell belongs to the app being replaced, so the script says
  that rather than a vaguer "it's open".

  The README serves the script from `main`, so this is live for everyone without
  waiting for a release.

## [0.14.0] — 2026-09-07

### Added

- **A one-line installer for macOS and Linux**, `install.sh`, published in the
  repo and now the first thing the README offers:
  `curl -fsSL .../install.sh | sh`. The Gatekeeper quarantine that makes an
  unsigned build open as "damaged" is attached by the *browser*, not by the
  format — `curl` never sets it — so an install that never goes through a
  browser opens on the first double click with no `xattr -cr`. It puts
  `Cerberus.app` in `/Applications` on macOS and the AppImage plus a desktop
  entry under `~/.local/share` on Linux, re-runs as an update, refuses to swap a
  bundle out from under a running app, and verifies every download against the
  release checksums.
- **`SHA256SUMS-<os>.txt` on every release**, uploaded by the build workflow
  after the installers land. The installer verifies against them, and a manual
  download can now be checked by hand.
- **A `zip` artifact for macOS** alongside the `.dmg`, which is what the
  installer extracts — a disk image has to be mounted, an archive doesn't.

  Two things the script deliberately doesn't cover. **Windows** has no
  equivalent: SmartScreen isn't attached by the download the way the macOS
  quarantine is, so nothing short of a signing certificate removes that prompt —
  keep using the `.exe`. And **Intel Macs** still aren't built, so the script
  says so and stops rather than installing an Apple Silicon build that can't
  run. Both are unchanged from before, not new limits.

### Changed

- **CI actions bumped off the Node 20 runtime** — `actions/checkout@v7`,
  `pnpm/action-setup@v6`, `actions/setup-node@v7`, `actions/upload-artifact@v7`.
  Every run since 0.13.0 warned that these were being forced onto Node 24; that
  substitution is a grace period, not a contract, and the release build is what
  breaks when it ends. Behaviour is unchanged: the caching changes in
  `setup-node` v5/v6 only affect the *automatic* path, and this repo names
  `cache: pnpm` explicitly.
- The README's install section leads with the script and demotes the direct
  downloads, and the quarantine note now says *why* it happens and that macOS 15
  moved "Open Anyway" into System Settings. The old right-click → Open it used
  to imply stopped working there.

## [0.13.0] — 2026-09-07

### Added

- **A keyboard shortcut cheat sheet**, opened by the `?` button in the tab bar,
  by `Cmd+/` (`Ctrl+Shift+/` elsewhere), or from Help → Keyboard Shortcuts. The
  leader key also answers `Ctrl+B ?`. Every binding the app has was reachable
  only from the README until now, which is the wrong place to look them up from
  inside the app. The list is built per platform, so nobody reads a `Cmd` row on
  Windows.

- **Cerberus now asks before leaving processes behind.** Closing a pane kills
  its shell, and with it whatever was running in the foreground — that part has
  always worked. What survives is everything detached from the terminal: a
  `nohup`ed build, a `disown`ed job, a dev server whose launching shell already
  exited. Those used to keep running with nothing left on screen to say so.

  On quit the panes are inventoried before their ptys are killed, and anything
  from that inventory still alive a moment later is listed by name with the
  choice to terminate it or leave it running. A tick box records the answer;
  Settings → *Leftover processes on quit* changes it back to asking. A process
  that deliberately left its terminal — `setsid`, a double-forked daemon — is
  not listed, on purpose: it is not the terminal's to kill.

  The Windows path (PowerShell inventory, `taskkill /T /F`) is implemented and
  unit-tested but, like the rest of the Windows support, has not been exercised
  on real hardware.

### Fixed

- The close button of a renamed tab now parks at the right edge of the chip
  instead of sitting against the label.

## [0.12.0] — 2026-08-08

### Added

- **Right-click a pane** for the operations you'd otherwise go up to the header
  strip for: clear the pane's buffer, star or unstar its directory, jump to
  another favourite, close the pane. The header is 26 pixels tall and sits at
  the top of a pane you're usually working at the bottom of; this puts the same
  four things under the pointer. The star entry knows whether the directory is
  already a favourite and offers the opposite. Follower panes, which tail a log
  and have no shell to `cd`, get the clear and close entries only.

  Clearing wipes the pane's scrollback, the way iTerm's Clear Buffer does. The
  shell running inside is not touched and does not notice.

  There is no Paste entry, though an early cut had one backed by a list of
  recent copies. Keeping such a list honest means polling the system clipboard,
  which captures whatever you copy anywhere on the machine — a password manager
  included — for the sake of a shortcut `Cmd+V` already covers.

## [0.11.0] — 2026-08-08

### Added

- A permission request now asks for your attention at the OS level when the
  Cerberus window isn't the one you're looking at: the dock icon bounces on
  macOS, the taskbar entry flashes on Windows and Linux. It stops when you come
  back to the window. The in-app pane flash was invisible from another app,
  which is exactly when you most need to be told. Not silenced by the ✈
  do-not-disturb toggle — that one is about the phone, not the machine you're
  sitting at.
- **Zoom a pane to the whole tab**, tmux style: `Ctrl+B` then `z`, or the ⤢
  button in the pane header. Press again to get the layout back. Zoom is
  per-tab, and the terminal never moves — the pane is lifted over the layout,
  not respawned somewhere else.
- Panes on Windows finally track their live directory. There is no
  `/proc/pid/cwd` and no `lsof` there, so PowerShell and pwsh panes now get a
  wrapper around the prompt that reports the directory to Cerberus on every
  redraw. Pane titles, favourite stars and session restore stop being stuck on
  wherever the pane was opened. Other Windows shells keep the old behaviour.

### Changed

- The periodic snapshot that keeps pane titles and the saved session fresh got a
  lot cheaper on macOS: one directory lookup for every pane at once instead of
  one blocking `lsof` per pane, and no snapshot at all while the window has no
  focus. With several panes open this was measurable, and it ran whether or not
  anybody was watching.
- Pane titles split Windows paths correctly; a `C:\Users\you\project` pane used
  to show the whole path as its title instead of `project`.

## [0.10.1] — 2026-08-02

### Changed

- **Toggle Developer Tools** is gone from the View menu in release builds, along
  with the `Cmd/Ctrl+Shift+I` it bound. The menu item was the only thing opening
  the devtools, so both go together; `pnpm dev` still has it, next to Reload.
- The README now says which agent CLI can push a notification on which OS, and
  which combinations have actually been exercised rather than merely implemented.
  Panes are native everywhere and run any CLI; the Telegram half is the part that
  differs. It also drops a stale claim that remote control on Windows needed WSL,
  which stopped being true in 0.10.0.

## [0.10.0] — 2026-08-02

### Added

- Hooks and Telegram notifications now work on Windows. Claude Code is
  registered there like anywhere else, and a permission prompt in a Cerberus
  pane reaches your phone. The command written to `settings.json` reads the
  hook script and evaluates it in the PowerShell the agent already started,
  rather than handing a `.ps1` to a script loader — the machine's
  ExecutionPolicy defaults to `Restricted`, and a blocked script would print an
  error on every tool call of every session.
- The guard that refuses to type into `ssh`, `sudo` and the like now covers
  Windows too. A pane can outlive its agent, and a line of chat text delivered
  into the program that took over ends up in a password prompt. On Windows the
  question is answered by reading the processes attached to the pane's console:
  if `ssh` is in there at all, nothing is typed and Telegram says which program
  refused.

### Changed

- Anyone who was already using Cerberus on Windows is asked about the agent
  hooks once. The answer recorded before this release described nothing real —
  registration was skipped on Windows entirely — so it isn't carried over.

### Known limitations

- Copilot CLI is not offered on Windows. The field its hooks go into is called
  `bash`, and nobody has yet run a Copilot CLI there to find out whether that
  name is descriptive.
- On a Windows setup without ConPTY the pane's process list can't be read and
  the guard fails open, as it does anywhere else it can't tell.

## [0.9.0] — 2026-07-28

### Added

- Nothing is written to an agent CLI's config until you say so. The first launch
  asks, listing the agents found on this machine, the file each one would edit,
  the events, and the command — then registers only what you tick. Declining is
  recorded, so you're asked once and never again; it also removes any entry of
  ours already sitting in those files, so the answer is true of the disk and not
  just of the settings.
- Copilot CLI hooks are registered automatically, in Copilot's own format and
  under its own events. Previously this was a copy-paste step in the README.
- Settings lists every agent config file the app touches, one line each, with
  its real state — registered, not registered, or skipped because that CLI isn't
  installed here.

### Changed

- An agent is only offered if its config folder already exists. The app no
  longer creates `~/.claude` (or `~/.copilot`) just to put hooks in it, so a
  machine without Claude Code installed stays untouched.
- **Register Claude Code hooks** — one switch over one file — is now a tickbox
  per agent under **Agent CLI hooks**. Unticking one removes our entries from
  that file only and leaves the other agents registered.
- An agent installed *after* Cerberus now appears in Settings unticked instead
  of being wired up on the next launch. Enabling it is a decision, not a side
  effect of installing something else.
- Upgrades keep working without a prompt: an existing on/off setting becomes the
  equivalent per-agent list on first run. The hooks are already in those files,
  so asking after the fact would be theatre. Versions old enough to have no such
  setting are read from the config files themselves — whatever is registered
  there is adopted as-is, including entries added by hand from the README.

### Removed

- `CLAUDE_CONFIG_DIR` no longer decides where hooks are installed. A packaged
  app launched from Finder never sees it, so it only ever fired under
  `pnpm dev` — where it made dev and release builds write to different files.
  The runtime read in `notify.sh` is untouched: session labels still follow the
  config dir of the shell the agent runs in.

## [0.8.0] — 2026-07-28

### Added

- **Register Claude Code hooks** setting. Unchecking it removes the three
  entries Cerberus added to Claude's `settings.json` — and only those — and
  stops re-adding them on the next launch. The Settings pane names the exact
  file it will edit, honouring `CLAUDE_CONFIG_DIR`.

### Changed

- Tab bar past eight tabs. Chips now shrink to a floor before the strip
  scrolls, so a default window fits them all; the scrollbar that used to eat a
  third of the 34px bar is gone (wheel, trackpad and Cmd+1..9 still scroll it,
  and the active chip scrolls itself into view); the edge with hidden tabs
  behind it fades instead of slicing a chip mid-letter; and **+** moved next to
  the Telegram button, where it can no longer scroll out of reach.
- Session labels are derived from `CLAUDE_CONFIG_DIR` instead of a hardcoded
  list: an alias exporting `CLAUDE_CONFIG_DIR=~/.claude-work` now shows up as
  `claude-work`, and the default `~/.claude` as `claude`.
- README spells out what the app writes outside itself: the two paths, the exact
  JSON appended, the backup, and how to opt out.

### Fixed

- **Register Claude Code hooks** now stays unchecked. Saving it off removed the
  hooks correctly, but the flag itself was dropped on write: reopening Settings
  showed the box ticked again, saving a second time did nothing, and the next
  launch put the hooks back.

### Removed

- The two **Launch: claude** / **Launch: copilot** command fields. They were
  stored and read back but never used to spawn anything — panes have always run
  a shell, and you type the agent command in it.

## [0.7.0] — 2026-07-28

### Added

- Global do-not-disturb toggle in the tab bar: one click silences Telegram
  pushes for every session, one more restores them all. Independent of the
  per-project `mute` and of `/mute` from the chat, and it survives a restart.
- The toggle reads as Telegram (paper plane, crossed out when muted) and opens a
  confirm dialog spelling out what changes — and what doesn't.

### Fixed

- The toggle no longer promises silence it isn't causing: without a bot token
  and chat ID it stays visible but dimmed and inert, and explains why. It wakes
  up as soon as credentials are saved, no restart needed.

## [0.6.0] — 2026-07-27

### Added

- Find bar over the pane scrollback (`Cmd+F` / `Ctrl+Shift+F`) with
  case-sensitivity and regex toggles.
- Surviving ptys reattach after a renderer restart, so `Cmd+R` no longer costs
  you your sessions — and is enabled again.
- `POST /event` and `POST /pane` are token-gated, and requests carrying an
  `Origin` header are rejected — closing the one genuinely remote path into a
  loopback daemon.
- First vitest suite over the Electron-free logic, running in CI.

### Fixed

- App secrets are kept out of the pane environment, renderer navigation is
  pinned, and OSC sequences are stripped from terminal output.
- Follower paths and the project-config walk are confined to safe roots.
- Copy/paste routes to the focused terminal instead of the shell's own keys.
- Reload stays out of the production menu — `Ctrl+R` is the shell's
  reverse-i-search.
- Local mac builds no longer fail on update-info.

## [0.5.0] — 2026-07-22

### Added

- Panes and their tab chip flash when a session asks for a permission, so you
  can find the one waiting on you without reading four scrollbacks.

## [0.4.0] — 2026-07-22

### Added

- Tab system with close confirmation, truecolor, and a login shell.
- Pane favorites: star a pane's cwd, jump back to it from any pane.
- Splits inherit the focused pane's cwd.

### Changed

- Renderer moved to WebGL.

## [0.3.5] — 2026-07-19

### Changed

- Approving from the phone now reacts 👍 on the original request instead of
  posting a separate completion message.

## [0.3.4] — 2026-07-19

### Changed

- Buttons retire when a prompt is approved locally, and the completion feed is
  slimmer.

## [0.3.3] — 2026-07-19

### Added

- Drag and drop files onto a pane to type their paths.
- `Shift+Enter` inserts a newline instead of submitting.

## [0.3.2] — 2026-07-19

### Fixed

- Dark-by-default theme with a full ANSI palette, so TUIs stay readable.

## [0.3.1] — 2026-07-16

### Fixed

- Hooks register at a stable path outside the app bundle, so they survive an
  app update.
- Windows: bash hook installation is skipped; `POST /pane` is rejected.
- macOS: ptys are killed when the window closes; zoom keys are blocked only
  there.
- The Telegram language setting applies without a restart of the language layer.
- Atomic writes for state, settings, and the Claude hook file.
- Daemon request bodies are capped at 4 MB.
- The "always allow" probe is scoped to the dialog's options block.
- `os.homedir()` is the spawn cwd fallback.
- File menu with About/Quit on Windows and Linux.

### Added

- CI: typecheck and build on every push and pull request.

## [0.3.0] — 2026-07-15

### Added

- Brand assets: README logo and a custom app icon.

### Fixed

- The `claude-stream` follower ships its jq program as an ASCII resource, fixing
  mojibake.

## [0.2.0] — 2026-07-14

### Added

- `POST /pane` accepts `format: "claude-stream"` — a readable projection of
  Claude Code's stream-json instead of a raw `tail -f`.

## [0.1.0] — 2026-07-14

Initial public release.

### Added

- Native pane multiplexing with no tmux: split, kill, resize, and focus with the
  mouse or a tmux-style `Ctrl+B` leader.
- Telegram remote control — permission prompts pushed to your phone with
  🟢 🟡 🔴 risk tags and Approve / Always / Deny buttons that land in the right
  pane; free text is forwarded as a prompt.
- Completion feed for remotely approved tools, on Claude Code and Copilot CLI.
- Per-project `.cerberus.json` overrides (`mute`, `chatId`, `minRisk`,
  `notifyIdle`) with an in-app editor.
- Global settings UI with per-path overrides.
- `POST /pane` opens read-only follower panes that auto-tile into a grid.
- Session restore, pane titles, and a light/dark theme.
- Cross-platform packaging for macOS, Windows, and Linux.
