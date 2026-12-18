# Phone access (/m)

LearnHarness can be used from a phone by connecting to the LearnHarness server on your own computer. The phone opens the `/m` pages: a phone layout for the same sessions, knowledge graph and settings. Nothing is copied or synced. Both devices read and write the one data folder on the computer, so a lesson left on one device continues on the other.

Models run wherever the server runs. If you use the [Claude Code CLI](claude-code.md), it keeps running on the computer under your own sign-in; the phone needs no keys and no CLI.

## What you need

- [Tailscale](https://tailscale.com/download) on the computer and the phone, signed in to the same account. It connects your devices privately over any network (home Wi-Fi, mobile data), without opening ports on your router.
- A checkout of this repository on the computer, with Node installed (see [Development](development.md#setup)).
- The computer awake and online while you use the phone. Turn off sleep, at least while it is plugged in.

## Start the server

1. **Quit the LearnHarness desktop app.** Only one server may own a data profile at a time; the scripts refuse to start while the app is running.
2. In the Tailscale admin console, under **DNS**, enable **MagicDNS** and **HTTPS Certificates** (once).
3. Run the script from the repository root:

   ```sh
   scripts/serve-tailscale.sh             # macOS / Linux
   ```

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\serve-tailscale.ps1   # Windows
   ```

   The first run installs dependencies and builds the app. Add `--build` (`-Build` on Windows) after pulling new changes.
4. The script uses the desktop app's learning data and keys (`LearnHarness/data` and `LearnHarness/auth.json` in the app's profile folder) and prints the addresses to open:
   - **Phone:** `https://<machine>.<tailnet>.ts.net/m`
   - **Computer:** the same address without `/m`, in your browser.

On a phone, opening any desktop address (such as `/` or `/chat/<id>`) redirects to the matching `/m` page. **Desktop site** on the Sessions screen switches that device back to the desktop layout; opening `/m` again undoes it.

To install the phone app, open the phone address in Chrome, then choose **Add to Home screen** (or **Install app**) from the menu. It opens full screen, in your theme's colors.

## HTTPS and plain mode

The script serves over HTTPS by default, because browsers allow the microphone (dictation), and full installation, only on secure pages. It shares the port through `tailscale serve` with your machine's Tailscale certificate, adds the machine's `ts.net` name to `LH_ALLOWED_HOSTS`, and runs a small loopback proxy (`scripts/https-forwarding-proxy.mjs`) that tells the server the request arrived over HTTPS, so saving and sending are accepted. The address stays shared after you stop the server; turn it off with `tailscale serve --https=443 off`.

If you can't enable HTTPS certificates, start with `--http` (`-Http` on Windows) and open `http://<tailscale-ip>:3000/m`. Everything except dictation and full installation works. To dictate in plain mode on Android, open `chrome://flags/#unsafely-treat-insecure-origin-as-secure` in Chrome on the phone, add the phone address (for example `http://100.101.102.103:3000`), enable the flag, and relaunch Chrome.

## Security

The server has **no login**. Anyone who can reach the port can read every session and setting, change saved keys and start model turns. The scripts bind only to the computer's Tailscale address (or, in HTTPS mode, to the computer itself, behind `tailscale serve`), so only devices on your tailnet can reach it. Keep your tailnet to your own devices, and do not start the server with `-H 0.0.0.0` on untrusted networks.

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

## On the computer while serving

Use the browser address the script printed. The desktop app's own extras are not available in a browser: attaching files by their path (dragging them in, or choosing a folder; the paperclip uploads a copy instead), in-app updates, and subscription sign-ins handled by the desktop app (ChatGPT and other built-in subscription connections). Browser mode keeps its own subscription connection files, so connect those again in Settings if you use them. API keys, custom endpoints, Claude Code and every saved setting carry over.

Stop the server (Ctrl+C) before opening the desktop app again.

## Try the phone layout with sample data (no computer needed)

The repository includes a GitHub Codespaces setup that runs LearnHarness in the cloud on the test fixtures' sample sessions and graph, so you can try `/m` from a phone browser. It has no model keys, so new turns will not run; it is for trying the screens, not for learning.

1. On github.com, open this repository and switch to the branch you want to try.
2. Choose **Code → Codespaces → Create codespace**. The first start installs and builds the app, which takes several minutes.
3. In the Codespace, open the **Ports** tab, then the address for port **3000** (LearnHarness), and add `/m` to it. The address is private to your GitHub account, so sign in to GitHub in the phone browser if asked.

Stop or delete the Codespace when you are done, as it counts against your Codespaces usage.
