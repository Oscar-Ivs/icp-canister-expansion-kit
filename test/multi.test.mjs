import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Principal } from '@icp-sdk/core/principal';
import { coordinatorIDL, local, setup } from '../tools/kit.mjs';

const ok = reply => {
  assert.ok('ok' in reply, reply.err);
  return reply.ok;
};
const name = p => p.toText();
const mode = w => Object.keys(w.mode)[0];
const homes = s => s.notes.map(n => name(n.home));
const generation = async api => (await api.state()).generation;

async function pool(pic, size) {
  const kit = await setup(pic);
  const { api, prepare, connect } = kit;
  const stores = [];
  for (let i = 0; i < size; i++) {
    const target = await prepare();
    ok(await connect(target));
    if (i === 0) ok(await api.enableMulti(await generation(api)));
    stores.push(target);
  }
  return { ...kit, stores };
}

test('multi-writer handover keeps intake open, excludes the pending store and survives upgrade', () =>
  local(async pic => {
    const { api, prepare, connect, upgrade, owner } = await setup(pic);
    const old = await prepare();
    ok(await connect(old));
    const first = ok(await api.write('historical'));
    const a = await prepare();
    ok(await connect(a));
    ok(await api.write('single'));
    ok(await api.enableMulti(await generation(api)));
    const b = await prepare();
    ok(await api.begin(b, await generation(api)));
    ok(await api.write('during install'));
    const pending = await api.state();
    assert.deepEqual(pending.writer, []);
    assert.deepEqual(pending.writers.map(w => name(w.target)), [name(a)]);
    assert.equal(pending.writers[0].reserved, 2n);
    assert.deepEqual(homes(pending), [old, a, a].map(name));
    await upgrade();
    assert.deepEqual(await api.state(), pending);
    ok(await api.resume(b));
    assert.deepEqual((await pic.getControllers(b)).map(name), [name(owner)]);
    const c = await prepare();
    ok(await connect(c));
    const saved = [];
    for (let i = 0; i < 12; i++) saved.push(ok(await api.write('sample ' + i)));
    const after = await api.state();
    assert.deepEqual(after.writers.map(w => w.reserved), [6n, 4n, 4n]);
    await upgrade();
    assert.deepEqual(await api.state(), after);
    for (const [i, id] of saved.entries()) assert.equal(ok(await api.read(id)), 'sample ' + i);
    assert.equal(ok(await api.read(first)), 'historical');
  }));

test('drain preserves confirmed routes, refuses the last writer and requires fresh rejoin', () =>
  local(async pic => {
    const { api, stores: [a, b], upgrade, owner } = await pool(pic, 2);
    const note = ok(await api.write('stays on A'));
    const before = await generation(api);
    const drained = ok(await api.drain(a, before));
    assert.match((await api.drain(b, drained)).err, /one other writer/);
    assert.match((await api.rejoin(a, before)).err, /refresh/i);
    ok(await api.write('B'));
    await upgrade();
    assert.equal(mode((await api.state()).writers[0]), 'drained');
    assert.equal(ok(await api.read(note)), 'stays on A');
    assert.deepEqual(homes(await api.state()), [a, b].map(name));
    await pic.stopCanister({ canisterId: a, sender: owner });
    assert.ok((await api.rejoin(a, drained)).err);
    await pic.startCanister({ canisterId: a, sender: owner });
    ok(await api.rejoin(a, drained));
    ok(await api.write('A again'));
    assert.deepEqual(homes(await api.state()), [a, b, a].map(name));
  }));

test('failed writes stay charged and never replay on a peer', () =>
  local(async pic => {
    const { api, stores: [a, b], owner } = await pool(pic, 2);
    await pic.stopCanister({ canisterId: a, sender: owner });
    assert.match((await api.write('no replay')).err, /unconfirmed/i);
    const state = await api.state();
    assert.deepEqual(state.notes, []);
    assert.deepEqual(state.writers.map(mode), ['failed', 'active']);
    assert.deepEqual(state.writers.map(w => w.reserved), [1n, 0n]);
    assert.equal(ok(await api.checkStore(b)).count, 0n);
    const id = ok(await api.write('next note'));
    assert.equal(id, 2n);
    assert.deepEqual(homes(await api.state()), [name(b)]);
    await pic.startCanister({ canisterId: a, sender: owner });
    ok(await api.rejoin(a, state.generation));
    assert.equal((await api.state()).writers[0].reserved, 1n);
  }));

