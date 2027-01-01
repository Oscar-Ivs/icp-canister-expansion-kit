# Design review and limitations

This is a self-review of a small teaching example. It has no independent audit.
Use disposable local canisters only.

## The failure to avoid

A router with a single mutable “current store” can direct every read to the newest
canister. The first switch then makes an existing record appear to vanish.
This example reserves a new ID and captures the current writer before sending a
write. After the store acknowledges it, the coordinator records the pair of
ID and original canister. Reads follow that pair.

The routing test stops the first store. Its note becomes unavailable while the
second note still works. Restarting the first store restores that read.
This is a useful check against accidentally satisfying the test from a cache.
A switch provides more room for new notes. It does not replicate or migrate old data.

## What the owner approves

| Step | Required observation | State after success |
| --- | --- | --- |
| Prepare | PocketIC creates a local target with an owner and a temporary coordinator controller | No change to the writer |
| Begin | Matching generation, no pending operation, new ID, running, empty module, expected controllers and minimum balance | A durable ticket is recorded before dispatching one install |
| Verify | Expected module hash, coordinator ID, ticket, zero notes and sufficient balance | Same pending ticket |
| Return control | The coordinator relinquishes control, or observes the expected owner-only state on recovery | The management canister reports only the owner and the expected image |
| Activate | The same ticket is still pending | The new store replaces the writer or joins the pool. A hold stays in place |
| Reopen | Current generation, no pending switch, every eligible writer responds with correct binding, image, balance and owner | New writes accepted |

A generation is a revision of the routing and hold state. It can advance more than once per switch. After an asynchronous call, the coordinator checks relevant state again before it commits a decision.

`Policy.reopenBlocker` explains what prevents reopening. It reports a changed generation together with any pending connection or already-open state. `Policy.mayReopen` keeps the same Boolean check for callers that only need a decision. The coordinator checks the policy before and after probing the writer. A new hold during that probe supersedes the earlier approval.

The dashboard rejects a stale generation before sending a reopen update. The dashboard's “Another action is running” message only means its local HTTP server is handling a request.

## Multiple writers

The opt-in mode separates **membership** from **record ownership**. The same management calls verify each store. The coordinator implements admission, scheduling, permanent routing and operator approval. Round robin, least outstanding work and a short cooldown are standard scheduling techniques. This example combines them with the Motoko call and upgrade lifecycle.

- **Enable once.** Only the current single writer joins. Compare its live count with its confirmed routes and reject conversion if there are unresolved IDs, too many existing notes or a change during verification. In pool mode `state().writer` is empty. Use `state().writers` for the roster. Restart the local session to reset it.
- **Reserve before awaiting.** Select one member, increment its reserved and pending counts and allocate the ID before making the inter-canister call. Each slot covers one note regardless of bytes. The pool tracks application quotas. It does not measure heap, stable memory or remaining physical capacity.
- **Prefer available peers.** A successful slow call sets a two-assignment cooldown using the next unallocated ID. This is a preference, so all-slow pools still work. Time spent awaiting an inter-canister call can include scheduling delays. The pure [policy test](test/Pool.mo) injects durations to check the threshold. No claim about real network speed follows from this test.
- **Drain and rejoin.** Draining needs another active member with room. This checks local eligibility, not remote liveness. Earlier writes can still finish. Rejoining requires no pending writes, a free slot, a new store probe and the same reviewed generation. It never moves notes or restores slots.
- **On refusal or lost reply**, keep the slot charged and remove an active writer from rotation. A new note may use another writer. The original request is never automatically replayed. A confirmed route is only recorded after success, so an ambiguous result can leave an unreachable note. Rejoining does not reconcile it.
- **Review after changes.** Membership changes and failures advance the generation. A hold prevents new writes even while a new store joins. Reopening checks every eligible member and rechecks the generation after each probe. A full writer is skipped for placement but still serves existing reads.

The dashboard serialises its HTTP actions. The PocketIC [multi-writer tests](test/multi.test.mjs) call the actor directly to exercise simultaneous admissions and membership changes during a suspended call. A batch is twelve separate writes. A failure stops the batch and leaves earlier confirmations intact.

## Upgrades during a hold

When a coordinator upgrade restores a hold, it advances the generation once. A request using the previous generation cannot reopen writes, even if the same writer is healthy. Read the current state, review the writer and explicitly reopen with the new generation. An upgrade while writes are open leaves the generation unchanged.

Connection tickets identify the original installation. They stay fixed when the generation advances. This lets **Resume checks** finish a pending handback after an upgrade while the hold remains in effect.

## Interruptions

- Closing a tab can lose a reply. Refresh the local dashboard before taking further action. If there is a pending target, **Resume checks** verifies that target without calling install again.
- If the module is missing, incorrect or no longer compatible, the pending operation blocks new connections and reopening. In single-writer mode it also blocks new writes. An open pool can still use its existing members. This demo deliberately omits forced cancellation. Stop the disposable session and restart with fresh data if verification cannot complete.
- A hold blocks newly admitted writes. An earlier accepted write can still finish. A lost store reply can leave an unused ID or an unreferenced note. There is no application-level retry journal for note writes.
- The upgrade tests reinstall neither canister. They upgrade the coordinator using the same Wasm and persistent memory. A new schema, a changed store image and cross-version migration need separate tests.

## Before adapting the pattern

The owner is trusted and can change a store after a successful check. Controller and module observations are snapshots. They do not guarantee future behaviour. The example assumes no out-of-band controller changes during handback. A real deployment needs a reviewed controller policy, coordinated operations, independently verified module provenance and a recovery process for uncertain outcomes.

The dashboard impersonates one synthetic principal on a local replica. Every local client with access to the demo can act as that owner. Keep it on loopback. There is no Internet Identity login, external identity provider, production access control or real-cycle funding.

The coordinator remains a dependency for every read and write. The route list is deliberately small and linear. A larger system needs bounded indexing, pagination, access policy, monitoring and enough cycles to keep **every historical store** available. A prepared target starts with 5 trillion local cycles. Preflight requires 1.5 trillion and the store checks require 1 trillion. The margin is illustrative. If the post-install check fails, activation remains pending. Replica tests do not establish a mainnet cost, latency or availability guarantee.
