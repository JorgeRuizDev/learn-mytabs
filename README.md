<div align="center" width="100%">
    <img src="./frontend/public/icon.png" width="128" alt="It's MyTabs" />
</div>

# It's MyTabs

<a target="_blank" href="https://github.com/louislam/its-mytabs"><img src="https://img.shields.io/github/stars/louislam/its-mytabs?style=flat" /></a>
<a target="_blank" href="https://hub.docker.com/r/louislam/its-mytabs"><img src="https://img.shields.io/docker/pulls/louislam/its-mytabs" /></a>
<a target="_blank" href="https://hub.docker.com/r/louislam/its-mytabs"><img src="https://img.shields.io/docker/v/louislam/its-mytabs/latest?label=docker%20image%20ver." /></a>
<a target="_blank" href="https://github.com/louislam/its-mytabs"><img src="https://img.shields.io/github/last-commit/louislam/its-mytabs" /></a>

Open source, web based, self hostable guitar/bass tab viewer and player, similar to Songsterr.

<img width="600" alt="image" src="https://github.com/user-attachments/assets/d7859f4a-8ae0-41e2-bdeb-93b900cc0220" />
<img width="200"  alt="image" src="https://github.com/user-attachments/assets/c980d516-8f6d-4cca-8a59-4a1a4cc75b1b" />

## Live Demo

https://its-mytabs.kuma.pet/tab/1?audio=youtube-VuKSlOT__9s&track=2

## Features

- Free and open source (MIT License)
- Supports guitar tabs and bass tabs
- Sync your tabs with audio files (.mp3, .ogg) or Youtube videos, also by letting the app listen to a few parts of them
- Measure the bends, vibrato and tremolo of a recording, and see them as a line that moves with the tab (browser library)
- MIDI Synth - able to mute tracks and solo tracks
- Imports Guitar Pro (.gp, .gpx, .gp3, .gp4, .gp5) and GPC projects
- Drag & drop a tab file anywhere to open it
- Simple UI/UX
- Mobile friendly
- Offer different cursor modes:
  - No cursor (just auto scroll the tab) - You can use it to learn to coop with drums, not just following the cursor
  - Highlight the current bar
  - Follow cursor
- Notes coloring
- Dark/Light tab colors
- Able to show the score view instead of tab view
- Export the original score or a GPC project from the dashboard
- Organize songs by folder and subfolder with independent practice settings
- Listen to your guitar or bass and see under each note if it was early, late or out of tune, with a summary of each lap. The sound stays in your browser (browser library)
- Find tabs by title, artist, arrangement, instrument, tuning or level, and collect them in favorites and ordered lists
- Open the library without a connection after the first visit

## Installation

Support: x64, ARM64

Tip: Youtube videos may not work on a private ip address (e.g. 192.168.x.x), use `localhost` or a public ip/domain instead.

### Windows (exe)

