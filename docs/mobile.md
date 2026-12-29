# Phone access (/m)

LearnHarness can be used from a phone by connecting to the LearnHarness server on your own computer. The phone opens the `/m` pages: a phone layout for the same sessions, knowledge graph and settings. Nothing is copied or synced. Both devices read and write the one data folder on the computer, so a lesson left on one device continues on the other.

Models run wherever the server runs. If you use the [Claude Code CLI](claude-code.md), it keeps running on the computer under your own sign-in; the phone needs no keys and no CLI.

## What you need

- [Tailscale](https://tailscale.com/download) on the computer and the phone, signed in to the same account. It connects your devices privately over any network (home Wi-Fi, mobile data), without opening ports on your router.
- In the Tailscale admin console, under **DNS**, **MagicDNS** and **HTTPS Certificates** enabled (once).
- The computer awake and online while you use the phone.

There are two ways to connect. With the desktop app, the phone and the app use the same running server, so you can use both at once. The [Terminal script](#without-the-desktop-app) runs a server of its own instead of the app.

## With the desktop app

1. Install a build that has phone access. **On Linux**, follow [Linux desktop app](#linux-desktop-app), then continue with step 2. **On an Apple silicon Mac** with Node 24 or newer, run this from the repository root:

   ```sh
   scripts/install-mac-app.sh
   ```

   It builds the app and installs it over `/Applications/LearnHarness.app`, with the same learning data. If the official app was installed, it is first saved as `~/LearnHarness-official-app.zip`. macOS may ask for microphone permission again, because this build is signed only for your Mac.
2. In the app, open **Settings → Phone access** and turn it on. The first time, Tailscale may ask you to approve sharing in the browser.
3. Choose **Connect a phone** and scan the QR code with the phone. You can also open the address shown there on the phone and type the code. A code connects one phone and works for 10 minutes.

You connect each phone once. A phone that has been disconnected shows **Connect this phone** on the Sessions screen, and its saved sessions stay readable. **Disconnect all** in the same settings makes every phone connect again, for example after losing one.

The switch stays on between launches. The phone works while the app is running and disconnects when you quit it. On a Mac, the app keeps running with its window closed, until you quit it (⌘Q). On Linux and Windows, closing the last window quits the app, so leave it open or minimized. While the switch is on and the computer is plugged in, the app keeps it from going to sleep by itself; the screen can still turn off, and closing a laptop's lid still puts it to sleep.

The Mac build doesn't update itself. To update it, pull the new changes and run the script again. It won't install a version older than the one you have, because an older app may not read newer learning data.

ChatGPT, GitHub Copilot and Grok sign-ins are managed in the app; the phone uses the models you connected there.

### Linux desktop app

Linux builds are for x64 computers and must be made on Linux, with Node 26 and the [development setup](development.md#setup). From the repository root:

```sh
npm ci
npm run plugins:setup
npm run build
node scripts/build-server.mjs
npx electron-builder --linux --x64 --publish never -c.extraMetadata.lhPersonalBuild=true
```

Quit LearnHarness if it is running, then open the new AppImage from `dist/`, or install the `.deb`. It uses the same learning data as the official app. The last option turns off in-app updates, because the official release has no phone access. To update, pull the new changes and build again.

Tailscale on Linux lets only an administrator share from the computer until you allow your own account, once:

```sh
sudo tailscale set --operator=$USER
```

## What works without your computer

The phone keeps its own copy of the app and your data. Screens open from that copy, and it is brought up to date in the background whenever the computer is reachable.

| On the phone, no waiting | Needs the computer |
|---|---|
| Opening the app and switching screens | Replies, from any model |
| Sessions, their side questions, search by title | Side questions and new practice problems |
| The knowledge graph and lesson plans | Adding to the graph |
| Settings, as last synced | Changing settings, keys, plugins and sign-ins |
| Writing drafts, renaming and deleting sessions | Uploading files and dictation |

- **Unsent messages** stay as drafts. They are never sent by themselves; tap send again once you're connected.
- **Renames and deletions** wait on the phone and are sent when the computer is back. The latest rename wins. If a session you deleted has new messages on the computer, the phone asks before deleting it.
- **After changing the theme**, the strip behind Android's gesture bar keeps the old color until Android refreshes the installed app, which can take a day or more. Removing the app from the phone and installing it again updates it at once.
- **Updates to the app** download in the background and apply the next time you open it.
- **Settings → This phone** shows what is saved and removes it. Your sessions are stored on the phone and protected only by its screen lock, so remove them before handing the phone on.

Model keys never leave the computer. The first visit has to be online, and opening each kind of content once (code, pictures) while connected makes sure it is saved too.

## Without the desktop app

This way needs a checkout of this repository, with Node installed (see [Development](development.md#setup)).

1. **Quit the LearnHarness desktop app.** Only one server may own a data profile at a time; the scripts refuse to start while the app is running.
2. On Linux, allow your account to share through Tailscale, once: `sudo tailscale set --operator=$USER`. Then run the script from the repository root:

   ```sh
   scripts/serve-tailscale.sh             # macOS / Linux
   ```

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\serve-tailscale.ps1   # Windows
   ```

   The first run installs dependencies and builds the app. Add `--build` (`-Build` on Windows) after pulling new changes.
3. The script uses the desktop app's learning data and keys (`LearnHarness/data` and `LearnHarness/auth.json` in the app's profile folder) and prints the addresses to open:
   - **Phone:** `https://<machine>.<tailnet>.ts.net/m`
   - **Computer:** the same address without `/m`, in your browser.

On a phone, opening any desktop address (such as `/` or `/chat/<id>`) redirects to the matching `/m` page. **Desktop site** on the Sessions screen switches that device back to the desktop layout; opening `/m` again undoes it.

To install the phone app, open the phone address in Chrome, then choose **Add to Home screen** (or **Install app**) from the menu. It opens full screen, in your theme's colors.

## HTTPS and plain mode

The script serves over HTTPS by default, because browsers allow the microphone (dictation), and full installation, only on secure pages. It shares the port through `tailscale serve` with your machine's Tailscale certificate, adds the machine's `ts.net` name to `LH_ALLOWED_HOSTS`, and runs a small loopback proxy (`scripts/https-forwarding-proxy.mjs`) that tells the server the request arrived over HTTPS, so saving and sending are accepted. The address stays shared after you stop the server; turn it off with `tailscale serve --https=443 off`.

If you can't enable HTTPS certificates, start with `--http` (`-Http` on Windows) and open `http://<tailscale-ip>:3000/m`. Everything except dictation and full installation works. To dictate in plain mode on Android, open `chrome://flags/#unsafely-treat-insecure-origin-as-secure` in Chrome on the phone, add the phone address (for example `http://100.101.102.103:3000`), enable the flag, and relaunch Chrome.

## Security

**With the desktop app**, requests are accepted only when Tailscale says they come from the account the computer itself is signed in to. Other people on your tailnet, tagged devices and Tailscale Funnel are refused, and the app's private server key never leaves the computer. Turning the switch off stops sharing.

The phone must also be connected with a one-time code from the app. Tailscale's word alone isn't enough, because another program or user account on the computer could imitate it. The phone keeps a random key in a cookie and the computer keeps only its hash. Two limits remain: programs running under your own user account can already read your learning data, and while the app is closed, another user of the same computer could take over the port it uses and receive what your phone sends. If you share the computer with people you don't trust, turn the switch off before you quit the app.

**With the script**, the server has **no login**. Anyone who can reach the port can read every session and setting, change saved keys and start model turns. The scripts bind only to the computer's Tailscale address (or, in HTTPS mode, to the computer itself, behind `tailscale serve`), so only devices on your tailnet can reach it. Keep your tailnet to your own devices, and do not start the server with `-H 0.0.0.0` on untrusted networks.

## What works on the phone

| Screen | Contents |
| --- | --- |
| Sessions (`/m`) | All sessions, search, Teaching/Practice filter, and buttons to start a new teaching or practice session. |
| Lesson (`/m/chat/<id>`) | The full session view: streaming, questions and problems, thinking fields, plans, model and thinking choices, dictation (with HTTPS), and attachments from the paperclip. Select text, then **Ask** or **Cite**; side questions open as a bottom sheet. **Pin** turns a side question into a full-screen tab with a **Lesson / Side question** switcher. The plan and diagrams support pinch to zoom and double-tap. |
| Graph (`/m/graph`) | The knowledge graph or chains view: pinch and drag to move around, tap a node for its details, and the corner button to fit the whole graph. |
| Settings (`/m/settings`) | Every settings section. |

A banner says when the phone can't reach your computer, and the app refreshes everything once it can again, or when you come back to it after a while.

## Attachments from the phone

The paperclip opens Android's picker (files, camera, photos). Each picked file, of any type and up to 25 MB, is uploaded to your computer and kept in the learning-data folder under `uploads/<year-month>/`. It is then attached like a file on the computer, and the agent reads it with its usual tools. If you restrict the agent's file access to listed folders (Settings → Agent → Tools), the uploads folder stays readable. Uploaded files are not deleted automatically.

Not available from the phone yet:

- **Community plugin pages and right-panel companions** are not adapted to the phone layout.
- **Picking graph propositions for practice** from the graph screen. Start practice sessions from Sessions instead.

## On the computer while the script is serving

Use the browser address the script printed. The desktop app's own extras are not available in a browser: attaching files by their path (dragging them in, or choosing a folder; the paperclip uploads a copy instead), in-app updates, and subscription sign-ins handled by the desktop app (ChatGPT and other built-in subscription connections). Browser mode keeps its own subscription connection files, so connect those again in Settings if you use them. API keys, custom endpoints, Claude Code and every saved setting carry over.

Stop the server (Ctrl+C) before opening the desktop app again.

## Try the phone layout with sample data (no computer needed)

The repository includes a GitHub Codespaces setup that runs LearnHarness in the cloud on the test fixtures' sample sessions and graph, so you can try `/m` from a phone browser. It has no model keys, so new turns will not run; it is for trying the screens, not for learning.

1. On github.com, open this repository and switch to the branch you want to try.
2. Choose **Code → Codespaces → Create codespace**. The first start installs and builds the app, which takes several minutes.
3. In the Codespace, open the **Ports** tab, then the address for port **3000** (LearnHarness), and add `/m` to it. The address is private to your GitHub account, so sign in to GitHub in the phone browser if asked.

Stop or delete the Codespace when you are done, as it counts against your Codespaces usage.
