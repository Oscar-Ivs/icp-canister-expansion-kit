# ICP Canister Expansion Kit

[![Canister tests](https://github.com/Oscar-Ivs/icp-canister-expansion-kit/actions/workflows/check.yml/badge.svg)](https://github.com/Oscar-Ivs/icp-canister-expansion-kit/actions/workflows/check.yml)
[MIT licence](LICENSE) · [Design review](REVIEW.md) · [Contribute](CONTRIBUTING.md)

**Write to three canisters, drain one and read its oldest note.** This Motoko example shows how to expand storage without moving existing records. Run the whole experiment locally on disposable Internet Computer canisters with PocketIC.

| Mode | How a new store joins | Use it to try |
| --- | --- | --- |
| [Single writer](#single-writer-walkthrough) · default | A verified store replaces the previous writer | One-click handover and recovery |
| [Multiple writers](#multi-writer-walkthrough) · experimental | A verified store joins the existing writers | Distribution, live expansion, drain and rejoin |

Both modes use one coordinator. Each confirmed note has one permanent home. Draining a writer keeps its reads available while the store is online.

## Try it

Use Node.js 24, npm and Git on Linux or macOS. The install downloads pinned development dependencies and the PocketIC 16.0.0 server. No wallet, tokens, dfx installation or mainnet access required.

```sh
git clone https://github.com/Oscar-Ivs/icp-canister-expansion-kit.git
cd icp-canister-expansion-kit
npm ci --ignore-scripts
node node_modules/@dfinity/pic/postinstall.mjs
npm test
npm run demo -- --multi
```

Open the local URL printed in the terminal. Use synthetic data. The dashboard runs as a single test owner on loopback. Stop it with Ctrl+C to discard the replica and its data.

## Multi-writer walkthrough

The command above starts with three verified writers, one saved note on canister 1 and a fourth canister ready to connect. Open the **Writer distribution** panel.

1. Select **Write 12 samples**. With equally responsive writers, four new notes go to each. Expect **5 / 4 / 4** including the original note. The bars show slots used, including any uncertain writes.
2. Select **Drain Canister 1**, then **Write note**. The new note goes to another writer. **Read note 1** still retrieves the original text on canister 1.
3. Select **Connect canister**. The prepared target joins after verification. The coordinator can keep accepting calls through existing writers while a new connection is pending. The local dashboard runs one action at a time.
4. Select **Rejoin Canister 1**. After fresh checks, it can accept new notes again. Try another batch or pause writes and test reopening.

In a default session, **Enable multi-writer mode** opts the current writer into a pool. Previously replaced stores stay read-only. Restart the demo to return to single-writer mode. The demo imposes 32 note slots per pool member and 100 note IDs per session. These are test limits independent of physical canister size.

### How the coordinator chooses a store

```mermaid
flowchart TD
    A["Incoming request"] --> B{"Read or write?"}
    B -->|Read| C["Look up the note ID"]
    C --> D["Read from the original store"]
    B -->|Write| E{"Intake open and room available?"}
    E -->|No| F["Decline the new note"]
    E -->|Yes| G["Select a writer and reserve one slot"]
    G --> H{"Store confirms the write?"}
    H -->|Yes| I["Save the ID and store together"]
    H -->|No| J["Keep the slot charged and stop automatic placement there"]
```

[Pool.mo](src/Pool.mo) skips full, drained or failed writers. It prefers responsive writers with fewer calls in flight and breaks ties by rotating through the pool. A successful call taking at least two seconds of canister time gives peers priority for the next two assignments. A slow writer remains usable if no alternative fits. No background polling is required.

The example uses one bounded scan over at most six stores. It demonstrates placement and recovery, with no claim of higher throughput, reduced latency or lower cycle use. See the [design review](REVIEW.md#multiple-writers) for assumptions and failure cases.

### Compare one and three writers

```sh
npm run benchmark
```

[The comparison](test/benchmark.test.mjs) creates a fresh replica for each of three cases. The original single-writer mode is the control. A one-member pool isolates policy overhead. A three-member pool demonstrates distribution. Each case warms up with three writes, measures 24 sequential writes and verifies all 24 reads afterwards. In the three-member case, the test checks for eight measured notes per writer.

Each JSON line includes raw local wall times and nearest-rank p50 and p95 in milliseconds. Cycle balance differences cover the coordinator and each store separately during the write phase. Installation, warm-up and readback are excluded. Instruction counts are unmeasured (`null`). These are small local samples that include client overhead. Repeat on the same host before comparing runs. The separate concurrency tests exercise overlapping requests.

**Example run** · [GitHub Actions, 1 January 2027](https://github.com/Oscar-Ivs/icp-canister-expansion-kit/actions/runs/53207544430) · [Test revision](https://github.com/Oscar-Ivs/icp-canister-expansion-kit/blob/e1c82271ce48fdd75ee89c776fe1de568975fb8a/test/benchmark.test.mjs)

| Mode | Measured writes per store | Local p50 | Local p95 | Total PocketIC cycles debited |
| --- | --- | ---: | ---: | ---: |
| Single writer | 24 | 9.825 ms | 11.890 ms | 530,325,454 |
| One pool member | 24 | 9.124 ms | 10.872 ms | 535,801,678 |
| Three pool members | 8 / 8 / 8 | 9.368 ms | 11.767 ms | 549,583,278 |

The three-member pool distributed the writes evenly and used about **3.6% more simulated cycles** than the single-writer control. Totals include the coordinator and all participating stores. All measured notes were read back. One short run cannot establish a latency advantage or predict mainnet cost.

## Single-writer walkthrough

```sh
npm run demo
```

![After the switch, note 1 stays on canister 1 and new notes go to canister 2. The handover checks the target, installs and verifies the store, returns control and switches writers.](docs/expansion.svg)

The demo starts with one note, one active storage canister and a second empty canister funded with test cycles.

| Action | What you should see |
| --- | --- |
| Read note 1 | The first canister returns the original text. |
| Select **Connect canister** | The second canister becomes the active writer. The temporary controller has been removed. |
| Select **Write note** | Note 2 belongs to canister 2. Note 1 still belongs to canister 1. |
| Read both notes | Each read contacts the original store. |
| Check each canister | Each reports one note and its remaining local cycle balance. |

Use **Prepare canister** to create another disposable target. You can still read notes while writes are paused.

## Try reopening from an old tab

1. Select **Pause writes**, then open the same local URL in a second tab. Both tabs should show the same writer and generation.
2. Select **Connect canister** in the first tab. The writer changes and writes stay paused.
3. Select **Reopen writes** in the second tab. It tells you the tab is out of date and refreshes the writer without retrying the action.
4. Review the new writer and select **Reopen writes** again. The coordinator checks the writer before accepting new notes.

If you see **Connection pending**, select **Resume checks** first. If another dashboard action is still running, wait for it to finish and refresh the state.

An old tab also becomes stale if the coordinator is upgraded while writes are paused. The generation advances even when the writer stays the same. Review the current writer before selecting **Reopen writes** again. The [PocketIC test](test/routing.test.mjs) covers this case with no switch pending.

## Try an interrupted installation

```sh
npm run demo -- --interrupted
```

The new session starts under a maintenance hold with the second store installed and its connection still pending. Select **Resume checks**. The coordinator verifies the same target, gives up temporary control and switches writers without sending another install. Read the old note and confirm that new writes are still paused. Select **Reopen writes** to check the new writer and start writing.

## What the click does

ICP already provides [management canister calls](https://docs.internetcomputer.org/references/ic-interface-spec/management-canister/) for installing code, inspecting a canister and changing its settings. This example shows how to combine those calls with a persistent record directory and a resumable handover.

1. **Check the target.** The coordinator checks that it is running, has no installed module, has enough test cycles and has the expected owner and temporary installer as controllers.
2. **Record the plan before dispatch.** A generation check rejects stale plans. Only one installation can be pending. The compiler embeds the store Wasm and its digest in the coordinator.
3. **Verify and hand back control.** The coordinator checks the installed module, connection ticket, store contents and cycle balance. It removes itself as a controller and verifies that only the owner remains.
4. **Activate the store.** The new store joins the registry for on-demand checks. It becomes the single writer or joins the pool. Existing routes stay fixed. A maintenance hold stays active until explicitly released.

The button covers connection to an **already prepared target**. The local harness handles creation and funding separately. This project does not provision mainnet canisters or spend real cycles.

## Read the code

| File | Start here if you want to… |
| --- | --- |
| [Coordinator.mo](src/Coordinator.mo) | Follow the handover, maintenance checks and note routing. |
| [Pool.mo](src/Pool.mo) | Change the placement policy without touching the handover. |
| [multi.test.mjs](test/multi.test.mjs) | Exercise concurrent calls, a stopped store, membership changes and upgrades. |
| [Store.mo](src/Store.mo) | See how the store still accepts data calls from the coordinator after controller removal. |
| [Policy.mo](src/Policy.mo) | Adapt the example limits and controller checks. |
| [kit.mjs](tools/kit.mjs) | Reuse the local fixture without a web browser. |
| [routing.test.mjs](test/routing.test.mjs) | Reproduce competing plans, an unavailable writer, a lost handback acknowledgement or a coordinator upgrade. |
| [dashboard.test.mjs](test/dashboard.test.mjs) | Test the dashboard API, interruption mode and the Chrome walkthrough. |

## Tests and boundaries

- `npm run check` compiles both actors, writes Wasm and Candid to `build/` and runs Motoko assertions. It works without the PocketIC server.
- `npm test` also runs the PocketIC suite. The optional Chrome tests run in CI. To include them locally, use `CHROME_PATH=/path/to/google-chrome npm test` with your browser executable.
- PocketIC needs a host that allows local sockets. If startup fails in a restricted sandbox, run the suite on a local Linux or macOS machine or in GitHub Actions.
- The example limits each session to six stores and 100 note IDs. It uses a linear route list and one trusted owner. It neither replicates old data nor guarantees availability if a store goes offline.
- Balance readings are snapshots. These correctness tests establish no reduction in cycle consumption, instruction count or mainnet latency. Read [the trade-offs and recovery limits](REVIEW.md) before adapting the pattern.

## Contributing and licence

[Issues](https://github.com/Oscar-Ivs/icp-canister-expansion-kit/issues) and pull requests are welcome. A useful first experiment would be to compare the current slot policy with a byte budget for variable-sized records. See [CONTRIBUTING.md](CONTRIBUTING.md).

The kit is released under the [MIT licence](LICENSE), copyright 2026 Oscar-Ivs.
The local harness builds on [ICP Canister Labs](https://github.com/Oscar-Ivs/icp-canister-labs) (MIT). The [Motoko compiler package](https://www.npmjs.com/package/motoko), [PocketIC client](https://www.npmjs.com/package/@dfinity/pic), [ICP JS SDK](https://www.npmjs.com/package/@icp-sdk/core) and [Playwright Core](https://www.npmjs.com/package/playwright-core) are development dependencies with their own licences. No downloaded binaries are committed.
