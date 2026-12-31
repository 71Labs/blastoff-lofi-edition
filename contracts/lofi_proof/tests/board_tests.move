#[allow(lint(uncallable_function))]
module lofi_proof::board_tests;

use lofi_proof::badge::{Self, FirstWin};
use lofi_proof::board::{Self, AdminCap, Board};
use std::string::String;
use std::unit_test::{assert_eq, destroy};
use sui::clock::{Self, Clock};
use sui::display_registry::{Display, DisplayRegistry};
use sui::event;
use sui::package::Publisher;
use sui::test_scenario::{Self, Scenario};

const ADMIN: address = @0xAD;
const REFEREE: address = @0x4EF;
const STRANGER: address = @0x5;
const PLAYER: address = @0x91;

/// A match to record; each test changes what it's about.
public struct Match has copy, drop {
    id: vector<u8>,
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
}

fun bytes(n: u64, fill: u8): vector<u8> { vector::tabulate!(n, |_| fill) }

fun a_match(id: u8): Match {
    Match {
        id: bytes(16, id),
        mode: 0,
        player: bytes(32, 1),
        seed: 7,
        rules: 1,
        place: 1,
        knockouts: 4,
        ticks: 2_700,
        log_hash: bytes(32, 0xaa),
        setup_hash: bytes(32, 0xbb),
        bundle: option::none(),
        badge_to: option::none(),
    }
}

/// A board with REFEREE on its list, in a transaction REFEREE has sent.
fun start(): (Scenario, Board, AdminCap, Clock) {
    let mut scenario = test_scenario::begin(ADMIN);
    board::init_for_testing(scenario.ctx());
    let mut clock = clock::create_for_testing(scenario.ctx());
    clock.set_for_testing(1_000);
    scenario.next_tx(ADMIN);
    let mut board = scenario.take_shared<Board>();
    let cap = scenario.take_from_sender<AdminCap>();
    board.add_referee(&cap, REFEREE);
    scenario.next_tx(REFEREE);
    (scenario, board, cap, clock)
}

fun send(board: &mut Board, m: Match, clock: &Clock, scenario: &mut Scenario) {
    let Match { id, mode, player, seed, rules, place, knockouts, ticks, log_hash, setup_hash, bundle, badge_to } = m;
    board.record(id, mode, player, seed, rules, place, knockouts, ticks, log_hash, setup_hash, bundle, badge_to, clock, scenario.ctx());
}

/// Records one match and stops: for the ones that abort.
fun send_one(m: Match) {
    let (mut scenario, mut board, _cap, clock) = start();
    board.send(m, &clock, &mut scenario);
    abort
}

fun finish(scenario: Scenario, board: Board, cap: AdminCap, clock: Clock) {
    test_scenario::return_shared(board);
    destroy(cap);
    clock.destroy_for_testing();
    let _ = scenario.end();
}

use fun send as Board.send;

// === Recording ===

#[test]
fun a_match_is_kept_as_it_was_sent() {
    let (mut scenario, mut board, cap, clock) = start();
    let mut m = a_match(1);
    m.bundle = option::some("blob");
    board.send(m, &clock, &mut scenario);
    assert_eq!(event::events_by_type<board::MatchRecorded>().length(), 1);
    let kept = board.match_record(m.id);
    assert!(kept.won());
    assert_eq!(kept.place(), 1);
    assert_eq!(kept.knockouts(), 4);
    assert_eq!(kept.log_hash(), m.log_hash);
    assert_eq!(kept.setup_hash(), m.setup_hash);
    assert_eq!(kept.bundle(), option::some("blob"));
    assert_eq!(kept.referee(), REFEREE);
    assert_eq!(kept.recorded_at_ms(), 1_000);
    assert_eq!(board.match_count(), 1);
    assert!(board.has_match(m.id));
    assert!(!board.has_match(bytes(16, 9)));
    finish(scenario, board, cap, clock);
}

