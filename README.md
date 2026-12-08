# TuneCamp Website

The official landing page, global community directory, and browser-based community audio player for TuneCamp. Part of the TuneCamp ecosystem.

## Features

- **Marketing Landing Page**: Visual presentation of TuneCamp's core features, deployment guides, and companion projects.
- **Community Directory (`index.html`)**: Real-time discovery of live, public TuneCamp instances querying the public `/api/community/sites` REST endpoint of directory seeds.
- **Community Player (`player.html`)**: A client-side audio player that aggregates and plays tracks across all discovered active TuneCamp instances in the network.
- **Personal Library**: Favourites, playlists, followed artists and recently played, saved in the visitor's own browser — no account, no server, nothing leaves the device. Export and import it as JSON from the player's library menu.
- **Optional Sync**: Signing in from the player's library menu with a username and password on any TuneCamp instance makes the same library follow the listener across devices through that instance. Playlists they explicitly publish get a shareable link anyone can open.
- **Import from your own instances**: the stars and public playlists on the TuneCamp instances linked to a FID identity can be copied into the player's library in one click.
- **Responsive & Premium UI**: Designed with customized glassmorphism, responsive Tailwind CSS grid, and smooth interactive elements.

## Getting Started

Since this is a client-side static site, no build steps are required.

1. **Configure Directory Seed Nodes**: Edit `config.js` to add your TuneCamp server origins to the `window.TUNECAMP_DIRECTORY` array:
   ```javascript
   window.TUNECAMP_DIRECTORY = [
       "https://your-tunecamp-instance.com",
   ];
   ```

2. **Run Locally**: Serve the directory using any static web server. For example:
   ```bash
   # Using Python
   python -m http.server 8000
   
   # Using Node.js (serve npm package)
   npx serve .
   ```

## Development

The project uses Tailwind CSS (v4) bundled locally in `vendor/tailwind.js`:
```html
<script src="vendor/tailwind.js"></script>
```

### Personal library

`components/library.js` stores what a listener saves; `components/queue.js` owns
what is playing, which is deliberately not the same list as what is on screen.

Saved items are snapshots (title, artist, cover, audio URL), not references, so a
favourite still renders and plays when the instance that served it is offline.
They are keyed by a `title::artist` fingerprint — the same de-duplication the
player applies to the network catalog — so a saved track re-binds itself to
whichever copy of the song is reachable now. Deletions leave tombstones rather
than dropping the record, so a later sync backend can merge two devices without
resurrecting removed entries.

Storage goes through a backend interface (`setBackend`); the only one is
localStorage. Cross-device sync is a layer on top, not a replacement: local
stays the source of truth for rendering, and the sync only merges.

### Account sync (`components/library-sync.js`)

Entirely optional, and inert until the listener signs in from the player's
library menu with the instance address, username and password of an account on
a TuneCamp instance. `POST /api/library/login` returns a token with
`scope: "library"` that opens only the library routes, never a session; the
player keeps it with the instance and username in `tunecamp_library_session`.
It mirrors the library over plain HTTP through `/api/library/me`:

| Bucket | Contents | Visibility |
| --- | --- | --- |
| `favorites`, `albums`, `artists`, `playlists` | `{ d: JSON, at, del }` | private to the account; readable by the instance operator |
| `shared` | `{ d: { name, items, owner }, at, del }` | public: anyone with the link |

Records are not encrypted: the password reaches the instance at sign-in, so a
key derived from it would hide nothing from the operator. A published playlist
opens for anyone at `player.html?pl=<username>.<id>@<host>` (dots in the
username are percent-encoded); unpublishing tombstones it and the link stops
resolving. Old FID-era links (`<pub>.<id>@<host>`) still resolve while the
instance serves `/api/auth/zen/library`. Listening history and player
preferences are never synced.

The player reads when it opens, when the tab becomes visible again and once a
minute; writes are debounced. Last write wins by each record's own timestamp.
When the instance is unreachable the library keeps working and the player says
so rather than pretending to be synced. The profile card (name, bio, avatar) is
kept in the browser only.

### Importing from linked instances (`components/instance-import.js`)

The Profile page links instances to a FID identity; each instance then exposes
that account's public activity at `/api/auth/zen/user/<username>/public` — no
session, wildcard CORS — so the player reads it directly and copies what it
finds into the local library.

It is a copy, not a link: starring something on an instance later needs another
run. Runs are idempotent — favourites are keyed by what a track *is*, and an
imported playlist is stamped with `importedFrom: "<host>/<id>"` so a second run
tops it up instead of duplicating it, never rewriting tracks the listener added
themselves.

Where a track exists both on the origin instance and in the aggregated network
catalog, the network copy wins: it is the one already known to be reachable, and
it carries the duration and cover the public payload leaves out.

Limits and behavior from the instance side:

- the public payload returns up to 200 starred items (tracks and albums) and up to 200 followed artists (`publicArtists`);
- starred albums are imported into the Albums collection with tracklist and metadata from the live network catalog or the origin instance;
- followed artists are imported into the Artists collection;
- a public playlist's tracks come from `GET /api/playlists/:id/public`, which
  older instances do not have (`GET /api/playlists/:id` is members-only). On
  those the playlist is reported as found but not readable, rather than being
  skipped in silence.

### Tests

```bash
# units — no dependencies
node tests/library.test.js
node tests/library-sync.test.js   # sync, crypto, share links, against an in-process instance
node tests/instance-import.test.js
node tests/url-safety.test.js

# browser test (needs Playwright, and a server for it to drive)
npx http-server -p 8123 -s .
node tests/player.e2e.cjs     # the player: library, sharing, shared links
```

`library-sync.test.js` stands in for the TuneCamp server with the same contract
(signed requests, last write wins, tombstones, public shared playlists) and
drives two devices through it, so the sync is proven end to end without any
network.

Feel free to open issues or PRs to improve discovery, player controls, or visual styles.

## Linking a new FID key from an instance

`profile.html#linkCode=<code>&instance=<host>` is opened by the instance's Profile page ("Link my FID identity"). After signing in with alias and passphrase, the page signs the instance challenge with the new key and binds it to the account; the code is read from the URL fragment, removed from the address bar, and only challenges with a plain username and a 32-hex nonce are ever signed.
