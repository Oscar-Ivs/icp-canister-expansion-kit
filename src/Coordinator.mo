import Array "mo:core/Array";
import Principal "mo:core/Principal";
import Image "Image";
import Policy "Policy";

// The writer, pending connection, hold and note routes survive ordinary upgrades.
// Only use disposable canisters and a trusted owner in this example.
shared ({ caller = installer }) actor class Coordinator() = this {
  let owner = installer;
  assert not owner.isAnonymous();

  type Result<T> = { #ok : T; #err : Text };
  type Target = { canister_id : Principal };
  type Worker = actor {
    probe : shared () -> async (Principal, Nat, Nat, Nat);
    put : shared (Nat, Text) -> async Bool;
    get : shared Nat -> async ?Text
  };
  type Receipt = { target : Principal; ticket : Nat };
  type Note = { id : Nat; home : Principal };
  type Info = { controllers : [Principal]; module_hash : ?Blob };
  transient let ic : actor {
    canister_status : shared Target -> async {
      settings : { controllers : [Principal] };
      module_hash : ?Blob;
      status : { #running; #stopped; #stopping };
      cycles : Nat
    };
    install_code : shared {
      canister_id : Principal; mode : { #install }; wasm_module : Blob; arg : Blob
    } -> async ();
    canister_info : shared { canister_id : Principal; num_requested_changes : ?Nat64 } -> async Info;
    update_settings : shared {
      canister_id : Principal; settings : { controllers : ?[Principal] }
    } -> async ()
  } = actor ("aaaaa-aa");

  var generation = 0;
  var held = false;
  var current : ?Receipt = null;
  var pending : ?Receipt = null;
  var stores : [Receipt] = [];
  var notes : [Note] = [];
  var nextId = 1;
  transient var finishing = false;

  // On first install held is false. On upgrade a restored hold needs a
  // fresh review. Keep the original tickets so handback can still resume.
  do { if (held) generation += 1 };

  func me() : Principal = Principal.fromActor(this);
  func worker(id : Principal) : Worker = actor (id.toText());
  func info(id : Principal) : async* Info {
    await ic.canister_info({ canister_id = id; num_requested_changes = null })
  };

  func registered(id : Principal) : ?Receipt {
    stores.find(func(r : Receipt) : Bool { r.target == id })
  };

  // On-demand monitoring. Use the same observations for the explicit reopen.
  type Sample = { count : Nat; cycles : Nat };
  func sample(job : Receipt) : async* Result<Sample> {
    let s = await* info(job.target);
    if (s.module_hash != ?Image.digest or not Policy.returned(s.controllers, owner))
      return #err("Store image or controllers changed");
    let (router, ticket, count, balance) = await worker(job.target).probe();
    if (router != me() or ticket != job.ticket) return #err("Store binding changed");
    if (balance < Policy.minimumCycles) return #err("Low cycle balance");
    #ok({ count; cycles = balance })
  };

  public shared ({ caller }) func checkStore(id : Principal) : async Result<Sample> {
    if (caller != owner) return #err("Owner required");
    let ?job = registered(id) else return #err("Unknown store");
    try { await* sample(job) } catch _ { #err("Store unavailable") }
  };

  public shared query ({ caller }) func state() : async {
    generation : Nat; held : Bool; writer : ?Principal; stores : [Principal];
    pending : ?Principal; notes : [Note]
  } {
    assert caller == owner;
    { generation; held; writer = do ? { current!.target };
      stores = stores.map(func(r : Receipt) : Principal { r.target });
      pending = do ? { pending!.target }; notes }
  };

  // The dashboard calls begin then resume. Only begin ever issues install_code.
  public shared ({ caller }) func begin(target : Principal, expected : Nat) : async Result<Nat> {
    if (caller != owner) return #err("Owner required");
    if (pending != null or expected != generation) return #err("Refresh the connection plan");
    if (target == me() or stores.size() >= Policy.maxStores or registered(target) != null)
      return #err("Invalid target or demo limit reached");
    let s = try { await ic.canister_status({ canister_id = target }) }
      catch _ { return #err("Cannot inspect target") };
    if (s.status != #running or s.module_hash != null or s.cycles < Policy.beforeInstall or
        not Policy.prepared(s.settings.controllers, owner, me()))
      return #err("Expected an empty running target with the approved controllers and funding");

    // A competing begin or hold can arrive during the management call.
    if (expected != generation or pending != null) return #err("State changed during preflight");
    generation += 1;
    let ticket = generation;
    pending := ?{ target; ticket };
    try {
      await ic.install_code({
        canister_id = target; mode = #install; wasm_module = Image.wasm;
        arg = to_candid(me(), ticket)
      });
      #ok(ticket)
    } catch _ {
      // A missing reply is insufficient evidence to dispatch another install.
      #err("Installation unconfirmed. Resume checks or reset the local demo")
    }
  };

  func finish(job : Receipt) : async* Result<Nat> {
    let id = job.target;
    let before = await* info(id);
    if (before.module_hash != ?Image.digest) return #err("Store image unconfirmed");
    let (router, ticket, count, balance) = await worker(id).probe();
    if (router != me() or ticket != job.ticket or count != 0 or balance < Policy.minimumCycles)
      return #err("Store binding, emptiness or funding check failed");

    // A previous attempt may have lost its reply after giving up control.
    if (Policy.prepared(before.controllers, owner, me())) {
      await ic.update_settings({
        canister_id = id; settings = { controllers = ?[owner] }
      })
    } else if (not Policy.returned(before.controllers, owner)) {
      return #err("Unexpected controllers")
    };
    let after = await* info(id);
    if (after.module_hash != ?Image.digest or not Policy.returned(after.controllers, owner))
      return #err("Handback unconfirmed");
    if (pending != ?job) return #err("Connection changed");
    stores := stores.concat([job]);
    current := ?job;
    pending := null;
    generation += 1;
    // Deliberately preserve any maintenance hold, including one set mid-call.
    #ok(generation)
  };

  public shared ({ caller }) func resume(target : Principal) : async Result<Nat> {
    if (caller != owner) return #err("Owner required");
    let ?job = pending else return #err("No pending connection");
    if (job.target != target) return #err("Pending target changed");
    if (finishing) return #err("Checks already running");
    finishing := true;
    let result = try { await* finish(job) }
      catch _ { #err("Check interrupted. Resume the same connection") };
    finishing := false;
    result
  };

  public shared ({ caller }) func hold() : async Result<Nat> {
    if (caller != owner) return #err("Owner required");
    held := true;
    generation += 1;
    #ok(generation)
  };

  public shared ({ caller }) func reopen(expected : Nat) : async Result<Nat> {
    if (caller != owner) return #err("Owner required");
    let ?job = current else return #err("No writer");
    func blocker() : ?Text = Policy.reopenBlocker(held, expected, generation, pending != null);
    switch (blocker()) { case (?reason) return #err(reason); case null {} };
    let result = try { await* sample(job) }
      catch _ { #err("Writer unavailable. Writes remain paused") };
    // Another owner action can supersede even a failed probe of the old writer.
    switch (blocker()) { case (?reason) return #err(reason); case null {} };
    switch (result) { case (#err(reason)) return #err(reason); case (#ok(_)) {} };
    held := false;
    generation += 1;
    #ok(generation)
  };

  public shared ({ caller }) func write(text : Text) : async Result<Nat> {
    if (caller != owner) return #err("Owner required");
    if (held or pending != null) return #err("Writes paused");
    if (text.size() == 0 or text.size() > 100) return #err("Use 1 to 100 characters");
    if (nextId > Policy.maxNotes) return #err("Demo note limit reached");
    let ?job = current else return #err("No writer");
    // Capture the route and reserve an ID before yielding. Earlier writes may
    // finish during a hold. A lost acknowledgement can leave a gap in the IDs.
    let home = job.target;
    let id = nextId;
    nextId += 1;
    try {
      if (not (await worker(home).put(id, text))) return #err("Store declined note");
      notes := notes.concat([{ id; home }]);
      #ok(id)
    } catch _ { #err("Write unconfirmed") }
  };

  public shared ({ caller }) func read(id : Nat) : async Result<Text> {
    if (caller != owner) return #err("Owner required");
    let ?note = notes.find(func(n : Note) : Bool { n.id == id }) else return #err("Unknown note");
    try {
      let ?text = await worker(note.home).get(id) else return #err("Missing note");
      #ok(text)
    } catch _ { #err("Original store unavailable") }
  }
}
