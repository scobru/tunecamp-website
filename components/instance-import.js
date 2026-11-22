/**
 * Import what a listener already starred and followed on their own TuneCamp instances.
 *
 * The Profile page links instances to a FID identity and stores the passports
 * in localStorage; each instance then exposes that account's public activity at
 * `/api/auth/zen/user/<username>/public` — no session needed, wildcard CORS, so
 * the player can read it directly. Starred tracks, albums, followed artists, and
 * public playlists found there are merged into the local library.
 *
 * One limit comes from the instance side:
 *
 *   - a public playlist's tracks come from `GET /api/playlists/:id/public`,
 *     which older instances do not have — `GET /api/playlists/:id` is
 *     members-only, so on those the playlist is reported as found but not
 *     readable rather than silently skipped.
 */

import * as Library from './library.js';

const REQUEST_TIMEOUT_MS = 12000;

/**
 * The instances the Profile page has linked, from either of the two stores it
 * writes (the link flow uses one, the FID portal the other), or discovered on a
 * fresh device via `discoverInstance`.
 */
export function readLinkedInstances() {
    const read = (key) => {
        try {
            const parsed = JSON.parse(localStorage.getItem(key) || '[]');
            return Array.isArray(parsed) ? parsed : [];
        } catch (e) {
            return [];
        }
    };

    const identity = (() => {
        try {
            return JSON.parse(localStorage.getItem('tunecamp_zen_user') || 'null');
        } catch (e) {
            return null;
        }
    })();

    const discoveredAccount = (() => {
        try {
            const parsed = JSON.parse(localStorage.getItem('tunecamp_sync_account') || 'null');
            return parsed && parsed.origin && parsed.username
                ? [{ instanceDomain: parsed.origin, localUsername: parsed.username }]
                : [];
        } catch (e) {
            return [];
        }
    })();

    const seen = new Set();
    return read('tunecamp_linked_instances')
        .concat(read('fid_registry'))
        .concat(discoveredAccount)
        .reduce((list, entry) => {
            if (!entry) return list;
            const domain = entry.instanceDomain || entry.instanceUrl;
            const username = entry.localUsername || entry.username || (identity && identity.alias) || '';
            if (!domain || !username) return list;
            const host = String(domain).replace(/^https?:\/\//, '').replace(/\/.*$/, '');
            const key = `${host}::${username}`;
            if (seen.has(key)) return list;
            seen.add(key);
            const isLocal = /^localhost(?::\d+)?$/i.test(host);
            list.push({ domain: host, username, baseUrl: `${isLocal ? 'http' : 'https'}://${host}` });
            return list;
        }, []);
}

function toAbsolute(url, baseUrl) {
    if (!url) return '';
    if (/^(https?:|data:|blob:)/.test(url)) return url;
    return baseUrl.replace(/\/+$/, '') + (url.startsWith('/') ? url : '/' + url);
}

/**
 * Turns one public "like" row into the track shape the library stores. The
 * stream URL is the instance's own; resolveAgainstNetwork() upgrades it to a
 * live copy when the aggregated catalog has one.
 */
export function likeToTrack(like, instance) {
    if (!like || like.type !== 'track') return null;
    const title = like.track_title || like.title;
    const artistName = like.track_artist || like.artist;
    if (!title || !artistName) return null;
    return {
        id: like.id,
        title,
        artistName,
        releaseTitle: like.album_title || '',
        coverUrl: toAbsolute(like.album_cover, instance.baseUrl),
        audioUrl: `${instance.baseUrl}/api/tracks/${like.id}/stream`,
        duration: like.duration || 0,
        siteUrl: instance.baseUrl
    };
}

/** Turns one public album/release "like" row into the album shape the library stores. */
export function likeToAlbum(like, instance) {
    if (!like || (like.type !== 'album' && like.type !== 'release')) return null;
    const title = like.album_title || like.title;
    if (!title) return null;
    const albumId = like.album_id != null ? like.album_id : like.id;
    return {
        id: albumId,
        slug: like.album_slug || '',
        title,
        artistName: like.album_artist || like.artist || 'Unknown Artist',
        year: like.album_year || null,
        type: like.album_type || (like.type === 'release' ? 'album' : 'album'),
        coverUrl: toAbsolute(
            like.album_cover || (albumId != null ? `/api/albums/${albumId}/cover` : ''),
            instance.baseUrl
        ),
        siteUrl: instance.baseUrl,
        tracks: []
    };
}

/**
 * Prefers the copy the player already found on the network: it is the one known
 * to be reachable, and it carries the duration and cover the public likes
 * payload leaves out.
 */
export function resolveAgainstNetwork(track, liveIndex) {
    if (!liveIndex) return track;
    const live = liveIndex.get(Library.trackKey(track));
    return live || track;
}

async function fetchJson(url) {
    const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

/** Turns one row of a public playlist or album detail into the track shape the library stores. */
export function playlistTrackToTrack(row, instance) {
    if (!row || !row.title) return null;
    return {
        id: row.id,
        title: row.title,
        artistName: row.artistName || row.artist_name || 'Unknown Artist',
        releaseTitle: row.albumTitle || row.album_title || '',
        coverUrl: toAbsolute(row.coverUrl || (row.id != null ? `/api/tracks/${row.id}/cover` : ''), instance.baseUrl),
        audioUrl: toAbsolute(row.streamUrl || `/api/tracks/${row.id}/stream`, instance.baseUrl),
        duration: row.duration || 0,
        siteUrl: instance.baseUrl
    };
}

/**
 * Enriches a liked album with tracks and artist name from the live network catalog
 * or, when needed, the origin instance's `/api/albums/:id` route.
 */
export async function resolveAlbum(album, instance, { liveAlbumIndex, liveIndex, fetchImpl } = {}) {
    if (!album) return null;
    const isUnknownArtist = !album.artistName || album.artistName === 'Unknown Artist';
    let live = liveAlbumIndex ? liveAlbumIndex.get(Library.albumKey(album)) : null;

    if (!live && liveAlbumIndex && isUnknownArtist) {
        const wantHost = instance && instance.domain;
        const wantId = album.id != null ? String(album.id) : null;
        const wantTitle = String(album.title || '').trim().toLowerCase();
        for (const candidate of liveAlbumIndex.values()) {
            const candidateHost = (() => {
                try { return new URL(candidate.siteUrl).host; } catch (e) { return ''; }
            })();
            if (wantHost && wantId && candidateHost === wantHost && String(candidate.id) === wantId) {
                live = candidate;
                break;
            }
            if (wantTitle && String(candidate.title || '').trim().toLowerCase() === wantTitle) {
                live = candidate;
                break;
            }
        }
    }

    let resolved = live
        ? {
            ...album,
            title: live.title || album.title,
            artistName: live.artistName || album.artistName,
            coverUrl: live.coverUrl || album.coverUrl,
            year: live.year || album.year,
            type: live.type || album.type,
            slug: live.slug || album.slug,
            siteUrl: live.siteUrl || album.siteUrl,
            tracks: Array.isArray(live.tracks) ? live.tracks : []
        }
        : { ...album };

    const needsTracks = !resolved.tracks || !resolved.tracks.length;
    const needsArtist = !resolved.artistName || resolved.artistName === 'Unknown Artist';
    if ((needsTracks || needsArtist) && instance && instance.baseUrl && album.id != null) {
        try {
            const get = fetchImpl || fetchJson;
            const remote = await get(`${instance.baseUrl}/api/albums/${encodeURIComponent(album.id)}`);
            if (remote && typeof remote === 'object') {
                const remoteArtist = remote.album_artist || remote.albumArtist || remote.artistName || remote.artist_name;
                const tracks = Array.isArray(remote.tracks)
                    ? remote.tracks
                        .map((row) => playlistTrackToTrack({
                            ...row,
                            artistName: row.artistName || row.artist_name || remoteArtist || resolved.artistName,
                            albumTitle: remote.title || resolved.title,
                            coverUrl: row.coverUrl || row.coverImage || resolved.coverUrl
                        }, instance))
                        .filter(Boolean)
                        .map((t) => resolveAgainstNetwork(t, liveIndex))
                    : [];
                resolved = {
                    ...resolved,
                    title: remote.title || resolved.title,
                    artistName: remoteArtist || resolved.artistName || 'Unknown Artist',
                    coverUrl: resolved.coverUrl || toAbsolute(remote.coverImage || remote.cover_path || `/api/albums/${album.id}/cover`, instance.baseUrl),
                    year: remote.year || resolved.year,
                    type: remote.type || resolved.type,
                    slug: remote.slug || resolved.slug,
                    tracks: tracks.length ? tracks : (resolved.tracks || [])
                };
            }
        } catch (e) {
            // Album detail fetch is best-effort: keep metadata from /public if unreachable.
        }
    }

    return resolved;
}

/** Reads one instance's public activity for the linked account. */
export async function fetchInstanceActivity(instance, { fetchImpl } = {}) {
    const get = fetchImpl || fetchJson;
    const data = await get(`${instance.baseUrl}/api/auth/zen/user/${encodeURIComponent(instance.username)}/public`);
    return {
        likes: Array.isArray(data && data.publicLikes) ? data.publicLikes : [],
        artists: Array.isArray(data && data.publicArtists) ? data.publicArtists : [],
        playlists: Array.isArray(data && data.publicPlaylists) ? data.publicPlaylists : []
    };
}

/**
 * Copies one public playlist into the library, or tops up the copy a previous
 * run made. Never destructive: a track the listener removed from their copy
 * comes back, but nothing they added is lost.
 */
async function importPlaylist(instance, entry, { liveIndex, fetchImpl }) {
    const get = fetchImpl || fetchJson;
    const remote = await get(`${instance.baseUrl}/api/playlists/${encodeURIComponent(entry.id)}/public`);
    const rows = Array.isArray(remote && remote.tracks) ? remote.tracks : [];
    if (!rows.length) return { added: 0, created: false };

    const origin = `${instance.domain}/${entry.id}`;
    let playlist = Library.findPlaylistByOrigin(origin);
    const created = !playlist;
    if (!playlist) {
        playlist = Library.createPlaylist(remote.name || entry.name || 'Imported playlist', {
            importedFrom: origin,
            importedOwner: remote.username || instance.username
        });
    }

    let added = 0;
    for (const row of rows) {
        const track = playlistTrackToTrack(row, instance);
        if (!track) continue;
        if (Library.addToPlaylist(playlist.id, resolveAgainstNetwork(track, liveIndex))) added++;
    }
    return { added, created };
}

/**
 * Imports every linked instance's track likes, album likes, followed artists,
 * and the tracks of any public playlist the instance is new enough to expose.
 * Idempotent: running it again re-adds nothing, because items are keyed by what
 * they are and imported playlists carry where they came from.
 */
export async function importFrom(instances, { liveIndex, liveAlbumIndex, fetchImpl, includePlaylists = true, respectTombstones = false } = {}) {
    const summary = {
        added: 0, alreadyThere: 0,
        albumsAdded: 0, albumsAlreadyThere: 0,
        artistsAdded: 0, artistsAlreadyThere: 0,
        playlists: 0, playlistTracks: 0, playlistsUnavailable: 0,
        instances: []
    };

    const opts = respectTombstones ? { respectTombstone: true } : undefined;

    for (const instance of instances) {
        const result = {
            domain: instance.domain, username: instance.username,
            added: 0, alreadyThere: 0,
            albumsAdded: 0, albumsAlreadyThere: 0,
            artistsAdded: 0, artistsAlreadyThere: 0,
            playlists: 0, playlistTracks: 0, playlistsUnavailable: 0,
            error: null
        };
        try {
            const { likes, artists, playlists } = await fetchInstanceActivity(instance, { fetchImpl });

            for (const like of likes) {
                if (!like) continue;
                if (like.type === 'track') {
                    const track = likeToTrack(like, instance);
                    if (!track) continue;
                    if (Library.addFavorite(resolveAgainstNetwork(track, liveIndex), opts)) result.added++;
                    else result.alreadyThere++;
                } else if (like.type === 'album' || like.type === 'release') {
                    const album = likeToAlbum(like, instance);
                    if (!album) continue;
                    const resolved = await resolveAlbum(album, instance, { liveAlbumIndex, liveIndex, fetchImpl });
                    if (Library.addAlbum(resolved, opts)) result.albumsAdded++;
                    else result.albumsAlreadyThere++;
                } else if (like.type === 'artist') {
                    const name = like.artist_name || like.name;
                    if (!name) continue;
                    if (Library.addArtist(name, opts)) result.artistsAdded++;
                    else result.artistsAlreadyThere++;
                }
            }

            for (const artist of artists) {
                const name = typeof artist === 'string' ? artist : (artist && artist.name);
                if (!name) continue;
                if (Library.addArtist(name, opts)) result.artistsAdded++;
                else result.artistsAlreadyThere++;
            }

            if (includePlaylists) {
                for (const entry of playlists) {
                    try {
                        const outcome = await importPlaylist(instance, entry, { liveIndex, fetchImpl });
                        result.playlists++;
                        result.playlistTracks += outcome.added;
                    } catch (e) {
                        // An instance without the anonymous read answers 404 here:
                        // the playlist exists but cannot be fetched, which is worth
                        // saying rather than passing over in silence.
                        result.playlistsUnavailable++;
                    }
                }
            }
        } catch (e) {
            result.error = e.name === 'TimeoutError' ? 'did not answer in time' : e.message;
        }
        [
            'added', 'alreadyThere',
            'albumsAdded', 'albumsAlreadyThere',
            'artistsAdded', 'artistsAlreadyThere',
            'playlists', 'playlistTracks', 'playlistsUnavailable'
        ].forEach((k) => { summary[k] += result[k]; });
        summary.instances.push(result);
    }

    return summary;
}

/** One line summing up a run, for the menu. */
export function describeImport(summary) {
    if (!summary.instances.length) return 'No linked instances to import from.';
    const failed = summary.instances.filter((i) => i.error);
    const parts = [];
    if (summary.added) parts.push(`${summary.added} favourite${summary.added === 1 ? '' : 's'} imported`);
    if (summary.albumsAdded) parts.push(`${summary.albumsAdded} album${summary.albumsAdded === 1 ? '' : 's'} imported`);
    if (summary.artistsAdded) parts.push(`${summary.artistsAdded} artist${summary.artistsAdded === 1 ? '' : 's'} imported`);
    const already = (summary.alreadyThere || 0) + (summary.albumsAlreadyThere || 0) + (summary.artistsAlreadyThere || 0);
    if (already) parts.push(`${already} already saved`);
    if (!summary.added && !summary.albumsAdded && !summary.artistsAdded && !already) parts.push('nothing to import');
    if (summary.playlists) {
        parts.push(`${summary.playlists} playlist${summary.playlists === 1 ? '' : 's'} imported`
            + (summary.playlistTracks ? ` (${summary.playlistTracks} tracks)` : ''));
    }
    if (summary.playlistsUnavailable) {
        parts.push(`${summary.playlistsUnavailable} playlist${summary.playlistsUnavailable === 1 ? '' : 's'} not readable on that instance`);
    }
    if (failed.length) parts.push(`${failed.length} instance${failed.length === 1 ? '' : 's'} unreachable`);
    return parts.join(' · ');
}
