<div align="center">
    <img src="./public/icons/icon.svg" width="112" alt="" />

# Tabula

**Learn songs from their tabs: play, loop, slow down and listen to yourself. Also offline.**

</div>

Tabula is a web app for guitar and bass players. It opens Guitar Pro scores, plays them with a synthesizer or
along a recording or a YouTube video, and helps practise them part by part. Everything lives in the browser:
there is no server and no account, and the library keeps working without a connection.

## What it does

- **Opens** Guitar Pro (.gp, .gpx, .gp3, .gp4, .gp5) and its own GPC projects. A file dropped anywhere on the page goes in.
- **Plays** the score with a General MIDI synthesizer and a guitar and bass engine written in Rust, with mute, solo, volume and pan per track.
- **Syncs** the score with an audio file (.mp3, .ogg, .flac, .m4a) or a YouTube video, also by listening to a few parts of the recording.
- **Loops** from any note to any other, with count-in, metronome and speed from 25 %.
- **Listens** to your instrument through the microphone and shows, under each note, whether it was early, late or out of tune, with a summary of each lap. The sound never leaves the browser.
- **Measures** bends, vibrato and tremolo of a recording and draws them as a line that moves with the tab.
- **Writes** and edits scores, with chords, techniques and a command palette.
- **Speaks** named cues at the bars where they are, with a voice that is downloaded only if you want it.
- **Tunes** your instrument.
- **Organizes** the library by folder, favorites and ordered lists, and finds songs by title, artist, arrangement, instrument, tuning or level.

## The library

Songs are kept in IndexedDB, for this browser profile and this site. Clearing the site's data removes them, so export
what matters: **GP** downloads the score as it was imported, and **GPC** a ZIP with `manifest.json` and the score
and recordings under `files/<uuid>`. Version 1 of the manifest holds the title, artist, arrangement, folder, tracks
and their levels, cues, sync, YouTube videos and practice settings. A GPC goes up to 500 MiB, with a manifest of up
to 1 MiB and a score of up to 16 MiB. Importing it makes a new song.

Deleted songs wait in **Trash** until they are deleted for good. **Duplicate** makes an independent copy. The player
remembers the loop, count-in, speed, track, mix and source of each song.

A sync with a Supabase account is being prepared; until then, the library stays in the browser.

## Keyboard

| Key | In the player |
| --- | --- |
| Space | Play or pause |
| ← / → | Previous or next bar |
| ↑ | From the start of the loop again |
| S | From the first bar with notes, two bars before |

## Development

Tabula is a static site built by [Vite](https://vite.dev). [Deno](https://deno.com) runs the tasks, the tools and the tests.

```sh
deno task install-deps   # once, and when package.json changes
deno task dev            # development server with hot reload
deno task build          # the site, in dist/
deno task preview        # dist/ served as a CDN would
```

The site can be served by any static host that falls back to `index.html` for the routes of the app, over HTTPS or
from localhost.

### Tests

```sh
deno task test           # unit tests, tests/unit and the crates
deno task e2e            # browser tests, against the build
deno task verify         # build, unit and browser tests, in parallel where they can be
deno task check          # format, lint and types
```

Browser tests that measure time carry `{ tag: "@timing" }`: they run last, with less load.

### Rust

The two engines that run in the browser as WebAssembly are in `crates/`: `audio-engine`, the guitar and bass
synthesizer, and `pitch-analyzer`, which finds the pitch of a recording. Their builds are committed in
`src/audio/wasm`, so working on the web needs no Rust. Each crate's README tells how to build it.

### Layout

```
src/app         start, router, layout and settings
src/features    one folder per part: library, player, rehearsal, sync, cues, strum, listen, pitch, voice, writer, tuner
src/audio       the sound engine, its worklets and the WebAssembly builds
src/shared      styles, components and helpers that several parts use
crates/         the Rust engines
tests/          unit/ and e2e/
tools/          scripts for the samples, the icons, the reports and the checks
specs/          requirements and plans
```

## License

[MIT](LICENSE). Tabula ships works of others under their own licenses: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