#[test]
fun totals_add_up_for_each_player() {
    let (mut scenario, mut board, cap, clock) = start();
    board.send(a_match(1), &clock, &mut scenario);
    let mut lost = a_match(2);
    lost.mode = 1;
    lost.place = 20;
    lost.knockouts = 0;
    lost.ticks = 300;
    board.send(lost, &clock, &mut scenario);
    let mut other = a_match(3);
    other.player = bytes(32, 2);
    board.send(other, &clock, &mut scenario);

    let totals = board.totals(bytes(32, 1)).destroy_some();
    assert_eq!(totals.total_matches(), 2);
    assert_eq!(totals.total_wins(), 1);
    assert_eq!(totals.total_knockouts(), 4);
    assert_eq!(totals.total_ticks(), 3_000);
    assert_eq!(board.totals(bytes(32, 2)).destroy_some().total_matches(), 1);
    assert!(board.totals(bytes(32, 3)).is_none());
    assert_eq!(board.player_count(), 2);
    finish(scenario, board, cap, clock);
}

#[test]
fun the_most_and_the_least_are_taken() {
    let (mut scenario, mut board, cap, clock) = start();
    let mut most = a_match(1);
    most.mode = 1;
    most.place = 20;
    most.seed = 0x7fff_ffff;
    most.rules = 4_294_967_295;
    most.knockouts = 1_000;
    most.ticks = 36_000;
    most.bundle = option::some(bytes(64, 65).to_string());
    board.send(most, &clock, &mut scenario);
    let mut battle = a_match(2);
    battle.place = 2;
    battle.ticks = 9_000;
    board.send(battle, &clock, &mut scenario);
    let mut least = a_match(3);
    least.seed = 1;
    least.knockouts = 0;
    least.ticks = 1;
    board.send(least, &clock, &mut scenario);
    assert_eq!(board.match_count(), 3);
    finish(scenario, board, cap, clock);
}

#[test, expected_failure(abort_code = board::EAlreadyRecorded)]
fun a_match_is_recorded_once() {
    let (mut scenario, mut board, _cap, clock) = start();
    board.send(a_match(1), &clock, &mut scenario);
    let mut again = a_match(1);
    again.place = 2;
    board.send(again, &clock, &mut scenario);
    abort
}

#[test, expected_failure(abort_code = board::ENotReferee)]
fun a_stranger_cannot_record() {
    let (mut scenario, mut board, _cap, clock) = start();
    scenario.next_tx(STRANGER);
    board.send(a_match(1), &clock, &mut scenario);
    abort
}

#[test, expected_failure(abort_code = board::ENotReferee)]
fun the_admin_is_not_a_referee() {
    let (mut scenario, mut board, _cap, clock) = start();
    scenario.next_tx(ADMIN);
    board.send(a_match(1), &clock, &mut scenario);
    abort
}

#[test, expected_failure(abort_code = board::ENotReferee)]
fun a_removed_referee_cannot_record() {
    let (mut scenario, mut board, cap, clock) = start();
    board.remove_referee(&cap, REFEREE);
    board.send(a_match(1), &clock, &mut scenario);
    abort
}

#[test, expected_failure(abort_code = board::EPaused)]
fun nothing_is_recorded_while_paused() {
    let (mut scenario, mut board, cap, clock) = start();
    board.set_paused(&cap, true);
    board.send(a_match(1), &clock, &mut scenario);
    abort
}

#[test]
fun recording_goes_on_after_a_pause() {
    let (mut scenario, mut board, cap, clock) = start();
    board.set_paused(&cap, true);
    assert!(board.is_paused());
    board.set_paused(&cap, false);
    board.send(a_match(1), &clock, &mut scenario);
    assert_eq!(board.match_count(), 1);
    finish(scenario, board, cap, clock);
}

// === Bounds ===

#[test, expected_failure(abort_code = board::EBadId)]
fun a_short_id_aborts() { let mut m = a_match(1); m.id = bytes(15, 1); send_one(m) }

#[test, expected_failure(abort_code = board::EBadPlayer)]
fun a_long_player_key_aborts() { let mut m = a_match(1); m.player = bytes(33, 1); send_one(m) }

