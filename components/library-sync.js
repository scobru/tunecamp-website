/**
 * Optional sync of the personal library through a TuneCamp account.
 *
 * The library itself lives in localStorage and works with no account at all.
 * When a listener signs in here with the username and password of an account
 * on a TuneCamp instance, this mirrors the same library to that instance so it
 * follows them to another browser or device. The instance hands back a token
 * that opens only its library-sync routes (/api/library), never a full session.
 *
 * What crosses the wire:
 *
 *   favorites|albums|artists|playlists/<id>  { d: <JSON>, at, del }   private to the account
 *   shared/<id>                              { d: <JSON>, at, del }   PUBLIC: anyone with the link
 *
 * Records are not encrypted: the password reaches the instance at sign-in, so a
 * key derived from it would hide nothing from the instance's operator.
 *
 * Listening history and player preferences are never synced.
 */

import * as Library from './library.js';

const PRIVATE_BUCKETS = ['favorites', 'albums', 'artists', 'playlists'];
const API = '/api/library/';
/** Old FID-era share links: the owner was a 43-character Ed25519 public key. */
const LEGACY_API = '/api/auth/zen/library/';
const KEY_SHAPE = /^[A-Za-z0-9_-]{43}$/;
const SESSION_KEY = 'tunecamp_library_session';
/** Coalesces a burst of edits (and swallows the echo of an incoming merge). */
const PUSH_DEBOUNCE_MS = 400;
/** A request that never answers must not wedge the queue. */
const REQUEST_TIMEOUT_MS = 10000;
/** Backoff after a failed batch, so a down instance is retried but not hammered. */
const RETRY_MS = 15000;
/** Another device may have written while this one's clock was behind; re-read a little further back. */
const PULL_OVERLAP_MS = 5 * 60 * 1000;
/** How often an open player looks for changes made on another device. */
const POLL_MS = 60000;
const RECORDS_PER_PUT = 100;
const RECORD_BYTE_BUDGET = 60 * 1000; // the server refuses records over 64 KB
/** One shared playlist is one record, so it cannot grow without bound. */
export const SHARED_TRACK_LIMIT = 200;

const enc = new TextEncoder();

/** The last write on a record, whichever kind it was. Mirrors library.js. */
function stampOf(record) {
    return (record && (record.deletedAt || record.updatedAt || record.addedAt)) || 0;
}

/** Library keys may contain `/`, which is the API's own path separator. */
function nodeId(key) {
    return encodeURIComponent(String(key));
}

/* --------------------------------------------------------------- session */

/** Accepts `host`, `host:port` or a full URL; returns an https origin (http only for localhost). */
export function normalizeInstance(raw) {
    const text = String(raw || '').trim();
    if (!text) return null;
    try {
        const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
        return url.protocol === 'https:' || url.hostname === 'localhost' ? url.origin : null;
    } catch (e) {
        return null;
    }
}

/** The signed-in account: `{ instance, username, token }`, or null. */
export function readSession() {
    try {
        const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
        return s && s.instance && s.username && s.token ? s : null;
    } catch (e) {
        return null;
    }
}

export function signOut() {
    try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* storage unavailable */ }
}

/** Signs in on an instance; saves and returns the session, or throws with the instance's answer. */
export async function signIn({ instance, username, password, fetchImpl }) {
    const origin = normalizeInstance(instance);
    if (!origin) throw new Error('Enter the address of a TuneCamp instance (https)');
    const res = await (fetchImpl || fetch)(`${origin}${API}login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.token) throw new Error(data.error || `${new URL(origin).host} answered ${res.status}`);
    const session = { instance: origin, username: data.username || username, token: data.token };
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    return session;
}

/* ------------------------------------------------------------ share links */

/**
 * `?pl=<owner>.<id>@<host>` — the shareable address of a public playlist. The owner is
 * the username, percent-encoded with its dots too, so the first `.` always ends it.
 */
export function shareToken(username, id, instance) {
    return `${encodeURIComponent(username).replace(/\./g, '%2E')}.${id}@${new URL(instance).host}`;
}

export function parseShareToken(token) {
    const raw = String(token || '');
    const at = raw.lastIndexOf('@');
    const dot = raw.indexOf('.');
    if (at <= 0 || dot <= 0 || dot > at - 1 || at === raw.length - 1) return null;
    const host = raw.slice(at + 1);
    let instance, owner;
    try {
        instance = new URL(`https://${host}`);
        owner = decodeURIComponent(raw.slice(0, dot));
    } catch (e) {
        return null;
    }
    if (instance.host !== host.toLowerCase()) return null;
    return { owner, id: raw.slice(dot + 1, at), instance: instance.origin };
}

/**
 * Fetches a public playlist without any identity — this is what opening a
 * shared link does. Resolves null when nothing answers before `timeout`, which
 * is the normal outcome when the instance is unreachable or the owner
 * unpublished the playlist.
 */
