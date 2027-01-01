import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { setup } from './kit.mjs';

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]
]);
const name = p => p.toText();
const first = ps => ps[0]?.toText() ?? null;
function unwrap(reply) {
  if ('err' in reply) throw new Error(reply.err);
  return reply.ok;
}

export async function demoSession(pic, interrupted = false, multi = false) {
  const { api, connect, prepare } = await setup(pic);
  unwrap(await connect(await prepare()));
  unwrap(await api.write('A note on the first canister.'));
  if (multi) {
    unwrap(await api.enableMulti((await api.state()).generation));
    for (let i = 0; i < 2; i++) unwrap(await connect(await prepare()));
  }
  let prepared = await prepare();
  if (interrupted) {
    unwrap(await api.hold());
    unwrap(await api.begin(prepared, (await api.state()).generation));
    // Leave the installation pending, just as if the caller had closed the tab.
  }

  async function snapshot() {
    const s = await api.state();
    const stores = s.stores.map(name);
    if (prepared && stores.includes(name(prepared))) prepared = null;
    return {
      generation: Number(s.generation), held: s.held, writer: first(s.writer),
      pending: first(s.pending), prepared: prepared?.toText() ?? null, stores,
      writers: s.writers.map(w => ({
        target: name(w.target), mode: Object.keys(w.mode)[0], reserved: Number(w.reserved),
        pending: Number(w.pending), cooldown: Number(w.cooldown)
      })),
      capacity: Number(s.capacity), remaining: Number(s.remaining),
      notes: s.notes.map(n => ({ id: Number(n.id), home: name(n.home) }))
    };
  }

  async function action(command, body) {
    const s = await snapshot();
    switch (command) {
      case 'multi':
        if (s.generation !== body.generation) throw new Error('Review the current writer.');
        unwrap(await api.enableMulti(BigInt(body.generation)));
        return 'Multi-writer mode enabled for this session. Connect another canister to share writes.';
      case 'drain':
      case 'rejoin': {
        if (body.generation !== s.generation) throw new Error('Writer list changed. Review it again.');
        const target = (await api.state()).writers.find(w => name(w.target) === body.target)?.target;
        if (!target) throw new Error('Choose a writer.');
        unwrap(await api[command](target, BigInt(body.generation)));
        return command === 'drain' ? 'Drained. Existing notes keep their routes.' : 'Writer verified and active.';
      }
      case 'batch': {
        if (body.generation !== s.generation || !s.writers.length) throw new Error('Review the writer list.');
        let saved = 0;
        for (; saved < 12; saved++) {
          const reply = await api.write('Batch sample ' + (s.notes.length + saved + 1));
          if ('err' in reply) throw new Error('Saved ' + saved + ' of 12. ' + reply.err);
        }
        return 'Saved 12 notes. Select a note to check its original store.';
      }
      case 'check': {
        const store = (await api.state()).stores.find(p => name(p) === body.target);
        if (!store) throw new Error('Choose a connected canister.');
        const { count, cycles } = unwrap(await api.checkStore(store));
        return 'Canister ' + (s.stores.indexOf(body.target) + 1) + ' verified · ' +
          count + (count === 1n ? ' note' : ' notes') + ' · ' +
          cycles.toLocaleString('en-US') + ' local cycles remaining';
      }
      case 'connect':
        if (!prepared || s.pending || body.target !== s.prepared || body.generation !== s.generation)
          throw new Error('Target or generation changed. Review the refreshed plan.');
        unwrap(await connect(prepared, BigInt(body.generation)));
        return 'Connected. Temporary controller access removed.';
      case 'resume':
        if (!s.pending || body.target !== s.pending) throw new Error('Review the pending target.');
        if (prepared?.toText() !== s.pending) throw new Error('Local target does not match.');
        unwrap(await api.resume(prepared));
        return 'Connection verified.';
      case 'prepare':
        if (prepared || s.pending || s.stores.length >= 6) throw new Error('Cannot prepare another target.');
        prepared = await prepare();
        return 'Local target ready.';
      case 'hold':
        unwrap(await api.hold());
        return 'New writes paused.';
      case 'reopen':
        if (s.generation !== body.generation) {
          const next = s.pending ? 'A connection is pending. Resume checks before reopening writes.'
            : s.held ? 'Review the current writer before reopening writes.' : 'Writes are already open.';
          throw new Error('This tab is out of date. ' + next);
        }
        unwrap(await api.reopen(BigInt(body.generation)));
        return 'Checks passed. Writes reopened.';
      case 'write':
        if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 100)
          throw new Error('Enter a note of up to 100 characters.');
        if (s.generation !== body.generation) throw new Error('Destination changed. Review it again.');
        return 'Saved note ' + unwrap(await api.write(body.text)) + '.';
      case 'read':
        if (!Number.isSafeInteger(body.id) || body.id < 1) throw new Error('Invalid note ID.');
        return unwrap(await api.read(BigInt(body.id)));
      default:
        throw new Error('Unknown action.');
    }
  }
  return { action, snapshot };
}

// Only bind to loopback. This single-user helper speaks to its own disposable
// PocketIC instance. It cannot be pointed at another host or a mainnet target.
export async function serve(session) {
  let busy = false;
  let host;
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    function send(status, value) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(value));
    }
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host))
      return send(403, { error: 'Use the local demo URL.' });
    if (req.method === 'GET' && files.has(req.url)) {
      const [file, mime] = files.get(req.url);
      res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' });
      return res.end(readFileSync(new URL('../web/' + file, import.meta.url)));
    }
    if (req.method === 'GET' && req.url === '/api/state') {
      try { return send(200, await session.snapshot()); }
      catch { return send(503, { error: 'Cannot read the local coordinator.' }); }
    }
    if (req.method !== 'POST' || !req.url.startsWith('/api/')) return send(404, { error: 'Unknown path.' });
    if (req.headers['x-kit-demo'] !== '1' || req.headers['content-type'] !== 'application/json')
      return send(400, { error: 'Expected a dashboard request.' });

    let data = '';
    for await (const chunk of req.setEncoding('utf8')) {
      if (data.length + chunk.length > 2048) return send(413, { error: 'Request too large.' });
      data += chunk;
    }
    if (busy) return send(409, { error: 'Another action is running. Refresh to check the outcome.' });
    busy = true;
    try {
      const result = await session.action(req.url.slice(5), JSON.parse(data));
      send(200, { ...await session.snapshot(), result });
    } catch (e) {
      send(409, { error: e.message });
    } finally {
      busy = false;
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  host = '127.0.0.1:' + server.address().port;
  return { url: 'http://' + host, close: () => new Promise(resolve => server.close(resolve)) };
}
