/**
 * Tests for components/library-sync.js against an in-process stand-in for the
 * TuneCamp server's /api/library routes (same contract: password login hands out
 * a bearer token, last write wins by `at`, tombstones, public shared playlists).
 *
 *     node --experimental-default-type=module tests/library-sync.test.js
 *
 * Two "devices" are the same process with the library reset in between, which
 * is what a second browser looks like to the sync layer.
 */
const store = new Map();
globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
};
globalThis.window = { addEventListener() {} };

const Library = await import('../components/library.js');
const Sync = await import('../components/library-sync.js');

let passed = 0;
function ok(cond, msg) { if (!cond) throw new Error('FAIL: ' + msg); passed++; }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The server's contract, minimal: mirrors routes/auth/library.ts createLibraryRoutes. */
function fakeInstance({ accounts }) {
    const rows = new Map(); // username/bucket/id -> { d, at, del }
    const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
    const fetchImpl = async (url, init = {}) => {
        const u = new URL(url);
        const method = init.method || 'GET';
        if (u.pathname === '/api/library/login') {
            const { username, password } = JSON.parse(init.body);
            return accounts.get(username) === password ? json(200, { token: `tok-${username}`, username }) : json(401, { error: 'Invalid credentials' });
        }
        const shared = u.pathname.match(/^\/api\/library\/shared\/([^/]+)\/(.+)$/);
        if (shared) {
            const row = rows.get(`${decodeURIComponent(shared[1])}/shared/${decodeURIComponent(shared[2])}`);
            return row && !row.del ? json(200, { ...JSON.parse(row.d), at: row.at }) : json(404, {});
        }
        if (u.pathname !== '/api/library/me') return json(404, { error: 'Not found' });
        const auth = String((init.headers || {}).Authorization || '');
        const user = auth.startsWith('Bearer tok-') ? auth.slice(11) : null;
        if (!user || !accounts.has(user)) return json(401, { error: 'Not signed in' });
        if (method === 'GET') {
            const since = Number(u.searchParams.get('since')) || 0;
            const records = [...rows].filter(([k, r]) => k.startsWith(user + '/') && r.at > since)
                .map(([k, r]) => ({ bucket: k.split('/')[1], id: k.split('/').slice(2).join('/'), ...r }));
            return json(200, { records });
        }
        for (const r of JSON.parse(init.body).records) {
            const k = `${user}/${r.bucket}/${r.id}`;
            const old = rows.get(k);
            if (!old || r.at > old.at) rows.set(k, { d: r.del ? '' : r.d, at: r.at, del: r.del });
        }
        return json(200, { ok: true });
    };
    return { fetchImpl, rows };
}

const track = (n) => ({ id: n, title: `Song ${n}`, artistName: 'Nina K', siteUrl: 'https://a.test', audioUrl: 'https://a.test/s.mp3' });
const INSTANCE = 'https://sudorecords.test';
const server = fakeInstance({ accounts: new Map([['alice', 'pw'], ['bob', 'pw2']]) });

// --- sign in ---------------------------------------------------------------
ok(Sync.normalizeInstance('sudorecords.test') === INSTANCE && Sync.normalizeInstance('http://evil.test') === null, 'instances are https origins');
let failed = null;
try { await Sync.signIn({ instance: INSTANCE, username: 'alice', password: 'nope', fetchImpl: server.fetchImpl }); } catch (e) { failed = e.message; }
ok(failed === 'Invalid credentials' && Sync.readSession() === null, 'a wrong password is reported and nothing is saved');
const session = await Sync.signIn({ instance: 'sudorecords.test', username: 'alice', password: 'pw', fetchImpl: server.fetchImpl });
ok(session.instance === INSTANCE && session.token === 'tok-alice' && Sync.readSession().username === 'alice', 'a sign-in is saved on this device');
Sync.signOut();
ok(Sync.readSession() === null, 'sign out forgets it');

