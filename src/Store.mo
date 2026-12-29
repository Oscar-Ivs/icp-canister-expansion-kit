import Cycles "mo:core/Cycles";
import Map "mo:core/Map";
import Nat "mo:core/Nat";

// The coordinator keeps data-plane access after giving up controller rights.
actor class Store(coordinator : Principal, ticket : Nat) {
  let router = coordinator;
  let connection = ticket;
  let notes = Map.empty<Nat, Text>();

  public shared ({ caller }) func probe() : async (Principal, Nat, Nat, Nat) {
    assert caller == router;
    (router, connection, notes.size(), Cycles.balance())
  };

  public shared ({ caller }) func put(id : Nat, text : Text) : async Bool {
    if (caller != router or text.size() == 0 or text.size() > 100) return false;
    switch (notes.get(id)) {
      case (?previous) previous == text;
      case null { notes.add(id, text); true }
    }
  };

  public shared ({ caller }) func get(id : Nat) : async ?Text {
    if (caller != router) return null;
    notes.get(id)
  }
}