export async function fetchSharedPlaylist({ instance, owner, id, timeout = 8000, fetchImpl }) {
    const o = encodeURIComponent(owner), i = encodeURIComponent(id);
    // shortcut: FID-era links keep working only while the instance still serves the zen route.
    const url = KEY_SHAPE.test(owner) ? `${instance}${LEGACY_API}${o}/shared/${i}` : `${instance}${API}shared/${o}/${i}`;
    try {
        const res = await (fetchImpl || fetch)(url, {
            signal: AbortSignal.timeout(timeout)
        });
        if (!res.ok) return null;
        const node = await res.json();
        if (!node || !Array.isArray(node.items)) return null;
        return { id, owner: node.owner || owner, name: node.name || 'Shared playlist', items: node.items };
    } catch (e) {
        return null;
    }
}

/** The shared playlist as stored: JSON in `d`, trimmed until it fits one record. */
function sharedPayload(pl, owner) {
    let items = (pl.items || []).slice(0, SHARED_TRACK_LIMIT);
    for (;;) {
        const d = JSON.stringify({ name: pl.name || 'Shared playlist', owner: owner || '', items });
        if (enc.encode(d).length < RECORD_BYTE_BUDGET || !items.length) return d;
        items = items.slice(0, Math.floor(items.length * 0.8));
    }
}

/**
 * Wires a library to a signed-in account (see readSession). Returns a handle; nothing
 * happens until start(). Safe to construct when the instance is unreachable:
 * local edits keep working and the pushes simply never leave the browser.
 */