Download the latest release (its-mytabs-v1.x.x-windows.zip) from [Releases](https://github.com/louislam/its-mytabs/releases/latest) page, unzip it, and run `its-mytabs.exe`.

### Docker Compose

Download the [compose.yaml]() file and put it in an empty folder.

```yaml
services:
    app:
        image: louislam/its-mytabs:1
        ports:
            # Host Port:Container Port
            - "47777:47777"
        volumes:
            # Host Path:Container Path
            - ./data:/app/data
        restart: unless-stopped
```

```bash
docker compose up  # Run in foreground
# or
docker compose up -d  # Run in background
```

Go to `http://localhost:47777` to access the web UI.

### Docker

```bash
docker run -d --name its-mytabs -p 47777:47777 -v its-mytabs:/app/data --restart unless-stopped louislam/its-mytabs:1
```

Go to `http://localhost:47777` to access the web UI.

### Deno (Non Docker) (Linux/Windows/MacOS)

Requirements:

- [Deno](https://deno.land/) 2.4.4 or above
- Git

```bash
git clone https://github.com/louislam/its-mytabs.git
cd its-mytabs

# Check out the latest version from Release page
git checkout 1.X.X --force
deno task setup
deno task start
```

Go to `http://localhost:47777` to access the web UI.

## Screenshots

<img width="300"  alt="image" src="https://github.com/user-attachments/assets/266c6c5a-ae86-4b88-8305-3ae120cf4dd8" />

<img width="300"  alt="image" src="https://github.com/user-attachments/assets/a57293a4-5399-4a76-a14d-da026d0c4a7a" />

<img width="300" alt="image" src="https://github.com/user-attachments/assets/972aa28a-1235-465a-be47-ed2bc9bb3035" />

<img width="300" alt="image" src="https://github.com/user-attachments/assets/a617af33-ba33-4022-b9d2-6fe96e11e85d" />

## Environment Variables

You can create a `.env` file to use these env vars.

```ini
# (string) Server Host (Default: not set, bind to all interfaces)
MYTABS_HOST=

# (string) Server Port (Default: 47777)
MYTABS_PORT=47777

# (boolean) Whether to launch the browser when starting the app (Desktop only) (Default: true)
MYTABS_LAUNCH_BROWSER=true

# Use the legacy shared server library (default: false)
MYTABS_SERVER_LIBRARY=false

# Enable the legacy server library with its password login (default: false)
MYTABS_LOGIN=false
```

### Browser library

The default library runs in the browser with no account, API or cloud setup. Run `deno task setup` and `deno task start` or host the built `dist/` directory with a fallback to `index.html` for app routes. Use localhost or HTTPS. IndexedDB stores songs for this browser profile and origin. Clearing site data removes the local library.

Import from **New Tab** or drag a score or GPC onto the app. **Edit → Info** changes the folder and optional subfolder. New scores go into the artist's folder. It also names the arrangement and sets the level of each track, which the library filters use. **New Tab** can create a blank tab with one bar of rests. **Duplicate** makes an independent copy. Deleted songs stay in **Trash** until you delete them permanently. **Edit → Media** accepts YouTube links and audio files. **View → Cues** adds named bookmarks at the current bar. The player remembers each song's loop, count-in, tempo, track, mix and source.

The dashboard's **GP** button downloads the original score in its original format. **GPC** downloads a versioned ZIP containing `manifest.json` and the score and audio under `files/<uuid>`. Version 1 stores the title, artist, arrangement name, folder path, tracks and their levels, cues, sync settings, YouTube IDs and practice settings in the manifest. YouTube playback requires a connection. GPC imports create a new song. The package limit is 500 MiB, including a 1 MiB manifest and a score of up to 16 MiB.

### Optional Supabase sync

1. Create a Supabase project and run [backend/supabase.sql](backend/supabase.sql) once in the SQL editor. It creates a private bucket and owner-scoped policies for songs and files.
2. Enable [Google](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) and [Microsoft](https://supabase.com/docs/guides/auth/social-sign-in/auth-azure) in Supabase Auth. Register the project's Auth callback URL with each provider and configure the app origin with a trailing slash as an allowed redirect URL. Disable email/password sign-in for an OAuth-only project.
3. Set `MYTABS_SUPABASE_URL` and `MYTABS_SUPABASE_PUBLISHABLE_KEY` in the server's environment and restart. For static hosting, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `frontend/.env.local` before building. Use the public publishable key only. Leave both unset for local-only mode.

Sign in and choose **Upload local songs** to move selected songs into the account. The account library syncs on startup, after edits, on reconnect and when the window regains focus. **Sync now** retries failed transfers. Concurrent edits preserve a separate conflict copy. Signing out returns to the guest library. Each account keeps its own browser cache. Lists and the trash stay in the browser and are not synced. Supabase Free limits individual uploads to 50 MB. Larger local audio can still be exported in a GPC.

### Existing server libraries

Use `MYTABS_SERVER_LIBRARY=true` for the older shared library or `MYTABS_LOGIN=true` for its password-protected mode. For frontend development with the server library, also set `VITE_SERVER_LIBRARY=true`. These modes use the existing server data directory and legacy APIs. Anyone who can reach a shared server without login can edit its tabs. The browser library and Supabase sync use separate storage.

## Keyboard Shortcuts

Tab Player Keyboard Shortcuts:

| Key         | Description                                            | Since Version |
| ----------- | ------------------------------------------------------ | ------------- |
| Space       | Toggle Play / Pause                                    | Initial       |
| Arrow Left  | Move cursor to the previous bar                        | 1.5.0         |
| Arrow Right | Move cursor to the next bar                            | 1.5.0         |
| Arrow Up    | Restart - Play from the start of the highlighted range | 1.5.0         |
| S           | Play from the first bar containing notes (-2 offset)   | 1.5.0         |

## Motivation

A few months ago, I saw a music game called Rocksmith 2014 Remastered on sale on Steam. I bought it, grabbed my brother's abandoned bass, and started playing.

I had 100+ hours in the game, and I loved it. However, I started to realize that I was just following the screen and hitting notes, I cannot actually do anything outside the game. So I decided to
actually learn to play bass, learn how to read the tab.

So I found many tools online such as `MuseScore`, `Soundslice`. Eventually, I subscribed to `Songsterr`, I absolutely love it, especial for its UI/UX. However, it is not perfect, many songs don't sync
with youtube/audio source correctly, the cursor is confusing due to out-fo-sync issues. There is no manual sync feature. I have also looked into other tools like Soundslice, Guitar Pro 8, which offer
sync tools, but they are hard to use. Since most of my favourite songs follow the bpm perfectly, I just want something that able to sync the first bar, and good to go.

Plus, I am not a fan of subscription models.

After searching, I could not find any open source projects that is similar to `Songsterr`, so I decided to make one for myself to learn bass.

Don't forget to ⭐ this repo if you like it!

## Side Notes

The demo tab Hare no Hi ni (ハレの日に) by Reira Ushio (汐れいら), which is the ending song from the anime "The Fragrant Flower Blooms with Dignity" (薫る花は凛と咲く).

Beautiful song, and I love the bass line.

It was AI generated on Songsterr, and the bass tab was inaccurate, so I fixed it by my ear.

Since I am a beginner, I re-arranged some parts (fewer slide) to make it easier to play. Hope you enjoy it too.

Reddit post: https://www.reddit.com/r/selfhosted/comments/1nuisjc/i_built_a_selfhosted_guitarbass_tab_player

## Free Resources

- [Ultimate Guitar](https://www.ultimate-guitar.com/) - Some free tabs in *.gp format

- [911Tabs](https://www.911tabs.com/) - Search engine for tabs
- [MuseScore (Free Download filtered)](https://musescore.com/sheetmusic?instrument=72%2C73&recording_type=free-download) - Some free tabs in MusicXML format
- [GProTab](https://gprotab.net/) - Free Guitar Pro tabs in *.gp format

## Special Thanks

- [AlphaTab](https://github.com/CoderLine/alphaTab) by [Daniel Kuschny](https://github.com/Danielku15) - The tab rendering engine

## Development

- Install Deno from https://deno.land/
- Install dependencies:

```bash
# Install backend dependencies
deno install

# Install frontend dependencies
cd frontend && deno install
cd ..

# Start development server (Hot Reload enabled)
deno task dev
```

To run the tests, install the browser once with `cd frontend && deno run -A npm:@playwright/test install chromium`. Then:

```bash
# Everything, in parallel
deno task verify

# While developing: only the browser tests of some files, by name
deno task verify mixer tracks
```

Add `{ tag: "@timing" }` to browser tests that measure time. They run last, with less load.

## Release (Maintainers)

Use the [Release workflow](https://github.com/louislam/its-mytabs/actions/workflows/release.yml) with a semver version greater than the latest one, or run the same script locally when Actions is
unavailable:

```bash
# Everything: Windows zip, Docker image, tag and GitHub release
deno task release 1.8.0

# Or one step at a time
deno task release 1.8.0 --check
deno task release 1.8.0 --windows
deno task release 1.8.0 --docker
deno task release 1.8.0 --publish
```

Local runs need `docker login` for Docker Hub and ghcr.io, plus an authenticated `gh` CLI.