test('two concurrent admissions cannot take the last slot twice', () =>
  local(async pic => {
    const { api, coordinator, owner, prepare, connect } = await pool(pic, 1);
    const limit = (await api.state()).capacity;
    for (let i = 1n; i < limit; i++) ok(await api.write('filling'));
    const queued = pic.createDeferredActor({ canisterId: coordinator, idlFactory: coordinatorIDL, sender: owner });
    const first = await queued.write('one');
    const second = await queued.write('two');
    await pic.tick();
    const results = [await first(), await second()];
    assert.equal(results.filter(r => 'ok' in r).length, 1);
    assert.match(results.find(r => 'err' in r).err, /space/);
    const full = await api.state();
    assert.equal(full.writers[0].reserved, limit);
    assert.equal(full.writers[0].pending, 0n);
    const fresh = await prepare();
    ok(await connect(fresh));
    assert.match((await api.drain(fresh, await generation(api))).err, /one other writer/);
    ok(await api.write('new room'));
    assert.equal(homes(await api.state()).at(-1), name(fresh));
  }));

test('reopen checks the whole eligible pool and rejects an approval invalidated mid-probe', () =>
  local(async pic => {
    const { api, coordinator, owner, stores: [, b], upgrade } = await pool(pic, 2);
    const held = ok(await api.hold());
    await pic.stopCanister({ canisterId: b, sender: owner });
    assert.match((await api.reopen(held)).err, /unavailable/i);
    assert.ok((await api.write('blocked')).err);
    await pic.startCanister({ canisterId: b, sender: owner });
    await upgrade();
    assert.match((await api.reopen(held)).err, /generation/i);
    const ticket = await generation(api);
    const queued = pic.createDeferredActor({ canisterId: coordinator, idlFactory: coordinatorIDL, sender: owner });
    const reopen = await queued.reopen(ticket);
    const drain = await queued.drain(b, ticket);
    await pic.tick();
    const next = ok(await drain());
    assert.match((await reopen()).err, /generation/i);
    assert.equal((await api.state()).held, true);
    ok(await api.reopen(next));
    ok(await api.write('after review'));
  }));

test('membership changes require the owner and a fresh plan', () =>
  local(async pic => {
    const { api, owner, prepare, connect } = await setup(pic);
    const a = await prepare();
    ok(await connect(a));
    const ticket = await generation(api);
    const other = Principal.selfAuthenticating(Uint8Array.of(9, 8));
    api.setPrincipal(other);
    assert.equal((await api.enableMulti(ticket)).err, 'Owner required');
    api.setPrincipal(owner);
    assert.ok((await api.enableMulti(ticket - 1n)).err);
    ok(await api.enableMulti(ticket));
    ok(await connect(await prepare()));
    const next = await generation(api);
    api.setPrincipal(other);
    assert.equal((await api.drain(a, next)).err, 'Owner required');
    assert.equal((await api.rejoin(a, next)).err, 'Owner required');
    api.setPrincipal(owner);
    assert.equal(await generation(api), next);
  }));

test('concurrent calls use distinct writers and a hold still blocks intake during expansion', () =>
  local(async pic => {
    const { api, coordinator, owner, prepare, stores } = await pool(pic, 3);
    const queued = pic.createDeferredActor({ canisterId: coordinator, idlFactory: coordinatorIDL, sender: owner });
    const completions = [];
    for (let i = 0; i < 3; i++) completions.push(await queued.write('parallel ' + i));
    await pic.tick();
    for (const [i, complete] of completions.entries()) {
      const id = ok(await complete());
      assert.equal(ok(await api.read(id)), 'parallel ' + i);
    }
    assert.deepEqual(homes(await api.state()).sort(), stores.map(name).sort());
    const d = await prepare();
    ok(await api.begin(d, await generation(api)));
    ok(await api.hold());
    assert.ok((await api.write('held')).err);
    ok(await api.resume(d));
    assert.ok((await api.write('still held')).err);
    ok(await api.reopen(await generation(api)));
    assert.equal((await api.state()).writers.length, 4);
  }));