export function createSync({ session, onStatus, fetchImpl }) {
    const { username: alias, token } = session;
    const base = new URL(session.instance).origin;
    const host = new URL(session.instance).host;
    const path = API + 'me';
    let pushTimer = null;
    let pollTimer = null;
    let unsubscribeLibrary = null;
    let running = false;
    let cursor = 0;

    /** bucket/id -> the stamp last seen on the wire, in either direction. */
    const settled = new Map();
    const status = {
        enabled: false, connected: false, alias, host,
        pushed: 0, pulled: 0,
        /** Items changed locally that the instance has not acknowledged yet. */
        pending: 0,
        /**
         * Live items this identity keeps mirrored. Reported because pushed/pulled
         * count only this session's traffic: a listener who returns already in
         * sync legitimately transfers nothing, and a bare "0 sent, 0 received"
         * reads as a failure when it means "up to date".
         */
        mirrored: 0,
        lastError: null
    };
    let pushing = false;
    let pushQueued = false;

    function report() {
        if (onStatus) onStatus(Object.assign({}, status));
    }

    /** One authenticated request. Throws with the server's message on any non-2xx answer. */
    async function call(method, body, query = '') {
        const res = await (fetchImpl || fetch)(base + path + query, {
            method,
            headers: Object.assign({ Authorization: `Bearer ${token}` }, body ? { 'Content-Type': 'application/json' } : {}),
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(`${host} answered ${res.status}${data.error ? ': ' + data.error : ''}`);
        return data;
    }

    function markSettled(bucket, id, stamp) {
        settled.set(bucket + '/' + id, stamp);
    }

    /**
     * Applies one record from the instance. pull() calls this; it is also the
     * seam the tests drive directly.
     */
    async function applyRemote(bucket, id, node) {
        if (!node || typeof node !== 'object' || !PRIVATE_BUCKETS.includes(bucket)) return;
        const key = decodeURIComponent(id);
        const stamp = Number(node.at) || 0;
        if (settled.get(bucket + '/' + id) === stamp) return;

        let record;
        if (node.del) {
            record = bucket === 'playlists' ? { id: key, deletedAt: stamp } : { key, deletedAt: stamp };
        } else if (node.d) {
            try {
                record = JSON.parse(node.d);
            } catch (e) {
                // Corrupt: skip it rather than letting one bad record stop the rest of the sync.
                return;
            }
            if (!record || typeof record !== 'object') return;
        } else {
            return;
        }

        markSettled(bucket, id, stamp);
        const applied = Library.mergeRemote({ [bucket]: { [key]: record } });
        if (applied.length) {
            status.pulled += applied.length;
            report();
        }
    }

    /** Reads what changed on the instance since the last look (with some overlap). */
    async function pull() {
        if (!running) return;
        try {
            const { records } = await call('GET', undefined, `?since=${Math.max(0, cursor - PULL_OVERLAP_MS)}`);
            for (const r of records || []) {
                await applyRemote(r.bucket, r.id, r);
                cursor = Math.max(cursor, Number(r.at) || 0);
            }
            status.connected = true;
            status.lastError = null;
        } catch (e) {
            status.connected = false;
            status.lastError = e.message;
        }
        report();
    }

    /** Live (non-tombstoned) items across the synced buckets. */
    function countLiveItems() {
        const state = Library.readState();
        return PRIVATE_BUCKETS.reduce((total, bucket) => {
            const items = state[bucket] || {};
            return total + Object.keys(items).filter((key) => items[key] && !items[key].deletedAt).length;
        }, 0);
    }

    /** Everything whose current stamp differs from what the wire last carried. */
    function pendingChanges() {
        const state = Library.readState();
        const changes = [];
        PRIVATE_BUCKETS.forEach((bucket) => {
            const items = state[bucket] || {};
            Object.keys(items).forEach((key) => {
                const record = items[key];
                const stamp = stampOf(record);
                const id = nodeId(key);
                if (settled.get(bucket + '/' + id) !== stamp) changes.push({ bucket, id, record, stamp });
            });
        });
        return changes;
    }

    /** Public playlists are republished in the clear; unpublishing tombstones the shared copy. */
    function pendingShared() {
        const state = Library.readState();
        const changes = [];
        for (const id of Object.keys(state.playlists || {})) {
            const pl = state.playlists[id];
            const wanted = !!(pl && pl.isPublic && !pl.deletedAt);
            const stamp = stampOf(pl);
            const marker = 'shared/' + id;
            if (settled.get(marker) === (wanted ? stamp : -stamp)) continue;
            changes.push({
                marker, wanted, stamp,
                record: wanted
                    ? { bucket: 'shared', id, d: sharedPayload(pl, alias), at: stamp, del: 0 }
                    : { bucket: 'shared', id, d: '', at: stamp, del: 1 }
            });
        }
        return changes;
    }

    async function pushOnce() {
        if (!running) return;
        // One push at a time: a second run would re-send what the first is still
        // waiting on, and both would fight over the same settled markers.
        if (pushing) { pushQueued = true; return; }
        pushing = true;
        let stalled = false;
        try {
            const changes = pendingChanges();
            const shared = pendingShared();
            status.pending = changes.length + shared.length;
            report();
            const batches = [];
            for (const list of [changes, shared]) {
                for (let i = 0; i < list.length; i += RECORDS_PER_PUT) batches.push(list.slice(i, i + RECORDS_PER_PUT));
            }

            const sendBatch = async (batch) => {
                const records = batch.map((c) => c.marker
                    ? c.record
                    : {
                        bucket: c.bucket, id: c.id, at: c.stamp,
                        ...(c.record.deletedAt ? { d: '', del: 1 } : { d: JSON.stringify(c.record), del: 0 })
                    });
                await call('PUT', { records });
                batch.forEach((c) => (c.marker ? settled.set(c.marker, c.wanted ? c.stamp : -c.stamp) : markSettled(c.bucket, c.id, c.stamp)));
                status.pushed += batch.length;
                status.pending -= batch.length;
                status.connected = true;
                status.lastError = null;
                report();
            };

            for (const batch of batches) {
                if (!running) break;
                await sendBatch(batch);
            }
        } catch (e) {
            stalled = true;
            status.connected = false;
            status.lastError = e.message;
        } finally {
            pushing = false;
            status.pending = pendingChanges().length + pendingShared().length;
            status.mirrored = countLiveItems();
            report();
        }
        // Nothing is marked settled on a failure, so the next attempt simply
        // finds the same work waiting.
        if (stalled && running) setTimeout(() => { if (running) pushOnce(); }, RETRY_MS);
        else if (pushQueued) { pushQueued = false; schedulePush(); }
    }

    function schedulePush() {
        clearTimeout(pushTimer);
        pushTimer = setTimeout(() => {
            pushOnce().catch((e) => { status.lastError = e.message; report(); });
        }, PUSH_DEBOUNCE_MS);
    }

    function onVisible() {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') pull();
    }

    function start() {
        if (running) return handle;
        running = true;
        status.enabled = true;
        status.mirrored = countLiveItems();
        unsubscribeLibrary = Library.subscribe(schedulePush);
        // Read before writing, so a device that was offline merges instead of racing.
        pull().then(schedulePush);
        pollTimer = setInterval(pull, POLL_MS);
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
        report();
        return handle;
    }

    function stop() {
        running = false;
        status.enabled = false;
        status.connected = false;
        clearTimeout(pushTimer);
        clearInterval(pollTimer);
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
        if (unsubscribeLibrary) unsubscribeLibrary();
        unsubscribeLibrary = null;
        report();
        return handle;
    }

    const handle = {
        start,
        stop,
        /** Entry point for one incoming record; see applyRemote. */
        receive: (bucket, id, node) => applyRemote(bucket, id, node),
        /** Reads from the instance now instead of waiting for the next poll. */
        pull,
        /** Forces a push now instead of waiting out the debounce. */
        flush: () => pushOnce(),
        status: () => Object.assign({}, status),
        shareTokenFor: (id) => shareToken(alias, id, base)
    };
    return handle;
}
