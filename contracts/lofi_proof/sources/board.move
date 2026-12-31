/// Proof of play: a public record of ranked matches (docs/PROOF.md).
///
/// The game's server plays every ranked match again before it counts. This board is where it writes
/// down what it found: one record a match, once. Nothing here changes or removes a record.
/// Each record holds the hashes of the match's setup and of what the player pressed, so anyone with
/// those can play it again and see whether the record is true.
///
/// Only a referee on the board's list can record. The admin cap changes the list and can pause the
/// board. It can't add, change or remove a record.
module lofi_proof::board;

use lofi_proof::badge;
use std::string::String;
use sui::clock::Clock;
use sui::event;
use sui::table::{Self, Table};
use sui::vec_set::{Self, VecSet};

const VERSION: u64 = 1;

const MODE_BATTLE: u8 = 0;
const MODE_ROYALE: u8 = 1;

const ID_BYTES: u64 = 16;
const HASH_BYTES: u64 = 32;
const MAX_REFEREES: u64 = 8;
const MAX_SEED: u64 = 0x7fff_ffff;
/// A 3v3 is won (1) or not (2); a Royale has twenty in it.
const MAX_PLACE_BATTLE: u8 = 2;
const MAX_PLACE_ROYALE: u8 = 20;
const MAX_KNOCKOUTS: u16 = 1_000;
/// Thirty ticks a second: five minutes, and twenty.
const MAX_TICKS_BATTLE: u32 = 9_000;
const MAX_TICKS_ROYALE: u32 = 36_000;
const MAX_BUNDLE_BYTES: u64 = 64;

const EWrongVersion: u64 = 0;
const EPaused: u64 = 1;
const ENotReferee: u64 = 2;
const EAlreadyRecorded: u64 = 3;
const EBadId: u64 = 4;
const EBadPlayer: u64 = 5;
const EBadHash: u64 = 6;
const EBadMode: u64 = 7;
const EBadSeed: u64 = 8;
const EBadRules: u64 = 9;
const EBadPlace: u64 = 10;
const EBadKnockouts: u64 = 11;
const EBadTicks: u64 = 12;
const EBadBundle: u64 = 13;
const EBadAddress: u64 = 14;
const ENoChange: u64 = 15;
const ETooManyReferees: u64 = 16;

/// Changes who can record, and pauses the board.
public struct AdminCap has key, store {
    id: UID,
}

public struct Board has key {
    id: UID,
    version: u64,
    paused: bool,
    referees: VecSet<address>,
    /// By match id. A record is written once and never touched again.
    matches: Table<vector<u8>, MatchRecord>,
    /// By player key: a hash that isn't an account id.
    players: Table<vector<u8>, Totals>,
}

public struct MatchRecord has copy, drop, store {
    mode: u8,
    player: vector<u8>,
    seed: u64,
    /// Which version of the game's rules it was played under.
    rules: u32,
    /// 1 is a win.
    place: u8,
    knockouts: u16,
    ticks: u32,
    /// sha256 of the input log, byte for byte.
    log_hash: vector<u8>,
    /// sha256 of the setup's text: crew, plan and opponent, or where they dropped.
    setup_hash: vector<u8>,
    /// Where the replay is on Walrus, when it's there.
    bundle: Option<String>,
    referee: address,
    recorded_at_ms: u64,
}

public struct Totals has copy, drop, store {
    matches: u64,
    wins: u64,
    knockouts: u64,
    ticks: u64,
    badge: Option<ID>,
}

public struct MatchRecorded has copy, drop {
    match_id: vector<u8>,
    mode: u8,
    player: vector<u8>,
    seed: u64,
    rules: u32,
    place: u8,
    knockouts: u16,
    ticks: u32,
    log_hash: vector<u8>,
    recorded_at_ms: u64,
    player_matches: u64,
    player_wins: u64,
}

public struct RefereeAdded has copy, drop {
    referee: address,
}

public struct RefereeRemoved has copy, drop {
    referee: address,
}

public struct PauseChanged has copy, drop {
    paused: bool,
}

fun init(ctx: &mut TxContext) {
    transfer::share_object(Board {
        id: object::new(ctx),
        version: VERSION,
        paused: false,
        referees: vec_set::empty(),
        matches: table::new(ctx),
        players: table::new(ctx),
    });
    transfer::transfer(AdminCap { id: object::new(ctx) }, ctx.sender());
}

