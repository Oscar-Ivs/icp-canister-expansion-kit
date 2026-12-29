import Principal "mo:core/Principal";

module {
  // Synthetic budgets to bound the local demo and keep the dashboard small.
  public let minimumCycles : Nat = 1_000_000_000_000;
  // Leave a synthetic margin for installation and verification calls.
  public let beforeInstall : Nat = 1_500_000_000_000;
  public let maxStores : Nat = 6;
  public let maxNotes : Nat = 100;

  public func prepared(ids : [Principal], owner : Principal, router : Principal) : Bool {
    owner != router and not owner.isAnonymous() and ids.size() == 2 and
    ((ids[0] == owner and ids[1] == router) or (ids[1] == owner and ids[0] == router))
  };

  public func returned(ids : [Principal], owner : Principal) : Bool {
    ids.size() == 1 and ids[0] == owner and not owner.isAnonymous()
  };

  // A pending connection can also make the caller's generation stale.
  public func reopenBlocker(held : Bool, expected : Nat, current : Nat, busy : Bool) : ?Text {
    let stale = expected != current;
    let change = if (stale) "The generation changed. " else "";
    if (busy) return ?(change # "A connection is pending. Resume checks before reopening writes.");
    if (not held) return ?(change # "Writes are already open.");
    if (stale) return ?(change # "Review the current writer before reopening writes.");
    null
  };

  public func mayReopen(held : Bool, expected : Nat, current : Nat, busy : Bool) : Bool {
    reopenBlocker(held, expected, current, busy) == null
  }
}
