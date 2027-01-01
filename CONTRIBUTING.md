# Contributing

Issues and pull requests are welcome. Start with the [local setup](README.md#try-it).
You can suggest a test or improve a confusing step without writing Motoko.

## A first contribution

Try `npm run demo -- --multi`, then `npm run benchmark`. The example uses a bounded linear scan and one slot per note. To propose a different policy, keep the single-writer control and compare equal and mixed payloads. Include the case where two writes compete for the last slot and preserve all earlier routes.

- **Tests** — interrupt a store read during a switch and show which canister gets the request.
- **Usability** — show when each store was last checked and mark stale observations. Keep the page free of background polling.
- **Measurement** — run a fixed number of reads against one and then several stores. Report instructions, replica cycle debits and elapsed time separately. Include warm-up, sample size, setup costs and the PocketIC version.

For larger changes, open an issue first to discuss the behaviour you want to change.
Automatic provisioning, real payments and production deployments are outside this demo.

## Sending changes

1. Fork the project and create a branch. Use the GitHub no-reply address for public commits if you want to keep your email private.
2. Add a focused test or a repeatable example. For a fix, show which assertion fails on the old version.
3. Run `npm test`. For dashboard changes, also run the Chrome test described in the README and check a narrow screen.
4. Open a pull request with the observed behaviour, expected behaviour, checks run and remaining limitations. The GitHub workflow runs on pull requests with read-only repository permissions.

Use synthetic data and fresh local principals. Keep generated Wasm, downloaded binaries, real logs, credentials, accounts and deployment configuration out of issues and commits.
Do not disclose sensitive problems in public issues.

Only contribute work you have permission to share under the [MIT licence](LICENSE).
Keep existing notices. Document the source, version, licence and required attribution of additional dependencies or borrowed material.
