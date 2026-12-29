import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDL } from '@icp-sdk/core/candid';
import { Principal } from '@icp-sdk/core/principal';
import { coordinatorIDL, local, setup } from '../tools/kit.mjs';

function scenario(name, run) {
  test(name, () => local(async pic => run(await setup(pic), pic)));
}

function ok(result) {
  assert.ok('ok' in result, result.err);
  return result.ok;
}

function denied(result) {
  assert.equal(typeof result.err, 'string', 'expected a rejected operation');
}

const ids = principals => principals.map(p => p.toText());
const other = Principal.selfAuthenticating(Uint8Array.of(11, 22, 33));

scenario('new notes change destination while old notes stay on their original canister',
  async ({ api, owner, prepare, connect, upgrade }, pic) => {
    const first = await prepare();
    ok(await connect(first));
    const a = ok(await api.write('Before expansion'));
    const second = await prepare();
    ok(await connect(second));
    const b = ok(await api.write('After expansion'));
    assert.notEqual(a, b);
    denied(await connect(second));
    const open = await api.state();
    await upgrade();

    const state = await api.state();
    assert.deepEqual(state, open);
    assert.deepEqual(ids(state.stores), ids([first, second]));
    assert.deepEqual(ids(state.writer), ids([second]));
    for (const [id, home] of [[a, first], [b, second]]) {
      assert.equal(state.notes.find(n => n.id === id).home.toText(), home.toText());
      assert.deepEqual(ids(await pic.getControllers(home)), ids([owner]));
    }
    // Take the old store offline to distinguish real routing from a cached copy.
    await pic.stopCanister({ canisterId: first, sender: owner });
    denied(await api.read(a));
    assert.equal(ok(await api.read(b)), 'After expansion');
    await pic.startCanister({ canisterId: first, sender: owner });
    assert.equal(ok(await api.read(a)), 'Before expansion');
  });

scenario('a held coordinator upgrade requires a fresh generation to reopen writes',
  async ({ api, prepare, connect, upgrade }) => {
    const writer = await prepare();
    ok(await connect(writer));
    const note = ok(await api.write('Before maintenance'));
    ok(await api.hold());
    const reviewed = await api.state();
    await upgrade();

    // Reuse exactly what a tab left open before the upgrade would submit.
    const stale = await api.reopen(reviewed.generation);
    const after = await api.state();
    assert.deepEqual({ reopened: 'ok' in stale, held: after.held }, { reopened: false, held: true });
    assert.match(stale.err, /generation changed.*review/i);
    assert.deepEqual(after, { ...reviewed, generation: reviewed.generation + 1n });
    denied(await api.write('Too early'));
    assert.equal(ok(await api.read(note)), 'Before maintenance');

    ok(await api.reopen(after.generation));
    const next = ok(await api.write('After review'));
    const state = await api.state();
    assert.deepEqual(state.notes.map(n => n.id), [note, next]);
    assert.deepEqual(ids(state.notes.map(n => n.home)), ids([writer, writer]));
  });

scenario('upgrade between installation and handback preserves the pending target and hold',
  async ({ api, prepare, connect, upgrade, owner }, pic) => {
    const first = await prepare();
    ok(await connect(first));
    const note = ok(await api.write('Keep this'));
    ok(await api.hold());
    const next = await prepare();
    ok(await api.begin(next, (await api.state()).generation));
    const before = await api.state();
    await upgrade();

    const pending = await api.state();
    assert.equal(pending.held, true);
    assert.equal(pending.generation, before.generation + 1n);
    assert.deepEqual(ids(pending.pending), ids([next]));
    assert.deepEqual(ids(pending.writer), ids([first]));
    denied(await api.begin(await prepare(), pending.generation));
    assert.match((await api.reopen(pending.generation)).err, /pending.*resume checks/i);
    assert.match((await api.reopen(before.generation)).err, /generation changed.*pending/i);
    denied(await api.write('Too early'));
    denied(await api.resume(first));
    ok(await api.resume(next));

    const switched = await api.state();
    assert.deepEqual(switched.pending, []);
    assert.deepEqual(ids(switched.writer), ids([next]));
    assert.deepEqual(ids(await pic.getControllers(next)), ids([owner]));
    assert.equal(switched.held, true);
    assert.match((await api.reopen(pending.generation)).err, /generation changed.*review/i);
    denied(await api.write('Still too early'));
    assert.equal(ok(await api.read(note)), 'Keep this');
    ok(await api.reopen(switched.generation));
    ok(await api.write('Open again'));
    assert.equal((await api.state()).notes.length, 2);
  });

