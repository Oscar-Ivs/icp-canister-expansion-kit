import { PocketIc, PocketIcServer } from '@dfinity/pic';
import { Principal } from '@icp-sdk/core/principal';
import { IDL } from '@icp-sdk/core/candid';

// A small, explicit client for the public interface in build/Coordinator.did.
export function coordinatorIDL({ IDL: I }) {
  const { Nat, Principal, Text, Bool, Record, Vec, Opt } = I;
  const status = Record({
    generation: Nat, held: Bool, writer: Opt(Principal), pending: Opt(Principal),
    capacity: Nat, remaining: Nat, writers: Vec(Record({
      target: Principal, mode: I.Variant({ active: I.Null, drained: I.Null, failed: I.Null }),
      reserved: Nat, pending: Nat, cooldown: Nat
    })),
    stores: Vec(Principal), notes: Vec(Record({ id: Nat, home: Principal }))
  });
  const change = (...args) => I.Func(args, [I.Variant({ ok: Nat, err: Text })], []);
  return I.Service({
    state: I.Func([], [status], ['query']),
    checkStore: I.Func([Principal], [I.Variant({
      ok: Record({ count: Nat, cycles: Nat }), err: Text
    })], []),
    enableMulti: change(Nat), drain: change(Principal, Nat), rejoin: change(Principal, Nat),
    begin: change(Principal, Nat), resume: change(Principal),
    hold: change(), reopen: change(Nat), write: change(Text),
    read: I.Func([Nat], [I.Variant({ ok: Text, err: Text })], [])
  });
}

export async function local(run) {
  const server = await PocketIcServer.start({ showCanisterLogs: true });
  try {
    const pic = await PocketIc.create(server.getUrl());
    try {
      return await run(pic);
    } finally {
      await pic.tearDown();
    }
  } finally {
    await server.stop();
  }
}

export async function setup(pic) {
  // PocketIC impersonates this synthetic principal. There is no signing key.
  const owner = Principal.selfAuthenticating(Uint8Array.of(1, 2, 3, 4));
  const coordinator = await pic.createCanister({ sender: owner, controllers: [owner] });
  const options = {
    sender: owner, canisterId: coordinator,
    wasm: 'build/Coordinator.wasm', arg: IDL.encode([], [])
  };
  await pic.installCode(options);
  const api = pic.createActor({ canisterId: coordinator, idlFactory: coordinatorIDL });
  api.setPrincipal(owner);

  const prepare = () => pic.createCanister({
    sender: owner, controllers: [owner, coordinator], cycles: 5_000_000_000_000n
  });
  const connect = async (target, expected) => {
    const result = await api.begin(target, expected ?? (await api.state()).generation);
    if ('err' in result) return result;
    return api.resume(target);
  };
  const upgrade = () => pic.upgradeCanister({
    ...options,
    upgradeModeOptions: { skip_pre_upgrade: [], wasm_memory_persistence: [{ keep: null }] }
  });
  return { owner, coordinator, api, prepare, connect, upgrade };
}