#[test, expected_failure(abort_code = board::EBadHash)]
fun an_empty_log_hash_aborts() { let mut m = a_match(1); m.log_hash = vector[]; send_one(m) }

#[test, expected_failure(abort_code = board::EBadHash)]
fun a_long_setup_hash_aborts() { let mut m = a_match(1); m.setup_hash = bytes(33, 1); send_one(m) }

#[test, expected_failure(abort_code = board::EBadMode)]
fun an_unknown_mode_aborts() { let mut m = a_match(1); m.mode = 2; send_one(m) }

#[test, expected_failure(abort_code = board::EBadSeed)]
fun a_zero_seed_aborts() { let mut m = a_match(1); m.seed = 0; send_one(m) }

#[test, expected_failure(abort_code = board::EBadSeed)]
fun a_seed_over_the_top_aborts() { let mut m = a_match(1); m.seed = 0x8000_0000; send_one(m) }

#[test, expected_failure(abort_code = board::EBadRules)]
fun rules_zero_aborts() { let mut m = a_match(1); m.rules = 0; send_one(m) }

#[test, expected_failure(abort_code = board::EBadPlace)]
fun a_zero_place_aborts() { let mut m = a_match(1); m.place = 0; send_one(m) }

#[test, expected_failure(abort_code = board::EBadPlace)]
fun third_in_a_battle_aborts() { let mut m = a_match(1); m.place = 3; send_one(m) }

#[test, expected_failure(abort_code = board::EBadPlace)]
fun twenty_first_in_a_royale_aborts() { let mut m = a_match(1); m.mode = 1; m.place = 21; send_one(m) }

#[test, expected_failure(abort_code = board::EBadKnockouts)]
fun too_many_knockouts_aborts() { let mut m = a_match(1); m.knockouts = 1_001; send_one(m) }

#[test, expected_failure(abort_code = board::EBadTicks)]
fun no_ticks_aborts() { let mut m = a_match(1); m.ticks = 0; send_one(m) }

#[test, expected_failure(abort_code = board::EBadTicks)]
fun too_long_a_battle_aborts() { let mut m = a_match(1); m.ticks = 9_001; send_one(m) }

#[test, expected_failure(abort_code = board::EBadTicks)]
fun too_long_a_royale_aborts() { let mut m = a_match(1); m.mode = 1; m.ticks = 36_001; send_one(m) }

#[test, expected_failure(abort_code = board::EBadBundle)]
fun an_empty_bundle_aborts() { let mut m = a_match(1); m.bundle = option::some(""); send_one(m) }

#[test, expected_failure(abort_code = board::EBadBundle)]
fun a_long_bundle_aborts() { let mut m = a_match(1); m.bundle = option::some(bytes(65, 65).to_string()); send_one(m) }

#[test, expected_failure(abort_code = board::EBadAddress)]
fun a_badge_for_nobody_aborts() { let mut m = a_match(1); m.badge_to = option::some(@0x0); send_one(m) }

// === The badge ===

#[test]
fun the_first_win_earns_one_badge() {
    let (mut scenario, mut board, cap, clock) = start();
    let mut lost = a_match(1);
    lost.place = 2;
    lost.badge_to = option::some(PLAYER);
    board.send(lost, &clock, &mut scenario);
    scenario.next_tx(REFEREE);
    assert!(!test_scenario::has_most_recent_for_address<FirstWin>(PLAYER));

    2u8.do!(|i| {
        let mut won = a_match(2 + i);
        won.badge_to = option::some(PLAYER);
        board.send(won, &clock, &mut scenario);
    });
    scenario.next_tx(PLAYER);
    assert_eq!(scenario.ids_for_sender<FirstWin>().length(), 1);
    let badge = scenario.take_from_sender<FirstWin>();
    assert_eq!(badge.match_id(), bytes(16, 2));
    assert_eq!(badge.mode(), "3v3");
    assert_eq!(badge.won_at_ms(), 1_000);
    assert_eq!(board.totals(bytes(32, 1)).destroy_some().badge_id(), option::some(object::id(&badge)));
    badge.discard();

    // Thrown away, it isn't given again.
    scenario.next_tx(REFEREE);
    let mut later = a_match(5);
    later.badge_to = option::some(PLAYER);
    board.send(later, &clock, &mut scenario);
    scenario.next_tx(PLAYER);
    assert!(!scenario.has_most_recent_for_sender<FirstWin>());
    finish(scenario, board, cap, clock);
}