// --- share links ----------------------------------------------------------
const token = Sync.shareToken('a.li ce', 'id.with.dots', 'https://sudorecords.test:8443');
const parsed = Sync.parseShareToken(token);
ok(parsed && parsed.owner === 'a.li ce' && parsed.id === 'id.with.dots' && parsed.instance === 'https://sudorecords.test:8443', 'share token round-trips, dots in owner and id and a port included');
ok(Sync.parseShareToken('garbage') === null && Sync.parseShareToken('alice.x@') === null, 'malformed tokens are refused');
ok(Sync.parseShareToken('alice.x@evil.test/path') === null, 'a host with a path is refused');

// --- device A pushes, device B pulls ---------------------------------------
Library._resetForTests();
Library.addFavorite(track(1));
Library.addFavorite(track(2));
Library.addAlbum({ id: 10, title: 'Playground', artistName: 'Nina K', siteUrl: 'https://a.test', tracks: [track(1)] });
Library.addArtist('Nina K');
const playlist = Library.createPlaylist('Nightshift');
Library.addToPlaylist(playlist.id, track(1));

const a = Sync.createSync({ session, fetchImpl: server.fetchImpl });
a.start();
await wait(100);
await a.flush();
ok(a.status().connected && a.status().pending === 0, 'device A is connected with nothing pending');
ok(a.status().pushed >= 5, 'device A pushed its favorites, album, artist and playlist: ' + a.status().pushed);
const wire = JSON.stringify([...server.rows.values()]);
ok(wire.includes('Nightshift') && [...server.rows.keys()].every((k) => k.startsWith('alice/')), 'records land under the signed-in account');
a.stop();

Library._resetForTests();
ok(Library.listFavorites().length === 0 && Library.listAlbums().length === 0, 'device B starts empty');
const b = Sync.createSync({ session, fetchImpl: server.fetchImpl });
b.start();
await wait(100);
await b.pull();
ok(Library.listFavorites().length === 2, 'device B receives both favorites');
ok(Library.listAlbums().length === 1 && Library.listAlbums()[0].title === 'Playground', 'and the saved album');
ok(Library.listArtists().length === 1 && Library.listPlaylists().length === 1, 'and the artist and the playlist');
ok(Library.listPlaylists()[0].items.length === 1, 'with the playlist contents intact');

// --- deletes travel as tombstones -------------------------------------------
Library.toggleFavorite(track(2));
await wait(50);
await b.flush();
b.stop();
Library._resetForTests();
const c = Sync.createSync({ session, fetchImpl: server.fetchImpl });
c.start();
await wait(100);
await c.pull();
ok(Library.listFavorites().length === 1, 'an un-favorited song stays gone on another device');

// --- shared playlists -------------------------------------------------------
const mine = Library.listPlaylists()[0];
Library.setPlaylistPublic(mine.id, true);
await wait(50);
await c.flush();
const shared = await Sync.fetchSharedPlaylist({ instance: INSTANCE, owner: 'alice', id: mine.id, fetchImpl: server.fetchImpl });
ok(shared && shared.name === 'Nightshift' && shared.owner === 'alice' && shared.items.length === 1, 'a published playlist opens for anyone');
Library.setPlaylistPublic(mine.id, false);
await wait(50);
await c.flush();
ok(await Sync.fetchSharedPlaylist({ instance: INSTANCE, owner: 'alice', id: mine.id, fetchImpl: server.fetchImpl }) === null, 'unpublishing it closes the link');
c.stop();

// --- refusals are reported, not swallowed ------------------------------------
Library._resetForTests();
Library.addFavorite(track(9));
const stranger = Sync.createSync({ session: { instance: INSTANCE, username: 'eve', token: 'tok-eve' }, fetchImpl: server.fetchImpl });
stranger.start();
await wait(100);
await stranger.flush();
ok(!stranger.status().connected && /401/.test(stranger.status().lastError || ''), 'a token the instance refuses is reported: ' + stranger.status().lastError);
ok(stranger.status().pending > 0, 'its changes stay queued rather than being dropped');
stranger.stop();

console.log(`ok — ${passed} assertions passed`);
process.exit(0);