scenario('a maintenance hold invalidates a previously reviewed generation',
  async ({ api, prepare, connect, owner }, pic) => {
    ok(await connect(await prepare()));
    const target = await prepare();
    const { generation } = await api.state();
    ok(await api.hold());
    denied(await api.begin(target, generation));
    assert.match((await api.reopen(generation)).err, /generation changed.*review/i);
    const held = await api.state();
    assert.equal(held.held, true);
    assert.deepEqual(held.pending, []);
    assert.equal((await pic.canisterStatus({ canisterId: target, sender: owner })).moduleHash, null);
    ok(await api.reopen(held.generation));
    const open = await api.state();
    assert.match((await api.reopen(open.generation)).err, /already open/i);
    assert.deepEqual(await api.state(), open);
  });

scenario('a renewed hold during the live writer check invalidates the old approval',
  async ({ api, coordinator, owner, prepare, connect }, pic) => {
    ok(await connect(await prepare()));
    const generation = ok(await api.hold());
    const queued = pic.createDeferredActor({ canisterId: coordinator, idlFactory: coordinatorIDL, sender: owner });
    // Queue both calls before advancing the replica. Reopen yields to the writer check.
    const finish = await queued.reopen(generation);
    const renew = await queued.hold();
    await pic.tick();
    const renewed = ok(await renew());
    assert.equal(renewed, generation + 1n);
    assert.match((await finish()).err, /generation changed.*review/i);
    const state = await api.state();
    assert.equal(state.held, true);
    assert.equal(state.generation, renewed);
    ok(await api.reopen(renewed));
  });

scenario('only the owner can write notes, hold intake or add storage',
  async ({ api, owner, prepare, connect }, pic) => {
    ok(await connect(await prepare()));
    const target = await prepare();
    const before = await api.state();
    api.setPrincipal(other);
    denied(await api.write('Other user'));
    assert.equal((await api.reopen(before.generation)).err, 'Owner required');
    denied(await api.hold());
    denied(await api.begin(target, before.generation));
    api.setPrincipal(owner);
    assert.deepEqual(await api.state(), before);
    assert.equal((await pic.canisterStatus({ canisterId: target, sender: owner })).moduleHash, null);
  });

scenario('preflight refuses an already installed store even with the expected Wasm',
  async ({ api, owner, coordinator, prepare, connect }, pic) => {
    const canisterId = await prepare();
    const options = { canisterId, sender: owner };
    await pic.installCode({
      ...options, wasm: 'build/Store.wasm',
      arg: IDL.encode([IDL.Principal, IDL.Nat], [coordinator, 1n])
    });
    const before = await pic.canisterStatus(options);
    assert.ok(before.moduleHash);
    denied(await connect(canisterId));
    const after = await pic.canisterStatus(options);
    assert.deepEqual(after.moduleHash, before.moduleHash);
    assert.deepEqual(ids(after.settings.controllers).sort(), ids([owner, coordinator]).sort());
    assert.deepEqual((await api.state()).pending, []);
    assert.deepEqual((await api.state()).stores, []);
  });