#[test]
fun a_win_with_no_address_earns_no_badge() {
    let (mut scenario, mut board, cap, clock) = start();
    board.send(a_match(1), &clock, &mut scenario);
    assert!(board.totals(bytes(32, 1)).destroy_some().badge_id().is_none());
    finish(scenario, board, cap, clock);
}

#[test]
fun the_badge_has_a_display() {
    let mut scenario = test_scenario::begin(@0x0);
    scenario.create_system_objects();
    scenario.next_tx(ADMIN);
    badge::init_for_testing(scenario.ctx());
    scenario.next_tx(ADMIN);
    let mut publisher = scenario.take_from_sender<Publisher>();
    let mut registry = scenario.take_shared<DisplayRegistry>();
    badge::set_up_display(&mut registry, &mut publisher, scenario.ctx());
    test_scenario::return_shared(registry);
    scenario.return_to_sender(publisher);
    scenario.next_tx(ADMIN);
    let display = scenario.take_shared<Display<FirstWin>>();
    assert_eq!(display.fields().length(), 4);
    test_scenario::return_shared(display);
    let _ = scenario.end();
}

// === Admin ===

#[test, expected_failure(abort_code = board::ENoChange)]
fun a_referee_is_added_once() {
    let (_scenario, mut board, cap, _clock) = start();
    board.add_referee(&cap, REFEREE);
    abort
}

#[test, expected_failure(abort_code = board::ENoChange)]
fun removing_a_stranger_aborts() {
    let (_scenario, mut board, cap, _clock) = start();
    board.remove_referee(&cap, STRANGER);
    abort
}

#[test, expected_failure(abort_code = board::EBadAddress)]
fun nobody_cannot_be_a_referee() {
    let (_scenario, mut board, cap, _clock) = start();
    board.add_referee(&cap, @0x0);
    abort
}

#[test]
fun eight_referees_fit_and_one_can_be_swapped() {
    let (scenario, mut board, cap, clock) = start();
    7u64.do!(|i| board.add_referee(&cap, sui::address::from_u256((i as u256) + 100)));
    board.remove_referee(&cap, REFEREE);
    assert!(!board.is_referee(REFEREE));
    board.add_referee(&cap, REFEREE);
    assert!(board.is_referee(REFEREE));
    finish(scenario, board, cap, clock);
}

#[test, expected_failure(abort_code = board::ETooManyReferees)]
fun a_ninth_referee_aborts() {
    let (_scenario, mut board, cap, _clock) = start();
    8u64.do!(|i| board.add_referee(&cap, sui::address::from_u256((i as u256) + 100)));
    abort
}

#[test, expected_failure(abort_code = board::ENoChange)]
fun pausing_twice_aborts() {
    let (_scenario, mut board, cap, _clock) = start();
    board.set_paused(&cap, true);
    board.set_paused(&cap, true);
    abort
}

#[test, expected_failure(abort_code = board::EWrongVersion)]
fun an_old_board_does_not_record() {
    let (mut scenario, mut board, _cap, clock) = start();
    board.set_version_for_testing(0);
    board.send(a_match(1), &clock, &mut scenario);
    abort
}

#[test]
fun a_board_follows_an_upgrade() {
    let (mut scenario, mut board, cap, clock) = start();
    board.set_version_for_testing(0);
    board.migrate(&cap);
    board.send(a_match(1), &clock, &mut scenario);
    assert_eq!(board.match_count(), 1);
    finish(scenario, board, cap, clock);
}

#[test, expected_failure(abort_code = board::EWrongVersion)]
fun migrating_twice_aborts() {
    let (_scenario, mut board, cap, _clock) = start();
    board.migrate(&cap);
    abort
}
