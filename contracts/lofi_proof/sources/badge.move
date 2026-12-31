/// The badge for a first ranked win. It stays with whoever won it: with `key` and no `store`, and no
/// function here that moves it, it can't be sent, sold or listed. Its owner can throw it away.
module lofi_proof::badge;

use std::string::String;
use sui::display_registry::DisplayRegistry;
use sui::package::{Self, Publisher};

public struct BADGE has drop {}

public struct FirstWin has key {
    id: UID,
    /// The match that earned it, on the board.
    match_id: vector<u8>,
    /// "3v3" or "Royale".
    mode: String,
    won_at_ms: u64,
}

fun init(otw: BADGE, ctx: &mut TxContext) {
    package::claim_and_keep(otw, ctx);
}

/// How wallets show it. Once, after publishing: the registry is shared, so `init` can't reach it.
#[allow(lint(self_transfer))]
public fun set_up_display(registry: &mut DisplayRegistry, publisher: &mut Publisher, ctx: &mut TxContext) {
    let (mut display, cap) = registry.new_with_publisher<FirstWin>(publisher, ctx);
    display.set(&cap, "name", "First ranked win");
    display.set(&cap, "description", "Won a ranked {mode} in Play BlastOff - Lofi Edition. The match was played again and checked before this was given.");
    display.set(&cap, "image_url", "https://www.playblastoff.fun/ui/badges/lofi-5852ae07a5.webp");
    display.set(&cap, "project_url", "https://www.playblastoff.fun");
    display.share();
    transfer::public_transfer(cap, ctx.sender());
}

/// Only the board gives them out.
public(package) fun mint(match_id: vector<u8>, mode: u8, won_at_ms: u64, to: address, ctx: &mut TxContext): ID {
    let badge = FirstWin { id: object::new(ctx), match_id, mode: if (mode == 0) "3v3" else "Royale", won_at_ms };
    let id = object::id(&badge);
    transfer::transfer(badge, to);
    id
}

public fun discard(self: FirstWin) {
    let FirstWin { id, .. } = self;
    id.delete();
}

public fun match_id(self: &FirstWin): vector<u8> { self.match_id }

public fun mode(self: &FirstWin): String { self.mode }

public fun won_at_ms(self: &FirstWin): u64 { self.won_at_ms }

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) { init(BADGE {}, ctx) }
