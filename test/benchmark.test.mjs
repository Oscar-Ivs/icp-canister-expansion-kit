// Run with npm run benchmark. Timing includes the local client and transport.
// Compare the same workload, with equal warm-up and a fresh replica per case.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { local, setup } from '../tools/kit.mjs';

function ok(result) {
  assert.ok('ok' in result, result.err);
  return result.ok;
}

const measured = 24;
const warmup = 3;

for (const [label, size] of [['single', 1], ['pool-1', 1], ['pool-3', 3]]) {
  test('PocketIC comparison / ' + label, () => local(async pic => {
    const { api, coordinator, prepare, connect } = await setup(pic);
    const stores = [];
    for (let i = 0; i < size; i++) {
      const id = await prepare();
      ok(await connect(id));
      stores.push(id);
      if (i === 0 && label !== 'single') ok(await api.enableMulti((await api.state()).generation));
    }
    for (let i = 0; i < warmup; i++) ok(await api.write('warm-up'));

    const balances = async () => {
      const result = [];
      for (const id of [coordinator, ...stores]) result.push(await pic.getCyclesBalance(id));
      return result;
    };
    const ms = [];
    const saved = new Map();
    const before = await balances();
    for (let i = 0; i < measured; i++) {
      const value = 'test note ' + String(i).padStart(2, '0');
      const start = performance.now();
      const id = ok(await api.write(value));
      ms.push(performance.now() - start);
      saved.set(id, value);
    }
    const after = await balances();
    const debits = before.map((n, i) => (n - after[i]).toString());

    // Check outside the timed region, using only notes from measured calls.
    const { notes } = await api.state();
    const counts = stores.map(id => notes.filter(n =>
      saved.has(n.id) && n.home.toText() === id.toText()).length);
    assert.equal(saved.size, measured);
    assert.deepEqual(counts, Array(size).fill(measured / size));
    for (const [id, value] of saved) assert.equal(ok(await api.read(id)), value);
    const sorted = [...ms].sort((a, b) => a - b);
    const percentile = p => Number(sorted[Math.ceil(p * measured) - 1].toFixed(3));
    console.log(JSON.stringify({
      label, warmup, measured, counts, p50Ms: percentile(0.5), p95Ms: percentile(0.95),
      coordinatorCycles: debits[0], storeCycles: debits.slice(1),
      instructions: null, samplesMs: ms.map(t => Number(t.toFixed(3)))
    }));
  }));
}
