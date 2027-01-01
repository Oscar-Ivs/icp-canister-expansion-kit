import Array "mo:core/Array";
import Principal "mo:core/Principal";
import Time "mo:core/Time";
import Pool "Pool";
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
  // Empty until the owner explicitly enables multi-writer mode.
  var members : [Pool.Member] = [];
  var cursor = 0;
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

  type Writer = {
    target : Principal; mode : Pool.Mode; reserved : Nat; pending : Nat; cooldown : Nat
  };

  public shared query ({ caller }) func state() : async {
    generation : Nat; held : Bool; writer : ?Principal; stores : [Principal];
    pending : ?Principal; notes : [Note]; writers : [Writer]; capacity : Nat; remaining : Nat
  } {
    assert caller == owner;
    { generation; held; writer = do ? { current!.target };
      stores = stores.map(func(r : Receipt) : Principal { r.target });
      pending = do ? { pending!.target }; notes;
      capacity = Pool.capacity; remaining = Policy.maxNotes + 1 - nextId;
      writers = members.map(func(m : Pool.Member) : Writer {
        { target = m.target; mode = m.mode; reserved = m.reserved; pending = m.pending;
          cooldown = if (m.deferUntil > nextId) m.deferUntil - nextId else 0 }
      }) }
  };

  // Opt in once. Only the current store joins, never an old historical store.
  // Refuse conversion if the single-writer session has any unresolved IDs.
  public shared ({ caller }) func enableMulti(expected : Nat) : async Result<Nat> {
    if (caller != owner) return #err("Owner required");
    let ?job = current else return #err("Connect one single writer first");
    if (expected != generation or pending != null) return #err("Refresh the connection plan");
    let start = nextId;
    let result = try { await* sample(job) } catch _ { return #err("Writer unavailable") };
    if (expected != generation or nextId != start or nextId != notes.size() + 1)
      return #err("Writes in progress or unresolved. Review the session");
    let count = switch result {
      case (#err(reason)) return #err(reason);
      case (#ok(response)) response.count
    };
    if (count > Pool.capacity or count != notes.filter(func(n : Note) : Bool { n.home == job.target }).size())
      return #err("Store does not fit the multi-writer demo. Start a fresh session");
    members := [Pool.member(job.target, count)];
    current := null;
    generation += 1;
    #ok(generation)
  };

  // Stop new placement only. Previously admitted writes keep their destination.
  public shared ({ caller }) func drain(id : Principal, expected : Nat) : async Result<Nat> {
    if (caller != owner) return #err("Owner required");
    if (generation != expected or pending != null) return #err("Refresh the connection plan");
    let ?m = members.find(func(w : Pool.Member) : Bool { w.target == id })
      else return #err("Unknown writer");
    if (m.mode != #active) return #err("Writer is already out of rotation");
    let ?_ = members.find(func(w : Pool.Member) : Bool { w.target != id and Pool.eligible(w) }) else
      return #err("Keep one other writer with space");
    m.mode := #drained;
    generation += 1;
    #ok(generation)
  };

  public shared ({ caller }) func rejoin(id : Principal, expected : Nat) : async Result<Nat> {
    if (caller != owner) return #err("Owner required");
    if (generation != expected or pending != null) return #err("Refresh the connection plan");
    let ?m = members.find(func(w : Pool.Member) : Bool { w.target == id })
      else return #err("Unknown writer");
    if (m.mode == #active or m.pending != 0 or m.reserved >= Pool.capacity)
      return #err("Writer must be inactive, idle and have space");
    let ?job = registered(id) else return #err("Unknown store");
    let result = try { await* sample(job) } catch _ { return #err("Writer unavailable") };
    if (expected != generation) return #err("Connection plan changed");
    switch result { case (#err(reason)) return #err(reason); case (#ok(_)) {} };
    m.deferUntil := 0;
    m.mode := #active;
    generation += 1;
    #ok(generation)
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
    if (members.size() == 0) current := ?job
    else members := members.concat([Pool.member(id, 0)]);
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
    func blocker() : ?Text = Policy.reopenBlocker(held, expected, generation, pending != null);
    switch (blocker()) { case (?reason) return #err(reason); case null {} };
    let candidates = switch current {
      case (?job) [job.target];
      case null members.filter(Pool.eligible).map(func(m : Pool.Member) : Principal { m.target })
    };
    if (candidates.size() == 0) return #err("No writer with space");
    for (id in candidates.values()) {
      let ?job = registered(id) else return #err("Unknown store");
      let result = try { await* sample(job) }
        catch _ { #err("Writer unavailable. Writes remain paused") };
      // Recheck after every probe, even if the old writer failed.
      switch (blocker()) { case (?reason) return #err(reason); case null {} };
      switch (result) { case (#err(reason)) return #err(reason); case (#ok(_)) {} }
    };
    held := false;
    generation += 1;
    #ok(generation)
  };

  public shared ({ caller }) func write(text : Text) : async Result<Nat> {
    if (caller != owner) return #err("Owner required");
    if (held or (pending != null and members.size() == 0)) return #err("Writes paused");
    if (text.size() == 0 or text.size() > 100) return #err("Use 1 to 100 characters");
    if (nextId > Policy.maxNotes) return #err("Demo note limit reached");
    // Select and charge before yielding. A pending target is never in members.
    let (home, selected) : (Principal, ?Pool.Member) = switch current {
      case (?job) (job.target, null);
      case null {
        let ?i = Pool.reserve(members, cursor, nextId) else return #err("No writer with space");
        cursor := i + 1;
        (members[i].target, ?members[i])
      }
    };
    let id = nextId;
    nextId += 1;
    let started = Time.now();
    let reply = try { ?(await worker(home).put(id, text)) } catch _ { null };
    switch selected {
      case null {};
      case (?m) {
        m.pending -= 1;
        if (reply == ?true) Pool.observe(m, Time.now() - started, nextId)
        else if (m.mode == #active) {
          // A missing reply cannot prove the note was never stored. Keep
          // the slot charged, isolate this writer and never replay elsewhere.
          m.mode := #failed;
          generation += 1
        }
      }
    };
    if (reply == null) return #err("Write unconfirmed");
    if (reply == ?false) return #err("Store declined note");
    notes := notes.concat([{ id; home }]);
    #ok(id)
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