/// Records a match the server has played again. `badge_to` is the player's own address when they
/// have one: their first win sends a badge there.
public fun record(
    self: &mut Board,
    match_id: vector<u8>,
    mode: u8,
    player: vector<u8>,
    seed: u64,
    rules: u32,
    place: u8,
    knockouts: u16,
    ticks: u32,
    log_hash: vector<u8>,
    setup_hash: vector<u8>,
    bundle: Option<String>,
    badge_to: Option<address>,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    self.assert_version();
    assert!(!self.paused, EPaused);
    let referee = ctx.sender();
    assert!(self.referees.contains(&referee), ENotReferee);
    assert!(match_id.length() == ID_BYTES, EBadId);
    assert!(player.length() == HASH_BYTES, EBadPlayer);
    assert!(log_hash.length() == HASH_BYTES && setup_hash.length() == HASH_BYTES, EBadHash);
    assert!(mode == MODE_BATTLE || mode == MODE_ROYALE, EBadMode);
    let (max_place, max_ticks) = if (mode == MODE_BATTLE) {
        (MAX_PLACE_BATTLE, MAX_TICKS_BATTLE)
    } else {
        (MAX_PLACE_ROYALE, MAX_TICKS_ROYALE)
    };
    assert!(seed > 0 && seed <= MAX_SEED, EBadSeed);
    assert!(rules > 0, EBadRules);
    assert!(place > 0 && place <= max_place, EBadPlace);
    assert!(knockouts <= MAX_KNOCKOUTS, EBadKnockouts);
    assert!(ticks > 0 && ticks <= max_ticks, EBadTicks);
    bundle.do_ref!(|blob| assert!(!blob.is_empty() && blob.length() <= MAX_BUNDLE_BYTES, EBadBundle));
    badge_to.do_ref!(|to| assert!(*to != @0x0, EBadAddress));
    assert!(!self.matches.contains(match_id), EAlreadyRecorded);

    let recorded_at_ms = clock.timestamp_ms();
    let won = place == 1;
    self.matches.add(match_id, MatchRecord {
        mode,
        player,
        seed,
        rules,
        place,
        knockouts,
        ticks,
        log_hash,
        setup_hash,
        bundle,
        referee,
        recorded_at_ms,
    });
    if (!self.players.contains(player)) {
        self.players.add(player, Totals { matches: 0, wins: 0, knockouts: 0, ticks: 0, badge: option::none() });
    };
    let totals = &mut self.players[player];
    totals.matches = totals.matches + 1;
    if (won) totals.wins = totals.wins + 1;
    totals.knockouts = totals.knockouts + (knockouts as u64);
    totals.ticks = totals.ticks + (ticks as u64);
    if (won && totals.badge.is_none()) {
        badge_to.do!(|to| totals.badge.fill(badge::mint(match_id, mode, recorded_at_ms, to, ctx)));
    };
    event::emit(MatchRecorded {
        match_id,
        mode,
        player,
        seed,
        rules,
        place,
        knockouts,
        ticks,
        log_hash,
        recorded_at_ms,
        player_matches: totals.matches,
        player_wins: totals.wins,
    });
}

// === Admin ===

public fun add_referee(self: &mut Board, _: &AdminCap, referee: address) {
    self.assert_version();
    assert!(referee != @0x0, EBadAddress);
    assert!(!self.referees.contains(&referee), ENoChange);
    assert!(self.referees.length() < MAX_REFEREES, ETooManyReferees);
    self.referees.insert(referee);
    event::emit(RefereeAdded { referee });
}

public fun remove_referee(self: &mut Board, _: &AdminCap, referee: address) {
    self.assert_version();
    assert!(self.referees.contains(&referee), ENoChange);
    self.referees.remove(&referee);
    event::emit(RefereeRemoved { referee });
}

/// Paused, nothing is recorded. Everything already there can still be read.
public fun set_paused(self: &mut Board, _: &AdminCap, paused: bool) {
    self.assert_version();
    assert!(self.paused != paused, ENoChange);
    self.paused = paused;
    event::emit(PauseChanged { paused });
}

/// After an upgrade: the board follows the new package, and the old one stops recording.
public fun migrate(self: &mut Board, _: &AdminCap) {
    assert!(self.version < VERSION, EWrongVersion);
    self.version = VERSION;
}

fun assert_version(self: &Board) {
    assert!(self.version == VERSION, EWrongVersion);
}

// === Reading ===

public fun is_paused(self: &Board): bool { self.paused }

public fun is_referee(self: &Board, who: address): bool { self.referees.contains(&who) }

public fun match_count(self: &Board): u64 { self.matches.length() }

public fun player_count(self: &Board): u64 { self.players.length() }

public fun has_match(self: &Board, match_id: vector<u8>): bool { self.matches.contains(match_id) }

/// Aborts when there's no such match.
public fun match_record(self: &Board, match_id: vector<u8>): MatchRecord { self.matches[match_id] }

public fun totals(self: &Board, player: vector<u8>): Option<Totals> {
    if (self.players.contains(player)) option::some(self.players[player]) else option::none()
}

public fun place(self: &MatchRecord): u8 { self.place }

public fun won(self: &MatchRecord): bool { self.place == 1 }

public fun knockouts(self: &MatchRecord): u16 { self.knockouts }

public fun log_hash(self: &MatchRecord): vector<u8> { self.log_hash }

public fun setup_hash(self: &MatchRecord): vector<u8> { self.setup_hash }

public fun bundle(self: &MatchRecord): Option<String> { self.bundle }

public fun referee(self: &MatchRecord): address { self.referee }

public fun recorded_at_ms(self: &MatchRecord): u64 { self.recorded_at_ms }

public fun total_matches(self: &Totals): u64 { self.matches }

public fun total_wins(self: &Totals): u64 { self.wins }

public fun total_knockouts(self: &Totals): u64 { self.knockouts }

public fun total_ticks(self: &Totals): u64 { self.ticks }

public fun badge_id(self: &Totals): Option<ID> { self.badge }

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) { init(ctx) }

#[test_only]
public fun set_version_for_testing(self: &mut Board, version: u64) { self.version = version }
