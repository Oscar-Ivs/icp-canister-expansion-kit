// Small teaching policy. All state belongs to the coordinator, with one
// slot per admitted note. The caller reserves synchronously before put().
module {
  public let capacity : Nat = 32;
  public let slowNs : Int = 2_000_000_000;
  public type Mode = { #active; #drained; #failed };
  public type Member = {
    target : Principal;
    var mode : Mode;
    var reserved : Nat;
    var pending : Nat;
    var deferUntil : Nat
  };

  public func member(target : Principal, used : Nat) : Member {
    { target; var mode = #active; var reserved = used; var pending = 0; var deferUntil = 0 }
  };

  public func eligible(m : Member) : Bool {
    m.mode == #active and m.reserved < capacity
  };

  // The next two admissions prefer a responsive peer, but a slow writer
  // can still accept notes if it is the only one with space.
  public func observe(m : Member, elapsed : Int, turn : Nat) {
    if (elapsed >= slowNs) m.deferUntil := turn + 2
  };

  public func reserve(members : [Member], cursor : Nat, turn : Nat) : ?Nat {
    var best : ?Nat = null;
    var offset = 0;
    while (offset < members.size()) {
      let i = (cursor + offset) % members.size();
      let m = members[i];
      if (eligible(m)) {
        switch best {
          case null { best := ?i };
          case (?j) {
            let prior = members[j];
            let slow = m.deferUntil > turn;
            let priorSlow = prior.deferUntil > turn;
            if ((priorSlow and not slow) or (slow == priorSlow and m.pending < prior.pending))
              best := ?i
          }
        }
      };
      offset += 1
    };
    switch best {
      case null null;
      case (?i) {
        members[i].reserved += 1;
        members[i].pending += 1;
        ?i
      }
    }
  }
}
