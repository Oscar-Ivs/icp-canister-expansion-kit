# ICP Canister Expansion Kit

[![Canister tests](https://github.com/Oscar-Ivs/icp-canister-expansion-kit/actions/workflows/check.yml/badge.svg)](https://github.com/Oscar-Ivs/icp-canister-expansion-kit/actions/workflows/check.yml)
[MIT licence](LICENSE) · [Design review](REVIEW.md) · [Contribute](CONTRIBUTING.md)

**Connect a prepared storage canister in one click.** Write a note before switching, write another afterwards, and read both from the canisters that originally stored them.

This Motoko example is for Internet Computer developers who want to expand storage without moving existing records. A local dashboard runs the whole flow on disposable PocketIC canisters. You can even interrupt the connection after installation and finish it later.

![After the switch, note 1 stays on canister 1 and new notes go to canister 2. The handover checks the target, installs and verifies the store, returns control and switches writers.](docs/expansion.svg)

## Try it

Use Node.js 24, npm and Git on Linux or macOS. The install downloads pinned development dependencies and the PocketIC 16.0.0 server. No wallet, tokens, dfx installation or mainnet access required.

```sh
git clone https://github.com/Oscar-Ivs/icp-canister-expansion-kit.git
cd icp-canister-expansion-kit
npm ci --ignore-scripts
node node_modules/@dfinity/pic/postinstall.mjs
npm test
npm run demo
```

Open the local URL printed in the terminal. The demo starts with one note, one active storage canister and a second empty canister funded with test cycles.

| Action | What you should see |
| --- | --- |
| Read note 1 | The first canister returns the original text. |
| Select **Connect canister** | The second canister becomes the active writer. The temporary controller has been removed. |
| Select **Write note** | Note 2 belongs to canister 2. Note 1 still belongs to canister 1. |
| Read both notes | Each read contacts the original store. |
| Check each canister | Each reports one note and its remaining local cycle balance. |

Use **Prepare canister** to create another disposable target. You can still read notes while writes are paused.

Use synthetic data. The dashboard runs as a single test owner on loopback. Stop it with Ctrl+C to discard the replica and its data.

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
4. **Switch the destination.** The new store joins the registry for on-demand checks. New notes use it. Existing routes stay fixed. A maintenance hold stays active until explicitly released.

The button covers connection to an **already prepared target**. The local harness handles creation and funding separately. This project does not provision mainnet canisters or spend real cycles.

## Read the code

| File | Start here if you want to… |
| --- | --- |
| [Coordinator.mo](src/Coordinator.mo) | Follow the handover, maintenance checks and note routing. |
| [Store.mo](src/Store.mo) | See how the store still accepts data calls from the coordinator after controller removal. |
| [Policy.mo](src/Policy.mo) | Adapt the example limits and controller checks. |
| [kit.mjs](tools/kit.mjs) | Reuse the local fixture without a web browser. |
| [routing.test.mjs](test/routing.test.mjs) | Reproduce competing plans, an unavailable writer, a lost handback acknowledgement or a coordinator upgrade. |
| [dashboard.test.mjs](test/dashboard.test.mjs) | Test the dashboard API, interruption mode and the Chrome walkthrough. |

## Tests and boundaries

- `npm run check` compiles both actors, writes Wasm and Candid to `build/` and runs Motoko assertions. It works without the PocketIC server.
- `npm test` also runs the PocketIC suite. The optional Chrome test runs in CI. To include it locally, use `CHROME_PATH=/path/to/google-chrome npm test` with your browser executable.
- PocketIC needs a host that allows local sockets. If startup fails in a restricted sandbox, run the suite on a local Linux or macOS machine or in GitHub Actions.
- The example limits each session to six stores and 100 note IDs. It uses a linear route list and one trusted owner. It neither replicates old data nor guarantees availability if a store goes offline.
- Balance readings are snapshots. These correctness tests establish no reduction in cycle consumption, instruction count or mainnet latency. Read [the trade-offs and recovery limits](REVIEW.md) before adapting the pattern.

## Contributing and licence

[Issues](https://github.com/Oscar-Ivs/icp-canister-expansion-kit/issues) and pull requests are welcome. A useful first experiment would be to compare the linear route list with an indexed directory and report the cost of both reads and inserts. See [CONTRIBUTING.md](CONTRIBUTING.md).

The kit is released under the [MIT licence](LICENSE), copyright 2026 Oscar-Ivs.
The local harness builds on [ICP Canister Labs](https://github.com/Oscar-Ivs/icp-canister-labs) (MIT). The [Motoko compiler package](https://www.npmjs.com/package/motoko), [PocketIC client](https://www.npmjs.com/package/@dfinity/pic), [ICP JS SDK](https://www.npmjs.com/package/@icp-sdk/core) and [Playwright Core](https://www.npmjs.com/package/playwright-core) are development dependencies with their own licences. No downloaded binaries are committed.
