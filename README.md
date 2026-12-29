# ICP Canister Expansion Kit

Connect a prepared storage canister in one click. Write a note before switching,
write another afterwards, then read both from their original canisters.

This is a local Motoko reference implementation for the Internet Computer.
It uses disposable PocketIC canisters. No wallet, ICP tokens or mainnet access required.

## Try it

Use Node.js 24, npm and Git on Linux or macOS.

```sh
git clone https://github.com/Oscar-Ivs/icp-canister-expansion-kit.git
cd icp-canister-expansion-kit
npm ci --ignore-scripts
node node_modules/@dfinity/pic/postinstall.mjs
npm test
npm run demo
```

Open the local URL printed in the terminal. Select **Connect canister** and
then **Write note**. Use **Read** on each note to check both routes. Stop the
demo with Ctrl+C to discard all data.

The demo prepares empty targets using local test cycles. Real-world provisioning,
funding and decisions about controllers are outside its scope.

Contributions are welcome. [MIT licence](LICENSE).