scenario('preflight leaves stopped, underfunded or unexpectedly controlled targets untouched',
  async ({ api, owner, coordinator, prepare, connect }, pic) => {
    const stopped = await prepare();
    const extra = await prepare();
    const underfunded = await pic.createCanister({
      sender: owner, controllers: [owner, coordinator], cycles: 500_000_000_000n
    });
    const tight = await pic.createCanister({
      sender: owner, controllers: [owner, coordinator], cycles: 1_100_000_000_000n
    });
    await pic.stopCanister({ canisterId: stopped, sender: owner });
    await pic.updateCanisterSettings({
      canisterId: extra, sender: owner, controllers: [owner, coordinator, other]
    });
    for (const canisterId of [stopped, underfunded, tight, extra]) {
      denied(await connect(canisterId));
      assert.equal((await pic.canisterStatus({ canisterId, sender: owner })).moduleHash, null);
      assert.deepEqual((await api.state()).pending, []);
    }
    assert.deepEqual(ids(await pic.getControllers(extra)).sort(), ids([owner, coordinator, other]).sort());
    ok(await connect(await prepare()));
  });

scenario('reopening requires a live writer even when the last check succeeded',
  async ({ api, owner, prepare, connect }, pic) => {
    const canisterId = await prepare();
    ok(await connect(canisterId));
    ok(await api.hold());
    await pic.stopCanister({ canisterId, sender: owner });
    assert.match((await api.reopen((await api.state()).generation)).err, /writer unavailable/i);
    const state = await api.state();
    assert.equal(state.held, true);
    denied(await api.write('Still held'));
    await pic.startCanister({ canisterId, sender: owner });
    ok(await api.reopen(state.generation));
    ok(await api.write('Back online'));
  });

scenario('two plans reviewed at the same generation cannot both install',
  async ({ api, prepare, owner }, pic) => {
    const targets = [await prepare(), await prepare()];
    const { generation } = await api.state();
    const results = await Promise.all(targets.map(t => api.begin(t, generation)));
    assert.equal(results.filter(r => 'ok' in r).length, 1);
    const loser = targets[results.findIndex(r => 'err' in r)];
    assert.equal((await pic.canisterStatus({ canisterId: loser, sender: owner })).moduleHash, null);
    const winner = targets[results.findIndex(r => 'ok' in r)];
    ok(await api.resume(winner));
    denied(await api.resume(winner));
    assert.equal((await api.state()).stores.length, 1);
  });

scenario('a lost handback acknowledgement can be reconciled without reinstalling',
  async ({ api, prepare, owner, upgrade }, pic) => {
    const canisterId = await prepare();
    ok(await api.begin(canisterId, (await api.state()).generation));
    const options = { canisterId, sender: owner };
    const original = await pic.canisterStatus(options);
    // Simulate the management change taking effect before the coordinator
    // records completion. Its only surviving role is as the store's router.
    await pic.updateCanisterSettings({ ...options, controllers: [owner] });
    await upgrade();
    ok(await api.resume(canisterId));
    assert.deepEqual((await pic.canisterStatus(options)).moduleHash, original.moduleHash);
    const id = ok(await api.write('After handback'));
    assert.equal(ok(await api.read(id)), 'After handback');
  });

scenario('a changed controller set blocks activation and a fresh check can recover',
  async ({ api, prepare, owner, coordinator }, pic) => {
    const canisterId = await prepare();
    ok(await api.begin(canisterId, (await api.state()).generation));
    const controllers = [owner, coordinator];
    const update = list => pic.updateCanisterSettings({ canisterId, sender: owner, controllers: list });
    await update([...controllers, other]);
    denied(await api.resume(canisterId));
    assert.deepEqual((await api.state()).writer, []);
    assert.deepEqual(ids((await api.state()).pending), ids([canisterId]));
    await update(controllers);
    ok(await api.resume(canisterId));
    assert.deepEqual(ids(await pic.getControllers(canisterId)), ids([owner]));
  });

scenario('on-demand checks cover historical stores and reject unknown IDs',
  async ({ api, owner, prepare, connect }, pic) => {
    const first = await prepare();
    const second = await prepare();
    denied(await api.checkStore(first));
    ok(await connect(first));
    ok(await api.write('One'));
    ok(await connect(second));
    const old = ok(await api.checkStore(first));
    assert.equal(old.count, 1n);
    assert.ok(old.cycles > 0n);
    assert.equal(ok(await api.checkStore(second)).count, 0n);
    await pic.stopCanister({ canisterId: first, sender: owner });
    denied(await api.checkStore(first));
    assert.equal(ok(await api.checkStore(second)).count, 0n);
  });
