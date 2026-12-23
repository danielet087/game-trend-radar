import importlib.util
from copy import deepcopy
from pathlib import Path
from datetime import date, timedelta
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("insights", Path(__file__).parents[1] / "scripts/build_radar_insights.py")
M = importlib.util.module_from_spec(spec)
spec.loader.exec_module(M)


def catalog(*rows):
    return {"count": len(rows), "games": list(rows)}


def game(aid=1, **fields):
    return {"appid": aid, "name": "Test", "release_start": "2026-09-01", "followers": 6000,
            "follower_checked_at": "2026-09-01T15:00:00Z", **fields}


def twitch_game(aid=2, **fields):
    return game(aid, followers=812, release_precision="day",
        release_end="2026-09-01", release_time_utc="2026-08-31T17:00:00Z",
        release_timestamp_taipei_date="2026-09-01",
        release_display_precision="date_full", release_date_timezone="Asia/Taipei",
        steam_type="game", sexual_content_screened=True,
        twitch_admission={"schema_version": 1, "method": "twitch_igdb_external_steam_v1",
            "appid": aid, "twitch_game_id": "100", "igdb_id": "200",
            "checked_at": "2026-09-28T00:00:00Z", "source_frontend_commit": "a" * 40,
            "source_enrollment": {"source": "igdb_first_release_date",
                "observed_at": "2026-09-01T00:00:00Z", "viewer_count": 7200, "min_viewers": 7000}},
        **fields)


def twitch_store_authority(**fields):
    return {**twitch_game(2638890), "name": "Onimusha: Way of the Sword",
        "release_start": "2026-09-03", "release_end": "2026-09-03",
        "release_store_date": "2026-09-03", "release_time_utc": "2026-09-04T00:00:00Z",
        "release_timestamp_taipei_date": "2026-09-04", "release_date_conflict": True,
        "release_date_normalization": "steam_taiwan_store_date_authoritative",
        "release_display_provider": "Steam Store appdetails cc=TW l=tchinese",
        "release_date_verified_at": "2026-10-03T13:00:00Z", **fields}


def nintendo_game(igdb_id=1, releases=None, **fields):
    releases = releases or {"NS2": "2026-11-05"}
    codes = [row["platform"] for row in releases] if isinstance(releases, list) else list(releases)
    rows = releases if isinstance(releases, list) else [
        (audited_nintendo_release(release, platform=code) if code == "PS5" else
         {"platform": code, "date": release, "precision": "day", "source": "IGDB"})
        for code, release in releases.items()]
    return {"id": f"igdb:{igdb_id}", "igdb_id": igdb_id, "display_name": "Nintendo game",
            "hypes": 45, "hypes_status": "available", "popularity_status": "qualified",
            "calendar_eligible": True, "sexual_content_screened": True,
            "game_type": "main_game", "platform_data_complete": True,
            "platforms": [{"code": code, "id": M.IGDB_PLATFORMS[code]} for code in codes],
            "releases": rows, **fields}


def nintendo_catalog(*rows, at="2026-10-03T16:40:12Z"):
    start = M.stamp(at).astimezone(M.TAIPEI).date()
    return {"schema_version": 1, "generated_at": at,
            "window": {"start": start.isoformat(), "end": (start + timedelta(days=365)).isoformat(),
                       "end_inclusive": False, "time_zone": "Asia/Taipei"},
            "source": {"provider": "IGDB", "complete": True, "hypes_threshold": 30,
                       "platform_ids_verified": [130, 508]}, "games": list(rows)}


def igdb_catalog(*rows, **fields):
    document = nintendo_catalog(*rows, **fields)
    document["source"]["platform_ids_verified"] = [130, 167, 508]
    return document


def partial_igdb_catalog(*rows, **fields):
    document = igdb_catalog(*rows, **fields)
    document["source"].update(complete=False, ledger_complete=True, lookup_complete=False, public_complete=True,
        game_lookup={"initial_missing_count": 1, "recovered_count": 0,
            "recovery_requests": 2, "max_recovery_requests": 20, "unavailable_ids": [415392],
            "unavailable": [{"igdb_id": 415392, "reason": "missing_after_bounded_recovery",
                "last_checked_at": "2026-10-02T00:40:12Z", "request_attempts": 3}]})
    return document


def partial_igdb_receipt(document, **fields):
    return {"schema_version": 1, "complete": False, "collection_status": "partial",
            "status": "persisted_partial", "ledger_complete": True,
            "lookup_complete": False, "public_complete": True,
            "pending_count": 1, "unavailable_count": 1, "storage_backend": "turso", "state_persisted": True,
            "authoritative_source": "danielet087/game-trend-radar@main", "backend_mirror": "not_required",
            "run_id": "37105223144", "trigger_source": "manual",
            "target_slot": document["generated_at"], "source": deepcopy(document["source"]),
            "generated_at": document["generated_at"], "committed_at": "2026-10-03T16:40:19Z", **fields}


def audited_nintendo_release(release="2026-10-08", **fields):
    return {"platform": "NS2", "date": release, "precision": "day", "region": "worldwide",
            "source": "IGDB", "date_basis": "regional_calendar_day", "source_date": release,
            "source_timestamp": int(M.stamp(release + "T00:00:00Z").timestamp()),
            "source_region": "worldwide", "time_zone": "Asia/Taipei", "timestamp_taipei_date": release,
            "timezone_status": "same_calendar_day", "taiwan_release_confirmed": False,
            "official_source_url": None, "official_source_name": None, **fields}


def official_nintendo_release(**fields):
    return audited_nintendo_release(date="2026-10-09", region="taiwan", source="official_registry",
                                    date_basis="taiwan_official_calendar_day", timezone_status="taiwan_official_date",
                                    taiwan_release_confirmed=True, official_source_name="Nintendo 台灣",
                                    official_source_url="https://www.nintendo.com/tw/schedule/", **fields)


def taipei_igdb_release(at="2026-10-08T20:00:00Z", **fields):
    instant = M.stamp(at) if at is not None else None
    source_day = instant.date().isoformat() if instant else "2026-10-08"
    taipei_day = instant.astimezone(M.TAIPEI).date().isoformat() if instant else None
    return audited_nintendo_release(
        date=taipei_day or source_day, source_date=source_day,
        source_timestamp=int(instant.timestamp()) if instant else None,
        timestamp_taipei_date=taipei_day,
        date_basis="igdb_timestamp_taipei" if instant else "igdb_calendar_day",
        timezone_status="converted_to_taipei" if instant else "date_only", **fields)


class InsightTests(unittest.TestCase):
    def test_admission_consumer_preserves_unknown_followers_only_when_shared_policy_qualifies(self):
        raw = {**twitch_game(), "followers": None, "follower_checked_at": None}
        with patch.object(M, "is_twitch_qualified", return_value=True):
            state = M.update(None, catalog(raw), observed_at="2026-09-28T00:00:00Z")
        self.assertTrue(state["records"]["2"]["active"])
        self.assertEqual(state["records"]["2"]["history"], [])
        with patch.object(M, "is_twitch_qualified", return_value=False):
            self.assertEqual(M.accepted([raw]), {})

    def test_verified_store_authority_keeps_calendar_day_and_real_follower_history(self):
        raw = twitch_store_authority()
        before = deepcopy(raw)
        self.assertEqual(list(M.accepted([raw])), ["2638890"])
        baseline = M.update(None, catalog(game()), observed_at="2026-10-03T12:00:00Z")
        changed = M.update(baseline, catalog(game(), raw), observed_at="2026-10-03T13:00:00Z")
        activity, growth = M.projections(changed, date(2026, 10, 3))
        self.assertEqual(activity["events"][0]["date"], "2026-09-03")
        record = changed["records"]["2638890"]
        self.assertEqual(record["release_date"], "2026-09-03")
        self.assertEqual(record["history"][0]["followers"], 812)
        self.assertEqual(next(g for g in growth["games"] if g["appid"] == 2638890)["release_date"], "2026-09-03")
        self.assertEqual(raw, before)

    def test_moving_a_store_day_to_taiwans_day_is_not_a_new_release_date(self):
        # Steam backend #70: the same release time, now shown on Taiwan's day.
        legacy = twitch_store_authority()
        moved = twitch_store_authority(release_start="2026-09-04", release_end="2026-09-04",
                                       release_date_conflict=False,
                                       release_date_normalization="steam_release_time_taipei")
        self.assertEqual(list(M.accepted([moved])), ["2638890"])
        baseline = M.update(None, catalog(game(), legacy), observed_at="2026-10-03T12:00:00Z")
        state = M.update(baseline, catalog(game(), moved), observed_at="2026-10-04T12:00:00Z")
        self.assertEqual(state["events"], [])
        self.assertEqual(state["records"]["2638890"]["release_date"], "2026-09-04")
        # A release time that really moves to another Taiwan day is still news.
        later = {**moved, "release_start": "2026-09-05", "release_end": "2026-09-05",
                 "release_time_utc": "2026-09-05T00:00:00Z", "release_timestamp_taipei_date": "2026-09-05"}
        state = M.update(state, catalog(game(), later), observed_at="2026-10-05T12:00:00Z")
        self.assertEqual([(e["type"], e["previous_date"], e["date"]) for e in state["events"]],
                         [("release_date", "2026-09-04", "2026-09-05")])
        # The Store day changing is news too, even on the Taiwan-day basis.
        shifted = {**later, "release_store_date": "2026-09-05"}
        state = M.update(baseline, catalog(game(), shifted), observed_at="2026-10-05T12:00:00Z")
        self.assertEqual([e["type"] for e in state["events"]], ["release_date"])

    def test_a_game_steam_moves_to_a_later_window_is_news_once_and_leaves_the_calendar(self):
        # Never Be Alone, 11-26: listed on 12-08, Steam's time moved to 2027 Q1.
        listed = game(9, release_start="2026-12-08", release_end="2026-12-08",
                      release_time_utc="2026-12-07T16:00:00Z", release_timestamp_taipei_date="2026-12-08")
        moved = {**listed, "release_time_utc": "2027-03-31T07:00:00Z", "release_timestamp_taipei_date": "2027-03-31"}
        facts = {"games": {"9": {"release": {"at": "2027-03-31T07:00:00Z", "display": "date_quarter"}}}}
        self.assertEqual(M.accepted([moved]), {})
        baseline = M.update(None, catalog(game(), listed), observed_at="2026-11-25T00:00:00Z")
        state = M.update(baseline, catalog(game(), moved), observed_at="2026-11-26T00:00:00Z", store_facts=facts)
        self.assertEqual([(e["type"], e["previous_date"], e["date"], e["precision"]) for e in state["events"]],
                         [("delayed", "2026-12-08", "2027-03-31", "quarter")])
        self.assertEqual(state["events"][0]["update_reason"], "steam_metadata_refresh")
        record = state["records"]["9"]
        self.assertFalse(record["active"])
        self.assertEqual(record["release_date"], "2026-12-08")
        # The next run with the same move adds nothing.
        again = M.update(state, catalog(game(), moved), observed_at="2026-11-26T01:00:00Z", store_facts=facts)
        self.assertEqual(len(again["events"]), 1)
        # Off the calendar and the growth list, but in the news.
        activity, growth = M.projections(again, date(2026, 11, 26))
        self.assertEqual([e["type"] for e in activity["events"]], ["delayed"])
        self.assertNotIn(9, [g["appid"] for g in growth["games"]])
        # Without store facts the window is unknown, not a day.
        unknown = M.update(baseline, catalog(game(), moved), observed_at="2026-11-26T00:00:00Z")
        self.assertIsNone(unknown["events"][0]["precision"])
        # One day later is a Taiwan-day move, and a game already out is not delayed.
        shifted = {**listed, "release_time_utc": "2026-12-08T17:00:00Z", "release_timestamp_taipei_date": "2026-12-09"}
        self.assertEqual(M.update(baseline, catalog(game(), shifted), observed_at="2026-11-26T00:00:00Z")["events"], [])
        self.assertEqual(M.update(baseline, catalog(game(), moved), observed_at="2026-12-09T00:00:00Z")["events"], [])
        # Steam gives the day and the list follows: an ordinary date change, the delay cleared.
        later = {**moved, "release_start": "2027-03-31", "release_end": "2027-03-31"}
        back = M.update(again, catalog(game(), later), observed_at="2026-11-27T00:00:00Z", store_facts=facts)
        self.assertEqual([(e["type"], e.get("previous_date"), e["date"]) for e in back["events"]][-1],
                         ("release_date", "2026-12-08", "2027-03-31"))
        self.assertTrue(back["records"]["9"]["active"])
        self.assertNotIn("delayed", back["records"]["9"])

    def test_a_free_demo_going_up_is_news_once_dated_when_it_went_up(self):
        # The owner, 2026-12-04: 雷達動態 lists 「Demo 上架」 as news.
        def facts(appid=4517540, at="2026-12-01T01:00:00Z"):
            return {"games": {"1": {"demo": {"appid": appid, "released_at": at} if appid else None}}}
        baseline = M.update(None, catalog(game(release_start="2026-12-10")), observed_at="2026-11-30T00:00:00Z")
        # A store file from before demos were kept changes nothing.
        self.assertEqual(M.update(baseline, catalog(game(release_start="2026-12-10")), observed_at="2026-12-04T12:00:00Z",
                                  store_facts={"games": {"1": {"steam_deck": "verified"}}}), baseline)
        state = M.update(baseline, catalog(game(release_start="2026-12-10")), observed_at="2026-12-04T12:00:00Z", store_facts=facts())
        self.assertEqual([(e["type"], e["appid"], e["demo_appid"], e["date"], e["at"], e["update_reason"]) for e in state["events"]],
                         [("demo", 1, 4517540, "2026-12-01", "2026-12-01T01:00:00Z", "steam_store")])
        self.assertEqual(state["records"]["1"]["demo_appid"], 4517540)
        # The next runs add nothing; the news shows for 14 days from the day it went up.
        again = M.update(state, catalog(game(release_start="2026-12-10")), observed_at="2026-12-04T13:00:00Z", store_facts=facts())
        self.assertEqual(again["events"], state["events"])
        activity, _ = M.projections(again, date(2026, 12, 15))
        self.assertEqual([(e["type"], e["name"]) for e in activity["events"]], [("demo", "Test")])
        self.assertEqual(M.projections(again, date(2026, 12, 16))[0]["events"], [])
        # Steam no longer lists it, then a new demo: news again.
        gone = M.update(again, catalog(game(release_start="2026-12-10")), observed_at="2026-12-05T00:00:00Z", store_facts=facts(None))
        self.assertNotIn("demo_appid", gone["records"]["1"])
        new = M.update(gone, catalog(game(release_start="2026-12-10")), observed_at="2026-12-06T00:00:00Z",
                       store_facts=facts(4517541, "2026-12-05T20:00:00Z"))
        self.assertEqual([(e["type"], e["demo_appid"], e["date"]) for e in new["events"]][-1], ("demo", 4517541, "2026-12-06"))
        # Out longer than the news window, or at the radar's first state: known, not news.
        old = M.update(baseline, catalog(game(release_start="2026-12-10")), observed_at="2026-12-04T12:00:00Z",
                       store_facts=facts(at="2026-11-19T00:00:00Z"))
        self.assertEqual((old["events"], old["records"]["1"]["demo_appid"]), ([], 4517540))
        first = M.update(None, catalog(game(release_start="2026-12-10")), observed_at="2026-12-04T12:00:00Z", store_facts=facts())
        self.assertEqual((first["events"], first["records"]["1"]["demo_appid"]), ([], 4517540))

    def test_store_authority_cannot_be_forged_by_missing_proof_or_bad_date_audit(self):
        for fields in [{"release_date_normalization": None}, {"release_display_provider": "Steam Store cc=US"},
                {"release_date_verified_at": None}, {"release_date_verified_at": "2026-10-03T13:00:00"},
                {"release_store_date": None}, {"release_store_date": "2026-09-04"},
                {"release_store_date": "2026-02-30"}, {"release_end": "2026-09-04"},
                {"release_display_precision": "date_month"}, {"release_date_timezone": "UTC"},
                {"release_time_utc": None}, {"release_timestamp_taipei_date": "2026-09-03"},
                {"release_timestamp_taipei_date": None}, {"release_date_conflict": False},
                {"release_date_conflict": "true"}, {"twitch_admission": None},
                {"steam_type": "dlc"}, {"sexual_content_screened": False}, {"followers": "812"},
                {"follower_checked_at": None},
                {"followers": 6000, "twitch_admission": None},
                {"followers": 6000, "sexual_content_screened": False}]:
            with self.subTest(fields=fields):
                self.assertEqual(M.accepted([twitch_store_authority(**fields)]), {})

    def test_verified_twitch_import_records_addition_and_daily_real_followers_history(self):
        first = M.update(None, catalog(game()), observed_at="2026-09-27T00:00:00Z")
        changed = M.update(first, catalog(game(), twitch_game()), observed_at="2026-09-28T00:00:00Z")
        activity, growth = M.projections(changed, date(2026, 9, 28))
        self.assertEqual([row["appid"] for row in activity["events"]], [2])
        self.assertEqual(changed["records"]["2"]["history"][0]["followers"], 812)
        self.assertEqual([row["appid"] for row in growth["games"]], [1, 2])
        again = M.update(changed, catalog(game(), twitch_game()), observed_at="2026-09-28T01:00:00Z")
        self.assertEqual(again, changed)

    def test_low_followers_twitch_import_requires_complete_proof_and_verified_steam_row(self):
        valid = twitch_game()
        self.assertEqual(list(M.accepted([valid])), ["2"])
        bad_proofs = [None, {}, {**valid["twitch_admission"], "appid": 3},
            {**valid["twitch_admission"], "method": "manual"},
            {**valid["twitch_admission"], "source_frontend_commit": "main"}]
        for proof in bad_proofs:
            with self.subTest(proof=proof):
                self.assertEqual(M.accepted([{**valid, "twitch_admission": proof}]), {})
        for fields in [{"steam_type": "dlc"}, {"sexual_content_screened": False},
                {"release_end": "2026-09-02"}, {"release_precision": "month"},
                {"release_display_precision": "month"}, {"release_date_conflict": True},
                {"release_time_utc": "2026-08-31T15:59:59Z"},
                {"release_time_utc": None}, {"release_date_timezone": "UTC"},
                {"release_timestamp_taipei_date": "2026-08-31"},
                {"follower_checked_at": None}, {"followers": None}]:
            with self.subTest(fields=fields):
                self.assertEqual(M.accepted([{**valid, **fields}]), {})
        for fields in [{"viewer_count": 6999}, {"min_viewers": 7001},
                {"source": "steam_recent_release"}, {"qualification": "unverified"},
                {"observed_at": "2026-09-29T00:00:00Z"}]:
            broken = deepcopy(valid)
            broken["twitch_admission"]["source_enrollment"].update(fields)
            self.assertEqual(M.accepted([broken]), {})
        self.assertEqual(M.accepted([game(followers=4999)]), {})
        self.assertEqual(M.accepted([game(followers=3000, recent_source="direct_release")]), {})
        self.assertEqual(list(M.accepted([game(followers=3001, recent_source="direct_release")])), ["1"])
        self.assertEqual(list(M.accepted([game(followers=5000)])), ["1"])

    def test_date_conflict_is_rejected_without_changing_date_only_legacy_support(self):
        self.assertEqual(list(M.accepted([game()])), ["1"])
        for fields in [{"release_end": "2026-09-02"}, {"release_date_conflict": True},
                {"release_timestamp_taipei_date": "2026-08-31"},
                {"release_time_utc": "2026-08-31T15:59:59Z"}]:
            self.assertEqual(M.accepted([game(**fields)]), {})

    def test_baseline_is_not_a_fake_batch_of_new_games_and_repoll_is_idempotent(self):
        first = M.update(None, catalog(game()), observed_at="2026-09-28T00:00:00Z")
        self.assertEqual(first["events"], [])
        again = M.update(first, catalog(game()), observed_at="2026-09-28T02:00:00Z")
        self.assertEqual(first, again)
        self.assertEqual(again["records"]["1"]["history"][0]["at"], "2026-09-01T15:00:00Z")

    def test_real_addition_date_change_and_removed_games(self):
        first = M.update(None, catalog(game()), observed_at="2026-09-27T00:00:00Z")
        changed = M.update(first, catalog(game(release_start="2026-10-01"), game(2)), observed_at="2026-09-28T00:00:00Z")
        self.assertEqual([event["type"] for event in changed["events"]], ["release_date", "added"])
        final = M.update(changed, catalog(game(2)), observed_at="2026-09-28T01:00:00Z")
        activity, growth = M.projections(final, date(2026, 9, 28))
        self.assertEqual([e["appid"] for e in activity["events"]], [2])
        self.assertEqual([g["appid"] for g in growth["games"]], [2])

    def test_a_game_first_listed_long_after_release_joins_without_an_addition(self):
        # An owner's backfill (Beetleball, released 2026-09-03, listed 2026-12-09):
        # listed and on its page, but not news. Taipei's day decides the age.
        first = M.update(None, catalog(game()), observed_at="2026-12-08T00:00:00Z")
        backfill = {**twitch_game(), "followers": None, "follower_checked_at": None}
        rows = catalog(game(), backfill, game(3, release_start="2026-11-09"), game(4, release_start="2026-11-08"))
        changed = M.update(first, rows, observed_at="2026-12-08T16:30:00Z")
        self.assertEqual([(event["type"], event["appid"]) for event in changed["events"]], [("added", 3)])
        self.assertTrue(changed["records"]["2"]["active"] and changed["records"]["4"]["active"])
        self.assertEqual(changed["records"]["2"]["first_seen_at"], "2026-12-08T16:30:00Z")
        activity, _ = M.projections(changed, date(2026, 12, 9))
        self.assertEqual([event["appid"] for event in activity["events"]], [3])
        self.assertEqual(M.update(changed, rows, observed_at="2026-12-08T17:30:00Z")["events"], changed["events"])

    def test_taipei_daily_latest_measurement_and_no_filled_days(self):
        first = M.update(None, catalog(game(release_start="2026-09-05")), observed_at="2026-09-03T00:00:00Z", measurements=[
            {"appid": 1, "at": "2026-09-02T01:00:00Z", "followers": 6200, "source": "steam_community"},
            {"appid": 1, "at": "2026-09-01T18:00:00Z", "followers": 6100, "source": "steam_community"}])
        self.assertEqual([p["followers"] for p in first["records"]["1"]["history"]], [6000, 6200])

    def test_release_day_is_final_next_day_rejected_and_never_invent_measurement_time(self):
        # Release day 2026-09-01 (Taipei): its latest official count is the final one.
        first = M.update(None, catalog(game(follower_checked_at="2026-09-01T01:00:00Z")),
                         observed_at="2026-09-03T00:00:00Z", measurements=[
            {"appid": 1, "at": "2026-09-01T10:00:00Z", "followers": 6500, "source": "steam_community"},
            {"appid": 1, "at": "2026-09-01T16:30:00Z", "followers": 6800, "source": "steam_community"},
            {"appid": 1, "at": "2026-09-01T11:00:00Z", "followers": 9000, "source": "third_party"}])
        self.assertEqual([p["followers"] for p in first["records"]["1"]["history"]], [6500])
        self.assertTrue(M.projections(first, date(2026, 9, 1))[1]["games"][0]["tracking"])
        self.assertFalse(M.projections(first, date(2026, 9, 2))[1]["games"][0]["tracking"])

    def test_latest_followers_file_holds_each_games_newest_official_count(self):
        state = M.update(None, catalog(game(release_start="2026-09-05"), game(2)), observed_at="2026-09-03T00:00:00Z",
                         measurements=[
            {"appid": 1, "at": "2026-09-02T01:00:00Z", "followers": 6200, "source": "steam_community"},
            {"appid": 1, "at": "2026-09-01T18:00:00Z", "followers": 6100, "source": "steam_community"},
            {"appid": 2, "at": "2026-09-02T03:00:00Z", "followers": 9000, "source": "third_party"}])
        _, growth = M.projections(state, date(2026, 9, 3))
        latest = M.latest_followers(growth)
        self.assertEqual(latest["schema_version"], 1)
        self.assertEqual(latest["games"]["1"], [6200, "2026-09-02T01:00:00Z"])
        # A third-party number is never a Followers count.
        self.assertEqual(latest["games"]["2"][0], 6000)
        self.assertEqual(latest["as_of"], "2026-09-02T01:00:00Z")
        # The same counts give the same file: no new publication without a new count.
        again = M.update(state, catalog(game(release_start="2026-09-05"), game(2)), observed_at="2026-09-03T05:00:00Z")
        self.assertEqual(M.latest_followers(M.projections(again, date(2026, 9, 3))[1]), latest)

    def test_the_growth_list_ranks_by_the_newest_official_count_without_showing_the_rule(self):
        def row(aid, *counts):
            return {"active": True, "name": str(aid), "release_date": "2026-12-01", "history": [
                {"at": f"2026-09-0{number}T01:00:00Z", "followers": count, "source": "steam_community"}
                for number, count in enumerate(counts, 1)]}
        records = {"1": row(1, 100, M.RANKED_FOLLOWERS), "2": row(2, M.RANKED_FOLLOWERS, M.RANKED_FOLLOWERS - 1), "3": row(3)}
        _, growth = M.projections({"records": records, "events": [], "started_at": None}, date(2026, 9, 3))
        self.assertEqual([game.get("ranked") for game in growth["games"]], [True, None, None])

    def test_missing_or_invalid_observations_are_not_zero_growth(self):
        first = M.update(None, catalog(game(follower_checked_at=None)), observed_at="2026-09-28T00:00:00Z")
        self.assertEqual(first["records"]["1"]["history"], [])
        with self.assertRaises(ValueError):
            M.update(first, {"count": 2, "games": [game()]}, observed_at="2026-09-28T00:00:00Z")


class GrowthCoverageTests(unittest.TestCase):
    NOW = M.stamp("2026-10-11T01:00:00Z")

    def receipt(self, **fields):
        return {"source": "Steam ISteamUser/ResolveVanityURL", "status": "not_found",
                "attempted": True, "http": 200, "api_result": 42,
                "checked_at": "2026-10-10T23:16:00Z", "retry_at": "2026-10-12T23:16:00Z", **fields}

    def report(self, **fields):
        return {"coverage_schema_version": 2, "generated_at": "2026-10-10T23:17:00Z",
                "collection_date_taipei": "2026-10-11", "eligible": 2, "eligible_appids": [1, 2],
                "published_eligible_appids": [1, 2], "published_resolvable_appids": [1],
                "reason": "completed", "errors": [], "pending": [],
                "measurement_complete": False, "collection_complete": True,
                "measurements": [{"appid": 1, "at": "2026-10-10T23:16:00Z",
                                  "followers": 6200, "source": "steam_community"}],
                "unavailable": [{"appid": 2, "reason": "official_group_not_found",
                                 "group_resolution": self.receipt()}], **fields}

    def state(self, report, *extra):
        rows = [game(aid, release_start="2026-11-01") for aid in [1, 2]] + list(extra)
        return M.update(None, catalog(*rows), observed_at=self.NOW.isoformat(),
                        measurements=report["measurements"])

    def test_unavailable_coverage_is_complete_without_fabricating_measurements_or_zero(self):
        report = self.report()
        state = self.state(report)
        original = deepcopy(report)
        collection = M.growth_collection(report, state, self.NOW)
        self.assertEqual(collection["coverage"], {"eligible": 2, "measured": 1, "unavailable": 1, "pending": 0})
        self.assertTrue(collection["collection_complete"])
        self.assertFalse(collection["measurement_complete"])
        self.assertEqual(collection["unavailable"], report["unavailable"])
        for key in ["eligible_appids", "published_eligible_appids", "published_resolvable_appids", "collection_date_taipei"]:
            self.assertEqual(collection[key], report[key])
        self.assertEqual(report, original)
        self.assertEqual(state["records"]["2"]["history"], [
            {"at": "2026-09-01T15:00:00Z", "followers": 6000, "source": "steam_community"}])
        state["collection"] = collection
        unchanged = M.update(state, catalog(game(1, release_start="2026-11-01"),
                            game(2, release_start="2026-11-01")), observed_at=self.NOW.isoformat())
        growth = M.projections(unchanged, self.NOW.astimezone(M.TAIPEI).date())[1]
        self.assertEqual(growth["collection"], collection)
        self.assertEqual(growth["games"][1]["history"], state["records"]["2"]["history"])

    def scheduled_report(self, **row):
        # 2026-10-11 Taipei; release 2026-11-01 is 21 days away, so weekly.
        entry = {"appid": 2, "followers": 6400, "at": "2026-10-07T01:00:00Z", "release_date": "2026-11-01",
                 "next_due_taipei": "2026-10-14", "source": "steam_community", **row}
        return self.report(coverage_schema_version=3, unavailable=[], measurement_complete=True,
                           published_resolvable_appids=[1, 2], scheduled=[entry])

    def test_scheduled_games_count_as_covered_and_keep_their_real_point(self):
        report = self.scheduled_report()
        state = self.state(report)
        collection = M.growth_collection(report, state, self.NOW)
        self.assertTrue(collection["collection_complete"])
        self.assertTrue(collection["measurement_complete"])
        self.assertEqual(collection["coverage"], {"eligible": 2, "measured": 1, "scheduled": 1,
                                                  "unavailable": 0, "pending": 0})
        self.assertEqual(collection["scheduled_appids"], [2])
        merged = M.update(None, catalog(game(1, release_start="2026-11-01"), game(2, release_start="2026-11-01")),
                          observed_at=self.NOW.isoformat(),
                          measurements=[*report["measurements"], *report["scheduled"]])
        self.assertEqual(merged["records"]["2"]["history"][-1],
                         {"at": "2026-10-07T01:00:00Z", "followers": 6400, "source": "steam_community"})

    def test_a_due_or_tampered_scheduled_game_is_a_real_gap(self):
        for row in [{"at": "2026-10-03T01:00:00Z", "next_due_taipei": "2026-10-10"},  # 8 days old: due
                    {"next_due_taipei": "2026-10-20"}, {"release_date": "2026-10-11"},
                    {"release_date": "2026-11-02"}, {"at": "2026-10-11T00:30:00Z"},
                    {"followers": -1}, {"source": "third_party"}, {"appid": 1}]:
            with self.subTest(row=row):
                report = self.scheduled_report(**row)
                result = M.growth_collection(report, self.state(report), self.NOW)
                self.assertFalse(result["collection_complete"])
                self.assertEqual(result["coverage"]["scheduled"], 0)
        legacy = {**self.scheduled_report(), "coverage_schema_version": 2}
        self.assertFalse(M.growth_collection(legacy, self.state(legacy), self.NOW)["collection_complete"])

    def test_retryable_or_expired_receipts_leave_a_real_pending_gap(self):
        bad_receipts = [self.receipt(status="api_forbidden", http=403),
                        self.receipt(attempted=False), self.receipt(api_result=1),
                        self.receipt(http=True), self.receipt(source="unofficial"),
                        self.receipt(checked_at="2026-10-11T02:00:00Z"),
                        self.receipt(retry_at=self.NOW.isoformat())]
        for receipt in bad_receipts:
            with self.subTest(receipt=receipt):
                report = self.report(unavailable=[{"appid": 2, "reason": "official_group_not_found",
                                                   "group_resolution": receipt}])
                result = M.growth_collection(report, self.state(report), self.NOW)
                self.assertFalse(result["collection_complete"])
                self.assertFalse(result["measurement_complete"])
                self.assertEqual(result["coverage"], {"eligible": 2, "measured": 1, "unavailable": 0, "pending": 1})
                self.assertEqual(result["pending"][0]["group_resolution"], receipt)
                self.assertEqual(result["status"], "awaiting_group_resolution")

    def test_catalog_changed_during_publication_does_not_claim_full_coverage(self):
        report = self.report(published_eligible_appids=[1, 2, 3])
        state = self.state(report, game(3, release_start="2026-11-01"))
        result = M.growth_collection(report, state, self.NOW)
        self.assertFalse(result["collection_complete"])
        self.assertEqual(result["eligible_appids"], [1, 2])
        self.assertEqual(result["coverage"], {"eligible": 3, "measured": 1, "unavailable": 1, "pending": 1})
        self.assertEqual(result["pending"], [{"appid": 3, "reason": "publication_cohort_changed"}])

    def test_newly_resolvable_group_cannot_reuse_an_old_unavailable_receipt(self):
        report = self.report(published_resolvable_appids=[1, 2])
        result = M.growth_collection(report, self.state(report), self.NOW)
        self.assertFalse(result["collection_complete"])
        self.assertEqual(result["coverage"]["unavailable"], 0)
        self.assertEqual(result["coverage"]["pending"], 1)

    def test_inconsistent_report_flags_and_declared_counts_do_not_claim_success(self):
        for fields in [{"eligible": 999}, {"measurement_complete": True},
                       {"coverage_schema_version": 2.0}, {"coverage_schema_version": None}, {"errors": [2]},
                       {"pending": [{"appid": 2, "reason": "network_error"}]}]:
            with self.subTest(fields=fields):
                report = self.report(**fields)
                result = M.growth_collection(report, self.state(report), self.NOW)
                self.assertFalse(result["collection_complete"])

    def test_acknowledged_checkpoint_resolution_invalidates_stale_unavailable_coverage(self):
        for fields in [{"checkpoint_resolvable_appids": [2]},
                       {"checkpoint_group_resolutions": {"2": self.receipt(status="resolved", api_result=1)}},
                       {"checkpoint_group_resolutions": {"2": self.receipt(status="api_forbidden", http=403)}},
                       {"checkpoint_group_resolutions": {"2": self.receipt(checked_at="2026-10-11T00:00:00Z",
                                                                            retry_at="2026-10-11T00:59:59Z")}},
                       {"checkpoint_group_resolutions": {"2": self.receipt(checked_at="2026-10-11T00:00:00Z",
                                                                            source="unofficial")}},
                       {"checkpoint_group_resolutions": {"2": self.receipt(checked_at="2026-10-11T02:00:00Z")}}]:
            with self.subTest(fields=fields):
                report = self.report(**fields)
                result = M.growth_collection(report, self.state(report), self.NOW)
                self.assertFalse(result["collection_complete"])
                self.assertEqual(result["coverage"]["unavailable"], 0)
                self.assertEqual(result["coverage"]["pending"], 1)
                for key, value in fields.items():
                    self.assertEqual(result[key], value)
        report = self.report(checkpoint_group_resolutions={"2": self.receipt(checked_at="2026-10-11T00:00:00Z")})
        result = M.growth_collection(report, self.state(report), self.NOW)
        self.assertTrue(result["collection_complete"])

    def test_delivery_clock_accepts_newer_canonical_receipt_without_rewriting_history(self):
        frozen = M.stamp("2026-10-11T01:20:00Z")
        delivery = M.stamp("2026-10-11T01:40:00Z")
        receipt = self.receipt(checked_at="2026-10-11T01:30:00Z", retry_at="2026-10-12T01:00:00Z")
        report = self.report(generated_at=frozen.isoformat(), coverage_checked_at=delivery.isoformat(),
                             checkpoint_group_resolutions={"2": receipt})
        state = self.state(report)
        before = deepcopy(state)
        result = M.growth_collection(report, state, frozen, publication_now=delivery)
        self.assertTrue(result["collection_complete"])
        self.assertFalse(result["measurement_complete"])
        self.assertEqual(result["coverage"], {"eligible": 2, "measured": 1, "unavailable": 1, "pending": 0})
        self.assertEqual(result["coverage_checked_at"], delivery.isoformat())
        self.assertEqual(state, before)
        self.assertEqual(state["records"]["1"]["history"][-1]["at"], report["measurements"][0]["at"])
        legacy = {key: value for key, value in report.items() if key != "coverage_checked_at"}
        self.assertFalse(M.growth_collection(legacy, state, frozen)["collection_complete"])

    def test_expired_receipt_at_delivery_remains_pending_even_when_frozen_clock_was_earlier(self):
        frozen = M.stamp("2026-10-11T01:20:00Z")
        delivery = M.stamp("2026-10-11T01:40:00Z")
        report = self.report(generated_at=frozen.isoformat(), coverage_checked_at=delivery.isoformat(),
                             checkpoint_group_resolutions={"2": self.receipt(
                                 checked_at="2026-10-11T01:30:00Z", retry_at="2026-10-11T01:35:00Z")})
        result = M.growth_collection(report, self.state(report), frozen, publication_now=delivery)
        self.assertFalse(result["collection_complete"])
        self.assertEqual(result["coverage"]["unavailable"], 0)
        self.assertEqual(result["coverage"]["pending"], 1)

    def test_explicit_coverage_clock_must_be_aware_bounded_and_after_collection(self):
        delivery = M.stamp("2026-10-11T01:40:00Z")
        for value in [None, "bad-time", "2026-10-11T01:40:00", "2026-10-10T23:16:59Z",
                      "2026-10-11T01:40:01Z"]:
            with self.subTest(clock=value):
                report = self.report(coverage_checked_at=value)
                result = M.growth_collection(report, self.state(report), self.NOW, publication_now=delivery)
                self.assertFalse(result["collection_complete"])
                self.assertFalse(result["measurement_complete"])
                self.assertEqual(result["coverage"]["unavailable"], 0)
                self.assertEqual(result["coverage"]["pending"], 1)
        report = self.report(coverage_checked_at=delivery.isoformat())
        self.assertFalse(M.growth_collection(report, self.state(report), self.NOW)["collection_complete"])

    def test_delivery_crossing_taiwan_midnight_cannot_complete_yesterdays_coverage(self):
        delivery = M.stamp("2026-10-11T16:00:00Z")
        report = self.report(coverage_checked_at=delivery.isoformat())
        result = M.growth_collection(report, self.state(report), self.NOW, publication_now=delivery)
        self.assertFalse(result["collection_complete"])
        self.assertEqual(result["coverage"]["measured"], 0)

    def test_only_fresh_official_numeric_measurements_count_and_real_zero_is_kept(self):
        for fields in [{"followers": None}, {"followers": False}, {"followers": "6000"},
                       {"source": "twitch"}, {"at": "2026-10-10T15:00:00Z"},
                       {"at": "2026-10-11T02:00:00Z"}]:
            with self.subTest(fields=fields):
                report = self.report()
                report["measurements"][0].update(fields)
                result = M.growth_collection(report, self.state(report), self.NOW)
                self.assertFalse(result["collection_complete"])
                self.assertEqual(result["coverage"]["measured"], 0)
                self.assertEqual(result["coverage"]["pending"], 1)
        report = self.report(unavailable=[], measurement_complete=True, measurements=[
            {"appid": aid, "at": "2026-10-10T23:16:00Z", "followers": count, "source": "steam_community"}
            for aid, count in [(1, 6200), (2, 0)]])
        state = self.state(report)
        result = M.growth_collection(report, state, self.NOW)
        self.assertTrue(result["collection_complete"])
        self.assertTrue(result["measurement_complete"])
        self.assertEqual(result["coverage"], {"eligible": 2, "measured": 2, "unavailable": 0, "pending": 0})
        self.assertEqual(state["records"]["2"]["history"][-1]["followers"], 0)


class NintendoInsightTests(unittest.TestCase):
    NOW = "2026-10-04T04:00:00Z"

    def update(self, previous=None, document=None, **kwargs):
        return M.update(previous, catalog(game()), observed_at=self.NOW,
                        nintendo_catalog=document, **kwargs)

    def test_verified_partial_lookup_updates_only_fresh_qualified_public_games(self):
        document = partial_igdb_catalog(nintendo_game())
        before = deepcopy(document)
        state = self.update(document=document)
        self.assertEqual(set(state["nintendo_records"]), {"igdb:1"})
        self.assertEqual(state["nintendo_source_at"], document["generated_at"])
        self.assertEqual(state["events"][0]["at"], document["generated_at"])
        self.assertFalse(document["source"]["complete"])
        self.assertEqual(document, before)
        self.assertEqual(state, self.update(state, document))

    def test_partial_lookup_cannot_publish_a_retained_unavailable_row(self):
        document = partial_igdb_catalog(nintendo_game(415392))
        first = self.update(document=igdb_catalog(nintendo_game()))
        before = deepcopy(first)
        with self.assertRaises(ValueError):
            self.update(first, document)
        self.assertEqual(first, before)

    def test_partial_lookup_evidence_is_strict_and_never_mutates_previous_state(self):
        changes = [
            (("source", "complete"), None), (("source", "ledger_complete"), False),
            (("source", "lookup_complete"), True), (("source", "public_complete"), False),
            (("source", "game_lookup"), None),
            (("source", "game_lookup", "unavailable_ids"), []),
            (("source", "game_lookup", "unavailable_ids"), [415392, 415392]),
            (("source", "game_lookup", "unavailable_ids"), [415392, 23]),
            (("source", "game_lookup", "unavailable_ids"), ["415392"]),
            (("source", "game_lookup", "unavailable_ids"), [True]),
            (("source", "game_lookup", "unavailable"), []),
            (("source", "game_lookup", "unavailable", 0, "igdb_id"), 23),
            (("source", "game_lookup", "unavailable", 0, "reason"), "http_error"),
            (("source", "game_lookup", "unavailable", 0, "request_attempts"), 2),
            (("source", "game_lookup", "unavailable", 0, "request_attempts"), True),
            (("source", "game_lookup", "unavailable", 0, "last_checked_at"), "2026-10-04T01:00:00Z"),
            (("source", "game_lookup", "unavailable", 0, "last_checked_at"), "2026-09-31T00:00:00Z"),
            (("source", "game_lookup", "unavailable", 0, "last_checked_at"), "2026-10-02T00:00:00"),
            (("source", "game_lookup", "initial_missing_count"), 0),
            (("source", "game_lookup", "initial_missing_count"), True),
            (("source", "game_lookup", "recovered_count"), -1),
            (("source", "game_lookup", "recovery_requests"), 1),
            (("source", "game_lookup", "recovery_requests"), 21),
            (("source", "game_lookup", "max_recovery_requests"), 21),
            (("generated_at",), "2026-10-04T00:40:12+08:00"),
        ]
        first = self.update(document=igdb_catalog(nintendo_game()))
        for path, value in changes:
            with self.subTest(path=path, value=value):
                document = partial_igdb_catalog(nintendo_game())
                target = document
                for key in path[:-1]:
                    target = target[key]
                target[path[-1]] = value
                before = deepcopy(first)
                with self.assertRaises(ValueError):
                    self.update(first, document)
                self.assertEqual(first, before)
        for key in ("ledger_complete", "lookup_complete", "public_complete"):
            document = partial_igdb_catalog(nintendo_game())
            del document["source"][key]
            with self.subTest(missing=key), self.assertRaises(ValueError):
                self.update(first, document)
        document = partial_igdb_catalog(nintendo_game())
        document["source"]["game_lookup"]["unavailable"][0]["response_body"] = "unsafe"
        with self.assertRaises(ValueError):
            self.update(first, document)

    def test_complete_source_rejects_explicit_contradictory_completeness_flags(self):
        for changes in ({"ledger_complete": False}, {"lookup_complete": False}, {"public_complete": False},
                        {"game_lookup": {"unavailable_ids": [415392], "unavailable": []}}):
            document = igdb_catalog(nintendo_game())
            document["source"].update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.update(document=document)

    def test_partial_database_receipt_dates_fresh_public_activity_without_claiming_complete_lookup(self):
        document = partial_igdb_catalog(nintendo_game())
        receipt = partial_igdb_receipt(document)
        before = deepcopy(receipt)
        state = self.update(document=document, nintendo_receipt=receipt)
        self.assertEqual(state["events"][0]["at"], receipt["committed_at"])
        self.assertEqual(state["nintendo_source_at"], document["generated_at"])
        self.assertNotIn("igdb:415392", state["nintendo_records"])
        self.assertFalse(receipt["complete"])
        self.assertFalse(receipt["source"]["lookup_complete"])
        self.assertEqual(receipt, before)
        self.assertEqual(state, self.update(state, document, nintendo_receipt=receipt))

    def test_partial_cloudflare_receipt_preserves_valid_daily_slot_and_commit_time(self):
        document = partial_igdb_catalog(nintendo_game(), at="2026-10-04T00:40:12Z")
        receipt = partial_igdb_receipt(document, target_slot="2026-10-04T00:30:00Z",
            trigger_source="cloudflare", committed_at="2026-10-04T00:40:19Z")
        state = self.update(document=document, nintendo_receipt=receipt)
        self.assertEqual(state["events"][0]["at"], receipt["committed_at"])
        self.assertEqual(state["nintendo_source_at"], document["generated_at"])

    def test_unverified_or_mismatched_partial_receipt_cannot_change_activity_time(self):
        document = partial_igdb_catalog(nintendo_game())
        receipt = partial_igdb_receipt(document)
        mismatch = {**deepcopy(document["source"]), "candidate_scope": "different-source"}
        changes = [{"schema_version": True}, {"status": "persisted"}, {"complete": True},
            {"collection_status": "complete"}, {"ledger_complete": False}, {"lookup_complete": True},
            {"public_complete": False}, {"pending_count": 0}, {"unavailable_count": True},
            {"source": mismatch}, {"source": None}, {"storage_backend": "git"}, {"state_persisted": False},
            {"run_id": "manual"}, {"authoritative_source": "other@main"}, {"backend_mirror": "published"},
            {"trigger_source": "unknown"}, {"trigger_source": "cloudflare"},
            {"target_slot": "2026-10-02T00:30:00Z"}, {"target_slot": "2026-10-03T16:40:13Z"},
            {"generated_at": "2026-10-03T16:40:13Z"}, {"committed_at": "2026-10-03T16:40:11Z"},
            {"committed_at": "2026-10-04T04:00:01Z"}, {"committed_at": "2026-10-04T00:40:19+08:00"}]
        for fields in changes:
            with self.subTest(fields=fields):
                state = self.update(document=document, nintendo_receipt={**receipt, **fields})
                self.assertEqual(state["events"][0]["at"], document["generated_at"])

    def test_official_taiwan_correction_generates_the_existing_date_change_event_without_mutation(self):
        original = nintendo_game(381222, releases={"NS2": "2026-10-08"}, display_name="沉星之序")
        first = self.update(document=nintendo_catalog(original))
        release = official_nintendo_release()
        corrected = {**original, "releases": [release]}
        document = nintendo_catalog(corrected, at="2026-10-04T03:00:00Z")
        unchanged_input = deepcopy(document)
        state = self.update(first, document)
        changes = [event for event in state["events"] if event["type"] == "release_date"]
        self.assertEqual(len(changes), 1)
        event = changes[0]
        self.assertEqual((event["source"], event["game_id"], event["igdb_id"], event["platforms"]),
                         ("nintendo", "igdb:381222", 381222, ["NS2"]))
        self.assertEqual((event["previous_date"], event["date"], event["at"]),
                         ("2026-10-08", "2026-10-09", document["generated_at"]))
        record = state["nintendo_records"]["igdb:381222"]
        self.assertEqual(record["first_seen_at"], first["nintendo_records"]["igdb:381222"]["first_seen_at"])
        self.assertEqual(record["current_releases"], {"NS2": "2026-10-09"})
        self.assertEqual(document, unchanged_input)
        self.assertEqual(document["games"][0]["releases"][0]["source_date"], "2026-10-08")
        self.assertEqual(state, self.update(state, document))
        activity, _ = M.projections(state, date(2026, 10, 4))
        self.assertEqual(activity["events"][0], event)

    def test_audited_igdb_dates_and_legacy_regional_calendar_dates_remain_accepted(self):
        for release in [audited_nintendo_release(),
                        audited_nintendo_release(source_timestamp=None, timestamp_taipei_date=None,
                                                 timezone_status="date_only"),
                        {"platform": "NS2", "date": "2026-10-08", "precision": "day", "source": "IGDB",
                         "region": "worldwide", "date_basis": "regional_calendar_day"}]:
            with self.subTest(release=release):
                state = self.update(document=nintendo_catalog(nintendo_game(releases=[release])))
                self.assertEqual(state["nintendo_records"]["igdb:1"]["current_releases"], {"NS2": "2026-10-08"})

    def test_igdb_taipei_policy_tracks_converted_dates_for_every_native_platform(self):
        for at, expected in [("2026-10-08T00:00:00Z", "2026-10-08"),
                             ("2026-10-08T15:59:59Z", "2026-10-08"),
                             ("2026-10-08T16:00:00Z", "2026-10-09"),
                             (None, "2026-10-08")]:
            releases = [taipei_igdb_release(at, platform=code) for code in M.IGDB_PLATFORMS]
            document = igdb_catalog(nintendo_game(releases=releases))
            original = deepcopy(document)
            with self.subTest(at=at):
                state = self.update(document=document)
                record = state["nintendo_records"]["igdb:1"]
                self.assertEqual(record["current_releases"], {code: expected for code in M.IGDB_PLATFORMS})
                self.assertEqual({event["date"] for event in state["events"]}, {expected})
                self.assertEqual(document, original)

    def test_igdb_taipei_policy_rejects_forged_conversion_or_official_proof(self):
        timestamp_release = taipei_igdb_release()
        mutations = [{"date": "2026-10-08"}, {"source_date": "2026-10-09"},
                     {"timestamp_taipei_date": "2026-10-08"}, {"source_timestamp": None},
                     {"source_timestamp": True}, {"source_timestamp": -1},
                     {"source_timestamp": 10**30}, {"time_zone": "UTC"},
                     {"timezone_status": "same_calendar_day"}, {"source_region": "japan"},
                     {"region": ""}, {"taiwan_release_confirmed": True},
                     {"taiwan_release_confirmed": "false"}, {"date_basis": "igdb_calendar_day"},
                     {"precision": "month"}]
        mutations += [{field: "unexpected official evidence"} for field in (
            "official_source_url", "official_source_name", "official_verified_at",
            "official_product_id", "official_concept_id", "official_release_time_utc")]
        for changes in mutations:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.update(document=igdb_catalog(nintendo_game(releases=[{**timestamp_release, **changes}])))
        date_only = taipei_igdb_release(None)
        for changes in [{"date": "2026-10-09"}, {"timestamp_taipei_date": "2026-10-08"},
                        {"source_timestamp": timestamp_release["source_timestamp"]},
                        {"timezone_status": "converted_to_taipei"}, {"date_basis": "igdb_timestamp_taipei"}]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.update(document=igdb_catalog(nintendo_game(releases=[{**date_only, **changes}])))

    def test_igdb_policy_conversion_updates_activity_without_changing_steam_history(self):
        first = self.update(document=nintendo_catalog(nintendo_game(releases=[audited_nintendo_release()])))
        document = igdb_catalog(nintendo_game(releases=[taipei_igdb_release()]), at="2026-10-04T03:00:00Z")
        state = self.update(first, document)
        changes = [event for event in state["events"] if event["type"] == "release_date"]
        self.assertEqual(len(changes), 1)
        self.assertEqual((changes[0]["previous_date"], changes[0]["date"], changes[0]["at"]),
                         ("2026-10-08", "2026-10-09", document["generated_at"]))
        self.assertEqual(state["records"], first["records"])
        self.assertEqual(state, self.update(state, document))

    def test_legacy_unconfirmed_crossday_and_falsely_claimed_taiwan_dates_are_rejected(self):
        mutations = [{"timezone_status": "requires_time_evidence"}, {"timezone_status": "imprecise_date"},
                     {"timezone_status": "date_only"}, {"time_zone": "UTC"}, {"region": "taiwan"},
                     {"taiwan_release_confirmed": True}, {"taiwan_release_confirmed": "false"},
                     {"date": "2026-10-09"}, {"source_date": "2026-10-07"},
                     {"timestamp_taipei_date": "2026-10-09"}, {"source_timestamp": True}]
        crossday = audited_nintendo_release(source_timestamp=int(M.stamp("2026-10-08T20:00:00Z").timestamp()),
                                            timestamp_taipei_date="2026-10-09")
        legacy_false_taiwan = {"platform": "NS2", "date": "2026-10-08", "precision": "day",
                              "source": "IGDB", "region": "taiwan"}
        for release in [*[audited_nintendo_release(**changes) for changes in mutations], crossday, legacy_false_taiwan]:
            with self.subTest(release=release), self.assertRaises(ValueError):
                self.update(document=nintendo_catalog(nintendo_game(releases=[release])))

    def test_official_calendar_dates_require_complete_audit_and_a_safe_official_source(self):
        release = official_nintendo_release()
        for url in ["https://www.nintendo.com/tw/schedule/", "https://asia.sega.com/metaphor/cht/switch2/",
                    "https://www.konami.com/games/castlevania/", "https://www.playtombraider.com/zh-hant/"]:
            with self.subTest(url=url):
                self.update(document=nintendo_catalog(nintendo_game(releases=[{**release, "official_source_url": url}])))
        missing_original = {**release, "source_date": None, "source_timestamp": None, "timestamp_taipei_date": None}
        self.update(document=nintendo_catalog(nintendo_game(releases=[missing_original])))
        mutations = [{"region": "worldwide"}, {"source": "IGDB"}, {"date_basis": "regional_calendar_day"},
                     {"timezone_status": "same_calendar_day"}, {"taiwan_release_confirmed": False},
                     {"taiwan_release_confirmed": "true"}, {"time_zone": "UTC"}, {"official_source_name": ""},
                     {"official_source_url": "javascript:alert(1)"},
                     {"official_source_url": "https://www.nintendo.com.evil.example/tw/"},
                     {"official_source_url": "https://user:password@www.nintendo.com/tw/"},
                     {"official_source_url": "https://www.nintendo.com:8443/tw/"},
                     {"official_source_url": "https://www.igdb.com/games/order-of-the-sinking-star"}]
        for changes in mutations:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.update(document=nintendo_catalog(nintendo_game(releases=[{**release, **changes}])))

    def test_a_taiwan_store_day_is_reported_as_the_taiwan_official_update(self):
        product = "JP0005-PPSA23593_00-APPLICATION00000"
        igdb = audited_nintendo_release(platform="PS5")
        taiwan = {**igdb, "date": "2026-10-09", "region": "taiwan", "source": "official_registry",
                  "date_basis": "taiwan_official_calendar_day", "timezone_status": "taiwan_official_date",
                  "taiwan_release_confirmed": True, "official_source_name": "PlayStation Store 台灣",
                  "official_source_url": "https://store.playstation.com/zh-hant-tw/product/" + product,
                  "official_verified_at": "2026-10-04T02:00:00Z", "official_product_id": product,
                  "official_concept_id": None, "official_release_time_utc": "2026-10-08T16:00:00Z"}
        self.assertTrue(M.accepted_nintendo_release_source(taiwan))
        first = self.update(document=igdb_catalog(nintendo_game(releases=[igdb])))
        state = self.update(first, igdb_catalog(nintendo_game(releases=[taiwan]), at="2026-10-04T03:00:00Z"))
        [change] = [event for event in state["events"] if event["type"] == "release_date"]
        self.assertEqual((change["previous_date"], change["date"]), ("2026-10-08", "2026-10-09"))
        self.assertEqual(change["update_reason"], "taiwan_official")
        self.assertEqual(change["update_context"], {"basis": "taiwan_official_release", "sources": ["PlayStation Store 台灣"],
                                                    "catalog_at": "2026-10-04T03:00:00Z"})
        # A new game is still IGDB's addition, and an IGDB day stays IGDB's update.
        self.assertEqual(first["events"][0]["update_reason"], "igdb_update")
        later = self.update(state, igdb_catalog(nintendo_game(releases=[{**igdb, "date": "2026-10-10",
            "source_date": "2026-10-10", "timestamp_taipei_date": "2026-10-10",
            "source_timestamp": int(M.stamp("2026-10-10T00:00:00Z").timestamp())}]), at="2026-10-04T04:00:00Z"))
        self.assertEqual(later["events"][-1]["update_reason"], "igdb_update")
        # Platforms changing together are the Taiwan source's update only when every new day is its own.
        both = self.update(first, igdb_catalog(nintendo_game(releases=[taiwan, audited_nintendo_release("2026-10-09", platform="NS2")]),
                                               at="2026-10-04T03:00:00Z"))
        reasons = {tuple(event["platforms"]): event["update_reason"] for event in both["events"] if event["type"] != "added"}
        self.assertEqual(reasons, {("PS5",): "taiwan_official", ("NS2",): "igdb_update"})

    def test_hong_kong_nintendo_official_date_keeps_the_calendar_day_and_activity_identity(self):
        release = {**official_nintendo_release(), "region": "hong_kong", "taiwan_release_confirmed": False,
                   "date_basis": "hong_kong_official_calendar_day", "timezone_status": "hong_kong_official_date",
                   "official_source_name": "Nintendo 香港", "official_source_url": "https://www.nintendo.com/hk/schedule",
                   "official_verified_at": "2026-10-04T15:00:00Z"}
        first = self.update(document=nintendo_catalog(nintendo_game(releases=[release])))
        self.assertEqual(first["nintendo_records"]["igdb:1"]["release_dates"], {"NS2": "2026-10-09"})
        self.assertEqual(first["events"][0]["date"], "2026-10-09")
        self.assertEqual(first["events"][0]["game_id"], "igdb:1")
        for platform in ["NS", "NS2"]:
            for official_source_url in ["https://www.nintendo.com.hk/schedule/", "https://nintendo.com.hk/software/test/",
                                        "https://store.nintendo.com.hk/70010000000001", "https://www.nintendo.com/hk/schedule"]:
                self.assertTrue(M.accepted_nintendo_release_source({**release, "platform": platform,
                                                                   "official_source_url": official_source_url}))
        valid_time = {**release, "official_release_time_utc": "2026-10-08T18:00:00Z"}
        self.assertTrue(M.accepted_nintendo_release_source(valid_time))
        mutations = [{"platform": "PS5"}, {"region": "taiwan"}, {"region": "worldwide"},
                     {"taiwan_release_confirmed": True}, {"taiwan_release_confirmed": None},
                     {"official_source_name": ""}, {"official_verified_at": None},
                     {"official_verified_at": "2026-10-04T15:00:00"}, {"time_zone": "UTC"},
                     {"date_basis": "regional_calendar_day"}, {"source": "IGDB"},
                     {"official_release_time_utc": "2026-10-08T10:00:00Z"},
                     {"official_release_time_utc": "2026-10-08T18:00:00"},
                     {"source_timestamp": True}, {"source_timestamp": 1791493200}]
        invalid_urls = ["https://www.nintendo.com.hk/", "https://www.nintendo.com.hk/index.html",
                        "https://www.nintendo.com/hk/", "https://www.nintendo.com/hk/index.htm",
                        "https://www.nintendo.com/tw/schedule/", "https://www.nintendo.com/us/schedule/",
                        "https://www.nintendo.com.hk.evil.example/schedule/", "https://other.nintendo.com.hk/schedule/",
                        "http://www.nintendo.com.hk/schedule/", "https://user:pass@www.nintendo.com.hk/schedule/",
                        "https://www.nintendo.com.hk:8443/schedule/", "https://www.nintendo.com.hk/schedule/#game",
                        "https://www.nintendo.com.hk/schedule/?date=2026-10-09", "https://ec.nintendo.com/HK/game/",
                        "https://www.nintendo.com.hk:443/schedule/", "https://www.nintendo.com/hk/../tw/schedule",
                        "https://www.nintendo.com/hk/%2e%2e/tw/schedule", "https://www.nintendo.com/hk/%2e%2e%2fus/schedule",
                        "https://www.nintendo.com/hk/%5c../tw/schedule",
                        "https://store.playstation.com/zh-hant-hk/concept/10009999/"]
        for changes in [*mutations, *[{"official_source_url": url} for url in invalid_urls]]:
            with self.subTest(changes=changes):
                self.assertFalse(M.accepted_nintendo_release_source({**release, **changes}))

    def japan_release(self, **fields):
        """Nintendo Japan's day for NS2 (2026-12-05), replacing IGDB's 2026-10-08."""
        return {**audited_nintendo_release(), "date": "2026-10-09", "region": "japan", "source": "official_registry",
                "date_basis": "japan_official_calendar_day", "timezone_status": "japan_official_date",
                "official_source_name": "Nintendo 日本 eShop",
                "official_source_url": "https://store-jp.nintendo.com/item/software/D70010000101770",
                "official_verified_at": "2026-10-04T02:00:00Z", "official_product_id": None,
                "official_concept_id": None, "official_release_time_utc": None, **fields}

    def test_nintendo_japan_days_are_accepted_only_with_their_own_complete_proof(self):
        release = self.japan_release()
        for platform in ["NS", "NS2"]:
            for url in ["https://store-jp.nintendo.com/item/software/D70010000101770",
                        "https://www.nintendo.com/jp/schedule/"]:
                self.assertTrue(M.accepted_nintendo_release_source({**release, "platform": platform,
                                                                   "official_source_url": url}))
        mutations = [{"platform": "PS5"}, {"region": "taiwan"}, {"region": "hong_kong"},
                     {"taiwan_release_confirmed": True}, {"taiwan_release_confirmed": None},
                     {"official_source_name": ""}, {"official_verified_at": None},
                     {"official_verified_at": "2026-10-04T02:00:00"}, {"time_zone": "Asia/Tokyo"},
                     {"date_basis": "hong_kong_official_calendar_day"}, {"source": "IGDB"},
                     {"timezone_status": "hong_kong_official_date"},
                     {"official_release_time_utc": "2026-10-08T15:00:00Z"}, {"official_product_id": "70010000101770"},
                     {"official_concept_id": "10015979"}, {"source_timestamp": True}, {"source_timestamp": 1791493200}]
        invalid_urls = ["https://store-jp.nintendo.com/item/software/D70050000075707",
                        "https://store-jp.nintendo.com/item/software/D7001000010177",
                        "https://store-jp.nintendo.com/item/software/70010000101770",
                        "https://store-jp.nintendo.com/item/software/D70010000101770?x=1",
                        "https://store-jp.nintendo.com/item/software/D70010000101770#top",
                        "https://store-jp.nintendo.com:8443/item/software/D70010000101770",
                        "http://store-jp.nintendo.com/item/software/D70010000101770",
                        "https://user:pass@store-jp.nintendo.com/item/software/D70010000101770",
                        "https://store-jp.nintendo.com.evil.example/item/software/D70010000101770",
                        "https://www.nintendo.com/jp/", "https://www.nintendo.com/jp/schedule/index.html",
                        "https://www.nintendo.com/jp/../tw/schedule/", "https://www.nintendo.com/hk/schedule",
                        "https://www.nintendo.com/tw/schedule/", "https://ec.nintendo.com/JP/ja/titles/70010000101770"]
        for changes in [*mutations, *[{"official_source_url": url} for url in invalid_urls]]:
            with self.subTest(changes=changes):
                self.assertFalse(M.accepted_nintendo_release_source({**release, **changes}))

    def test_moving_to_nintendo_japans_day_is_not_news_but_its_later_changes_are_its_own(self):
        igdb = audited_nintendo_release()
        first = self.update(document=igdb_catalog(nintendo_game(releases=[igdb])))
        # IGDB's 10/08 becomes Nintendo Japan's 10/09: the version only has a better source.
        japan = self.japan_release()
        switched = self.update(first, igdb_catalog(nintendo_game(releases=[japan]), at="2026-10-04T03:00:00Z"))
        self.assertEqual([event["type"] for event in switched["events"]], ["added"])
        self.assertEqual(switched["nintendo_records"]["igdb:1"]["release_dates"], {"NS2": "2026-10-09"})
        # The same catalog again changes nothing.
        self.assertEqual(self.update(switched, igdb_catalog(nintendo_game(releases=[japan]), at="2026-10-04T03:00:00Z")),
                         switched)
        # Nintendo Japan then moves the day: that is news, and Nintendo Japan's.
        moved = self.update(switched, igdb_catalog(nintendo_game(releases=[{**japan, "date": "2026-10-15"}]),
                                                   at="2026-10-04T03:20:00Z"))
        [change] = [event for event in moved["events"] if event["type"] == "release_date"]
        self.assertEqual((change["previous_date"], change["date"]), ("2026-10-09", "2026-10-15"))
        self.assertEqual(change["update_reason"], "japan_official")
        self.assertEqual(change["update_context"], {"basis": "japan_official_release", "sources": ["Nintendo 日本 eShop"],
                                                    "catalog_at": "2026-10-04T03:20:00Z"})
        # Taiwan's day replacing Japan's is Taiwan's update.
        taiwan = {**official_nintendo_release(), "date": "2026-10-16"}
        confirmed = self.update(moved, igdb_catalog(nintendo_game(releases=[taiwan]), at="2026-10-04T03:40:00Z"))
        self.assertEqual(confirmed["events"][-1]["update_reason"], "taiwan_official")
        self.assertEqual((confirmed["events"][-1]["previous_date"], confirmed["events"][-1]["date"]),
                         ("2026-10-15", "2026-10-16"))
        # A Japan day for a version first seen with it is an ordinary first sighting.
        fresh = self.update(document=igdb_catalog(nintendo_game(releases=[japan])))
        self.assertEqual([event["type"] for event in fresh["events"]], ["added"])

    def test_first_public_snapshot_uses_source_time_and_namespaced_identity_without_steam_growth(self):
        first = self.update(document=nintendo_catalog(nintendo_game()))
        event = first["events"][0]
        self.assertEqual((event["source"], event["igdb_id"], event["game_id"]), ("nintendo", 1, "igdb:1"))
        self.assertEqual((event["type"], event["platforms"], event["date"]), ("added", ["NS2"], "2026-11-05"))
        self.assertEqual(event["at"], "2026-10-03T16:40:12Z")
        self.assertEqual(first["nintendo_records"]["igdb:1"]["first_seen_at"], event["at"])
        self.assertNotIn("appid", event)
        activity, growth = M.projections(first, date(2026, 10, 4))
        self.assertEqual(activity["events"], [event])
        self.assertEqual([row["appid"] for row in growth["games"]], [1])
        self.assertNotIn("history", first["nintendo_records"]["igdb:1"])

    def test_igdb_hypes_seeds_existing_catalog_and_keeps_one_snapshot_per_taipei_day(self):
        source = nintendo_catalog(nintendo_game())
        first = self.update(document=source)
        legacy = deepcopy(first)
        legacy.pop("nintendo_hypes_source_digest")
        legacy["nintendo_records"]["igdb:1"].pop("hypes_history")
        self.assertEqual(self.update(legacy, source), first)
        later = nintendo_catalog(nintendo_game(hypes=51), at="2026-10-04T02:00:00Z")
        current = self.update(first, later)
        self.assertEqual(current["nintendo_records"]["igdb:1"]["hypes_history"], [
            {"at": later["generated_at"], "hypes": 51, "releases": {"NS2": "2026-11-05"}},
        ])
        self.assertEqual(self.update(current, source), current)
        with self.assertRaises(ValueError):
            self.update(first, nintendo_catalog(nintendo_game(hypes=46)))

    def test_incomplete_other_platform_metadata_does_not_override_public_native_qualification(self):
        state = self.update(document=nintendo_catalog(nintendo_game(platform_data_complete=False)))
        self.assertEqual(state["events"][0]["platforms"], ["NS2"])

    def test_published_receipt_is_used_for_actual_addition_day_across_midnight(self):
        source = nintendo_catalog(nintendo_game(), at="2026-10-03T15:59:59Z")
        receipt = {"schema_version": 1, "complete": True, "status": "published",
                   "generated_at": source["generated_at"], "published_at": "2026-10-03T16:00:03Z"}
        first = self.update(document=source, nintendo_receipt=receipt)
        self.assertEqual(first["events"][0]["at"], receipt["published_at"])
        self.assertEqual(first["nintendo_source_at"], source["generated_at"])
        self.assertEqual(M.stamp(first["events"][0]["at"]).astimezone(M.TAIPEI).date(), date(2026, 10, 4))

    def test_invalid_or_mismatched_receipts_never_override_source_time(self):
        source = nintendo_catalog(nintendo_game())
        good = {"schema_version": 1, "complete": True, "status": "published",
                "generated_at": source["generated_at"], "published_at": "2026-10-03T16:40:19Z"}
        for fields in [{"schema_version": True}, {"schema_version": 2}, {"complete": False},
                       {"status": "complete"}, {"generated_at": "2026-10-03T16:40:13Z"},
                       {"published_at": "2026-10-03T16:40:11Z"}, {"published_at": "2026-10-04T05:00:00Z"},
                       {"published_at": "2026-10-04T04:00:00"}, {"published_at": None}]:
            with self.subTest(fields=fields):
                state = self.update(document=source, nintendo_receipt={**good, **fields})
                self.assertEqual(state["events"][0]["at"], source["generated_at"])

    def test_durable_database_receipt_sets_activity_time_across_midnight(self):
        source = nintendo_catalog(nintendo_game(), at="2026-10-03T15:59:59Z")
        receipt = {"schema_version": 1, "complete": True, "status": "persisted",
                   "storage_backend": "turso", "state_persisted": True, "run_id": "37105223144",
                   "target_slot": "2026-10-03T00:30:00Z", "source": source["source"],
                   "generated_at": source["generated_at"], "committed_at": "2026-10-03T16:00:03Z"}
        state = self.update(document=source, nintendo_receipt=receipt)
        self.assertEqual(state["events"][0]["at"], receipt["committed_at"])
        self.assertEqual(state["nintendo_source_at"], source["generated_at"])
        self.assertEqual(M.stamp(state["events"][0]["at"]).astimezone(M.TAIPEI).date(), date(2026, 10, 4))
        self.assertNotIn("published_at", receipt)
        self.assertEqual(state, self.update(state, source, nintendo_receipt=receipt))

    def test_unverified_database_receipts_cannot_change_activity_time(self):
        source = nintendo_catalog(nintendo_game())
        receipt = {"schema_version": 1, "complete": True, "status": "persisted",
                   "storage_backend": "turso", "state_persisted": True, "run_id": "37105223144",
                   "target_slot": "2026-10-03T00:30:00Z", "source": source["source"],
                   "generated_at": source["generated_at"], "committed_at": "2026-10-03T16:40:19Z"}
        for changes in [{"schema_version": True}, {"complete": False}, {"storage_backend": "git"},
                        {"state_persisted": "true"}, {"state_persisted": False}, {"run_id": None},
                        {"run_id": 37105223144}, {"run_id": ""}, {"run_id": "manual"},
                        {"source": None}, {"source": {**source["source"], "provider": "other"}},
                        {"source": {**source["source"], "complete": False}},
                        {"source": {**source["source"], "platform_ids_verified": [130, 508, 508]}},
                        {"source": {**source["source"], "platform_ids_verified": [130, 508, 169]}},
                        {"target_slot": None}, {"target_slot": "2026-10-03T16:40:13Z"},
                        {"generated_at": "2026-10-03T16:40:13Z"}, {"committed_at": None},
                        {"committed_at": "2026-10-03T16:40:11Z"}, {"committed_at": "2026-10-04T04:00:01Z"},
                        {"committed_at": "2026-10-03T16:40:19"}, {"committed_at": "2026-10-04T00:40:19+08:00"},
                        {"target_slot": "2026-09-31T00:30:00Z"}]:
            with self.subTest(changes=changes):
                state = self.update(document=source, nintendo_receipt={**receipt, **changes})
                self.assertEqual(state["events"][0]["at"], source["generated_at"])

    def test_dual_platform_same_date_is_one_event_and_distinct_dates_are_separate(self):
        first = self.update(document=nintendo_catalog(nintendo_game(releases={"NS2": "2026-11-05", "NS": "2026-11-05"})))
        self.assertEqual(len(first["events"]), 1)
        self.assertEqual(first["events"][0]["platforms"], ["NS", "NS2"])
        split = self.update(document=nintendo_catalog(nintendo_game(releases={"NS": "2026-11-05", "NS2": "2026-11-06"})))
        self.assertEqual([(row["date"], row["platforms"]) for row in split["events"]],
                         [("2026-11-05", ["NS"]), ("2026-11-06", ["NS2"])])

    def test_real_platform_addition_and_existing_platform_date_change_are_separate(self):
        first = self.update(document=nintendo_catalog(nintendo_game(releases={"NS": "2026-11-05"})))
        second = self.update(first, nintendo_catalog(nintendo_game(releases={"NS": "2026-11-06", "NS2": "2026-11-07"}),
                                                   at="2026-10-04T02:21:00Z"))
        changes = second["events"][1:]
        self.assertEqual([(row["type"], row["platforms"]) for row in changes],
                         [("release_date", ["NS"]), ("platform_added", ["NS2"])])
        self.assertEqual(changes[0]["previous_date"], "2026-11-05")
        self.assertNotIn("previous_date", changes[1])
        self.assertTrue(all(row["at"] == "2026-10-04T02:21:00Z" for row in changes))
        self.assertEqual(second, self.update(second, nintendo_catalog(nintendo_game(releases={"NS": "2026-11-06", "NS2": "2026-11-07"}),
                                                                      at="2026-10-04T02:21:00Z")))

    def test_same_date_changes_group_only_when_previous_dates_also_match(self):
        first = self.update(document=nintendo_catalog(nintendo_game(releases={"NS": "2026-11-05", "NS2": "2026-11-05"})))
        changed = self.update(first, nintendo_catalog(nintendo_game(releases={"NS": "2026-11-07", "NS2": "2026-11-07"}),
                                                    at="2026-10-04T02:00:00Z"))
        self.assertEqual(len(changed["events"]), 2)
        self.assertEqual(changed["events"][-1]["platforms"], ["NS", "NS2"])
        self.assertEqual(changed["events"][-1]["previous_date"], "2026-11-05")
        separate = self.update(document=nintendo_catalog(nintendo_game(releases={"NS": "2026-11-05", "NS2": "2026-11-06"})))
        changed = self.update(separate, nintendo_catalog(nintendo_game(releases={"NS": "2026-11-07", "NS2": "2026-11-07"}),
                                                       at="2026-10-04T02:00:00Z"))
        self.assertEqual([row["previous_date"] for row in changed["events"][-2:]], ["2026-11-05", "2026-11-06"])

    def test_missing_optional_catalog_preserves_state_and_repoll_never_invents_events(self):
        document = nintendo_catalog(nintendo_game())
        first = self.update(document=document)
        self.assertEqual(first, self.update(first, document))
        self.assertEqual(first, self.update(first))
        later = self.update(first, nintendo_catalog(nintendo_game(), at="2026-10-04T03:00:00Z"))
        self.assertEqual(later["events"], first["events"])

    def test_name_only_localization_updates_existing_activity_without_new_events_or_steam_measurements(self):
        english = nintendo_game(26602, display_name="Metaphor: ReFantazio")
        first = M.update(None, catalog(game()), observed_at="2026-10-04T01:00:00Z",
                         nintendo_catalog=nintendo_catalog(english))
        first = M.update(first, catalog(game(), game(2)), observed_at="2026-10-04T02:00:00Z")
        before = deepcopy(first)
        localized = nintendo_game(26602, display_name="暗喻幻想：ReFantazio",
                                  name_zh_tw="暗喻幻想：ReFantazio", name_en="Metaphor: ReFantazio")
        document = nintendo_catalog(localized, at="2026-10-04T03:00:00Z")
        changed = M.update(first, catalog(game(), game(2)), observed_at=self.NOW,
                           nintendo_catalog=document)

        self.assertEqual(first, before)
        self.assertEqual(changed["records"], first["records"])
        self.assertEqual(changed["events"], first["events"])
        record = changed["nintendo_records"]["igdb:26602"]
        self.assertEqual(record["name"], "暗喻幻想：ReFantazio")
        self.assertEqual(record["first_seen_at"], first["nintendo_records"]["igdb:26602"]["first_seen_at"])
        self.assertEqual(record["release_dates"], first["nintendo_records"]["igdb:26602"]["release_dates"])
        activity, growth = M.projections(changed, date(2026, 10, 4))
        event = next(row for row in activity["events"] if row.get("source") == "nintendo")
        original = next(row for row in first["events"] if row.get("source") == "nintendo")
        self.assertEqual(event, {**original, "name": "暗喻幻想：ReFantazio"})
        self.assertEqual(growth["games"], M.projections(first, date(2026, 10, 4))[1]["games"])
        self.assertEqual(changed, M.update(changed, catalog(game(), game(2)),
                                          observed_at="2026-10-04T05:00:00Z", nintendo_catalog=document))

    def test_removed_and_requalified_games_do_not_repeat_addition(self):
        first = self.update(document=nintendo_catalog(nintendo_game()))
        absent = self.update(first, nintendo_catalog(at="2026-10-04T02:00:00Z"))
        self.assertFalse(absent["nintendo_records"]["igdb:1"]["active"])
        self.assertEqual(M.projections(absent, date(2026, 10, 4))[0]["events"], [])
        returned = self.update(absent, nintendo_catalog(nintendo_game(), at="2026-10-04T03:00:00Z"))
        self.assertEqual(returned["events"], first["events"])
        self.assertEqual(returned["nintendo_records"]["igdb:1"]["first_seen_at"], first["events"][0]["at"])

    def test_removed_and_restored_platform_is_not_a_second_platform_addition(self):
        first = self.update(document=nintendo_catalog(nintendo_game(releases={"NS": "2026-11-05", "NS2": "2026-11-05"})))
        one = self.update(first, nintendo_catalog(nintendo_game(releases={"NS": "2026-11-05"}), at="2026-10-04T02:00:00Z"))
        restored = self.update(one, nintendo_catalog(nintendo_game(releases={"NS": "2026-11-05", "NS2": "2026-11-05"}),
                                                   at="2026-10-04T03:00:00Z"))
        self.assertEqual(restored["events"], first["events"])

    def test_stale_source_does_not_undo_additions_and_conflicting_same_timestamp_is_rejected(self):
        old = nintendo_catalog(nintendo_game())
        latest = nintendo_catalog(nintendo_game(), nintendo_game(2), at="2026-10-04T03:00:00Z")
        first = self.update(document=latest)
        self.assertEqual(first, self.update(first, old))
        with self.assertRaises(ValueError):
            self.update(first, nintendo_catalog(nintendo_game(), at="2026-10-04T03:00:00Z"))

    def test_invalid_envelope_or_source_timestamp_does_not_mutate_previous(self):
        source = nintendo_catalog(nintendo_game())
        first = self.update(document=source)
        bad = [{"schema_version": True}, {"schema_version": 2}, {"games": None},
               {"generated_at": None}, {"generated_at": "2026-10-03T16:40:12"},
               {"generated_at": "2026-10-04T05:00:00Z"},
               {"source": {**source["source"], "complete": False}},
               {"source": {**source["source"], "provider": "manual"}},
               {"source": {**source["source"], "hypes_threshold": 20}},
               {"source": {**source["source"], "hypes_threshold": 30.0}},
               {"source": {**source["source"], "platform_ids_verified": [84, 508]}},
               {"window": {**source["window"], "end_inclusive": True}},
               {"window": {**source["window"], "time_zone": "UTC"}},
               {"window": {**source["window"], "start": "2026-10-05"}}]
        for fields in bad:
            with self.subTest(fields=fields):
                before = deepcopy(first)
                with self.assertRaises(ValueError):
                    self.update(first, {**source, **fields})
                self.assertEqual(first, before)

    def test_unqualified_rows_dates_and_duplicate_or_colliding_identities_are_rejected(self):
        valid = nintendo_game()
        fields = [{"igdb_id": True}, {"igdb_id": 0}, {"igdb_id": "1"}, {"id": "1"},
                  {"hypes": True}, {"hypes": 29}, {"hypes": "45"}, {"hypes": None},
                  {"hypes_status": "unknown"}, {"popularity_status": "observe"},
                  {"calendar_eligible": False}, {"sexual_content_screened": False},
                  {"game_type": "dlc"}, {"platforms": []},
                  {"platforms": [{"code": "NS2", "id": 130}]},
                  {"platforms": [{"code": "NS2", "id": 508.0}]},
                  {"platforms": [{"code": "PC", "id": 6}]}, {"releases": []}]
        for changes in fields:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.update(document=nintendo_catalog({**valid, **changes}))
        for changes in [{"date": "2026-02-30"}, {"date": "2026-10-03"}, {"date": "2027-10-04"},
                        {"date": "2026-11"}, {"precision": "month"}, {"source": "manual"}, {"platform": "NS"}]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.update(document=nintendo_catalog({**valid, "releases": [{**valid["releases"][0], **changes}]}))
        for document in [nintendo_catalog(valid, valid), nintendo_catalog({**valid, "platforms": valid["platforms"] * 2}),
                         nintendo_catalog({**valid, "releases": valid["releases"] * 2})]:
            with self.assertRaises(ValueError):
                self.update(document=document)

    def test_released_console_games_stay_accepted_without_new_events(self):
        # The IGDB publisher keeps releases from its first public calendar after release.
        first = self.update(document=nintendo_catalog(nintendo_game()))
        later_at, observed = "2026-11-19T00:31:24Z", "2026-11-19T04:00:00Z"
        later = M.update(first, catalog(game()), observed_at=observed,
                         nintendo_catalog=nintendo_catalog(nintendo_game(), at=later_at))
        self.assertEqual(later["nintendo_records"]["igdb:1"]["current_releases"], {"NS2": "2026-11-05"})
        self.assertTrue(later["nintendo_records"]["igdb:1"]["active"])
        self.assertEqual([event for event in later["events"]
                          if event.get("source") == "nintendo" and event["at"] >= later_at], [])
        for release in ("2026-10-03", "2027-11-19"):
            with self.subTest(release=release), self.assertRaises(ValueError):
                M.update(first, catalog(game()), observed_at=observed, nintendo_catalog=nintendo_catalog(
                    nintendo_game(releases={"NS2": release}), at=later_at))

    def test_ns_games_ranked_by_igdb_popscore_are_accepted_without_hypes(self):
        popscore = {"popularity_basis": "igdb_popscore", "popscore": {"visits": 0.001, "want_to_play": 0.002, "top_percent": 8}}
        quiet = nintendo_game(2, hypes=None, hypes_status="missing", popularity_status="unknown", **popscore)
        low = nintendo_game(3, hypes=12, popularity_status="below_threshold", **popscore)
        state = self.update(document=nintendo_catalog(nintendo_game(), quiet, low))
        self.assertEqual({key: row["active"] for key, row in state["nintendo_records"].items()},
                         {"igdb:1": True, "igdb:2": True, "igdb:3": True})
        self.assertEqual(state["nintendo_records"]["igdb:2"]["hypes_history"][-1]["hypes"], None)
        ps5 = nintendo_game(4, releases={"PS5": "2026-11-05"}, hypes=12, popularity_status="below_threshold", **popscore)
        for row in (ps5, {**low, "popularity_basis": None}, {**low, "popularity_status": "observe"},
                    {**quiet, "hypes_status": "available"}, {**low, "hypes": True}):
            with self.subTest(row=row), self.assertRaises(ValueError):
                self.update(document=igdb_catalog(row))

    def test_games_listed_at_the_owners_request_are_accepted_whatever_their_interest_type_or_day(self):
        # 2026-12-08: the IGDB backend lists the games the owner asked for (REQUESTED_GAMES)
        # and says so (listed_on_request): any interest or game type, a day after the
        # window, or only a version out before the calendar (The Witcher 3 Remastered).
        request = {"listed_on_request": True, "popularity_basis": "owner_request"}
        quiet = nintendo_game(2, releases={"PS5": "2026-11-05"}, hypes=None, hypes_status="missing",
                              popularity_status="unknown", **request)
        later = nintendo_game(3, releases={"PS5": "2028-01-20"}, hypes=6, popularity_status="below_threshold", **request)
        earlier = {**nintendo_game(4, releases={"NS2": "2026-11-05"}), "releases": [], "game_type": "update",
                   "hypes": 20, "popularity_status": "observe", "popularity_basis": "igdb_popscore",
                   "listed_on_request": True,
                   "earlier_releases": [{"platform": "NS2", "date": "2026-09-29", "precision": "day"}]}
        state = self.update(document=igdb_catalog(nintendo_game(), quiet, later, earlier))
        records = state["nintendo_records"]
        self.assertEqual({key: row["active"] for key, row in records.items()},
                         {"igdb:1": True, "igdb:2": True, "igdb:3": True, "igdb:4": True})
        self.assertEqual([records[key]["current_releases"] for key in ("igdb:2", "igdb:3", "igdb:4")],
                         [{"PS5": "2026-11-05"}, {"PS5": "2028-01-20"}, {}])
        self.assertEqual(sorted(event["game_id"] for event in state["events"] if event.get("source") == "nintendo"),
                         ["igdb:1", "igdb:2", "igdb:3"])
        unmarked = {key: value for key, value in quiet.items() if key != "listed_on_request"}
        for row in (unmarked, {**quiet, "listed_on_request": "yes"}, {**later, "popularity_status": "observe"},
                    {**later, "listed_on_request": False}, {**earlier, "earlier_releases": []},
                    {**earlier, "listed_on_request": False}, {**earlier, "game_type": ""}):
            with self.subTest(row=row), self.assertRaises(ValueError):
                self.update(document=igdb_catalog(row))

    def test_bounded_history_and_projection_age_use_real_instants_not_string_sorting(self):
        state = self.update(document=nintendo_catalog(nintendo_game()))
        steam = {"id": "steam-later", "appid": 1, "type": "added", "name": "Test", "date": "2026-11-05", "at": "2026-10-04T02:00:00Z"}
        nintendo = {**state["events"][0], "id": "nintendo-earlier", "at": "2026-10-04T09:00:00+08:00"}
        state["events"] = [steam, nintendo]
        self.assertEqual([row["id"] for row in M.projections(state, date(2026, 10, 4))[0]["events"]],
                         ["steam-later", "nintendo-earlier"])
        merged = self.update(state)
        self.assertEqual([row["id"] for row in merged["events"]], ["nintendo-earlier", "steam-later"])
        activity, _ = M.projections(merged, date(2026, 10, 4))
        self.assertEqual([row["id"] for row in activity["events"]], ["steam-later", "nintendo-earlier"])
        self.assertEqual(merged["events"][0]["at"], "2026-10-04T09:00:00+08:00")
        self.assertEqual(M.projections(merged, date(2026, 10, 3))[0]["events"], [])
        self.assertEqual(len(M.projections(merged, date(2026, 10, 18))[0]["events"]), 2)
        self.assertEqual(M.projections(merged, date(2026, 10, 19))[0]["events"], [])

    def test_activity_lists_every_event_of_its_days_however_many_one_day_brings(self):
        # 2026-11-19 listed 142 games at once. The page promises 14 days: such a day
        # must not push the days before it out, neither of the list nor of the state.
        state = self.update()
        event = {"appid": 1, "type": "added", "name": "Test", "date": "2026-11-05"}
        first_day = [{**event, "id": "first-day", "at": "2026-09-20T00:00:00+08:00"}]
        before = [{**event, "id": f"before-{index}", "at": f"2026-09-0{index}T02:00:00Z"} for index in range(1, 4)]
        busy = [{**event, "id": f"busy-{index:03}", "at": "2026-10-03T02:00:00Z"} for index in range(300)]

        def later(events):  # The last minute of 10/4 in Taiwan
            return M.update({**state, "events": events}, catalog(game()), observed_at="2026-10-04T15:59:00Z")

        merged = later(before + first_day + busy)
        self.assertEqual(len(merged["events"]), 301)
        self.assertEqual(merged["events"][0]["id"], "first-day")
        listed = M.projections(merged, date(2026, 10, 4))[0]["events"]
        self.assertEqual((len(listed), listed[-1]["id"]), (301, "first-day"))
        self.assertEqual(len(M.projections(merged, date(2026, 10, 5))[0]["events"]), 300)
        # On quiet days the newest 250 stay, older than the list shows or not.
        quiet = later(before + first_day + busy[:247])
        self.assertEqual([row["id"] for row in quiet["events"][:3]], ["before-2", "before-3", "first-day"])
        self.assertEqual(len(quiet["events"]), 250)

    def test_ps5_addition_preserves_nintendo_first_seen_history_and_does_not_repeat_old_events(self):
        original = nintendo_game(381222, releases={"NS2": "2026-11-05"}, display_name="跨平台遊戲")
        first = self.update(document=nintendo_catalog(original))
        updated = nintendo_game(381222, releases={"NS2": "2026-11-05", "PS5": "2026-12-12"},
                                display_name="跨平台遊戲")
        document = igdb_catalog(updated, nintendo_game(42, releases={"PS5": "2026-12-01"}),
                                at="2026-10-04T03:00:00Z")
        receipt = {"schema_version": 1, "complete": True, "status": "published",
                   "generated_at": document["generated_at"], "published_at": "2026-10-04T03:01:00Z"}
        state = self.update(first, document, nintendo_receipt=receipt)
        self.assertEqual(state["events"][:1], first["events"])
        self.assertEqual([(event["game_id"], event["type"], event["platforms"])
                          for event in state["events"][1:]],
                         [("igdb:381222", "platform_added", ["PS5"]), ("igdb:42", "added", ["PS5"])])
        self.assertEqual(state["nintendo_records"]["igdb:381222"]["first_seen_at"],
                         first["nintendo_records"]["igdb:381222"]["first_seen_at"])
        self.assertTrue(state["nintendo_records"]["igdb:381222"]["active"])
        self.assertEqual(state["events"][-1]["at"], receipt["published_at"])
        self.assertEqual(state, self.update(state, document, nintendo_receipt=receipt))
        activity, growth = M.projections(state, date(2026, 10, 4))
        self.assertEqual(len(activity["events"]), 3)
        self.assertEqual(growth["games"], M.projections(first, date(2026, 10, 4))[1]["games"])

    def test_ps5_native_platform_requires_verified_source_identity_and_existing_qualification_rules(self):
        ps5 = nintendo_game(42, releases={"PS5": "2026-12-01"})
        with self.assertRaises(ValueError):
            self.update(document=nintendo_catalog(ps5))
        self.assertEqual(self.update(document=igdb_catalog(ps5))["events"][0]["platforms"], ["PS5"])
        for values in [[167, 130, 508], [130, 508, 167]]:
            document = igdb_catalog(ps5)
            document["source"]["platform_ids_verified"] = values
            self.assertEqual(self.update(document=document)["events"][0]["platforms"], ["PS5"])
        for values in [[130, 167, 167], [130, 508, "167"], [130, 508, 167.0], [130, 508, 169]]:
            document = igdb_catalog(ps5)
            document["source"]["platform_ids_verified"] = values
            with self.subTest(values=values), self.assertRaises(ValueError):
                self.update(document=document)
        for changes in [{"hypes": 29}, {"sexual_content_screened": False},
                        {"calendar_eligible": False}, {"game_type": "dlc"},
                        {"platforms": [{"code": "PS5", "id": 130}]},
                        {"platforms": [{"code": "PS5", "id": 167.0}]},
                        {"releases": [{**ps5["releases"][0], "date": "2027-10-04"}]},
                        {"releases": [{**ps5["releases"][0], "precision": "month"}]}]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.update(document=igdb_catalog({**ps5, **changes}))

    def test_ps5_taiwan_official_date_proof_is_platform_scoped_and_malformed_urls_are_rejected(self):
        release = {**official_nintendo_release(), "platform": "PS5", "official_source_name": "PlayStation 台灣",
                   "official_source_url": "https://store.playstation.com/zh-hant-tw/concept/1001",
                   "official_product_id": None, "official_concept_id": "1001",
                   "official_release_time_utc": "2026-10-08T18:00:00Z",
                   "official_verified_at": "2026-10-04T02:00:00Z"}
        for url in [release["official_source_url"], "https://www.playstation.com/zh-hant-tw/games/game/"]:
            self.update(document=igdb_catalog(nintendo_game(releases=[{**release, "official_source_url": url}])))
        for url in ["https://www.nintendo.com/tw/schedule/", "https://playstation.com.evil.example/",
                    "https://user:password@store.playstation.com/zh-hant-tw/",
                    "https://store.playstation.com:8443/zh-hant-tw/", "https://store.playstation.com:bad/",
                    "https://store.playstation.com/zh-hant-hk/concept/1001",
                    "https://www.playstation.com/en-us/games/game/", "https://blog.playstation.com/2026/10/04/game/",
                    "https://www.playstation.com/zh-hant-tw/", "https://store.playstation.com/zh-hant-tw/concept/1001?x=1",
                    "javascript:alert(1)", "http://www.playstation.com/zh-hant-tw/"]:
            with self.subTest(url=url), self.assertRaises(ValueError):
                self.update(document=igdb_catalog(nintendo_game(releases=[{**release, "official_source_url": url}])))
        with self.assertRaises(ValueError):
            self.update(document=igdb_catalog(nintendo_game(releases=[{**release, "platform": "NS2"}])))
        for changes in [{"official_concept_id": "1002"}, {"official_concept_id": None}, {"official_product_id": "1001"},
                        {"official_release_time_utc": None}, {"official_release_time_utc": "2026-10-08T15:00:00Z"},
                        {"official_release_time_utc": "2026-10-08T18:00:00"},
                        {"official_verified_at": None}, {"official_verified_at": "2026-10-04T02:00:00"},
                        {"official_source_name": ""}]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.update(document=igdb_catalog(nintendo_game(releases=[{**release, **changes}])))
        with self.assertRaises(ValueError):
            self.update(document=igdb_catalog(nintendo_game(releases=[{
                "platform": "PS5", "date": "2026-12-01", "precision": "day", "source": "IGDB"}])))


class ActivityOriginTests(unittest.TestCase):
    def baseline(self):
        return M.update(None, catalog(game()), observed_at="2026-09-27T00:00:00Z")

    def test_daily_search_receipt_describes_the_actual_change_and_is_frozen(self):
        row = game(3)
        ledger = {"schema_version": 1, "events": [{
            "appid": 3, "type": "added", "date": row["release_start"],
            "update_reason": "steam_daily_search", "at": "2026-09-28T00:00:00Z"}]}
        state = M.update(self.baseline(), catalog(game(), row), observed_at="2026-09-28T01:00:00Z",
                         origin_ledger=ledger)
        event = state["events"][0]
        self.assertEqual(event["update_reason"], "steam_daily_search")
        self.assertEqual(event["update_context"]["basis"], "publication_receipt")
        # The publication time, not this later run, is when the game was added.
        self.assertEqual(event["at"], "2026-09-28T00:00:00Z")
        again = M.update(state, catalog(game(), row), observed_at="2026-09-28T02:00:00Z",
                         origin_ledger={"schema_version": 1, "events": [{**ledger["events"][0],
                             "update_reason": "steam_catalog_sync", "at": "2026-09-28T01:30:00Z"}]})
        self.assertEqual(again, state)

    def test_receipt_time_dates_events_from_an_hourly_run_and_keeps_their_order(self):
        early, late = game(3), game(4)
        changed = {**early, "release_start": "2026-10-20", "release_end": "2026-10-20",
                   "release_time_utc": "2026-10-19T16:00:00Z", "release_timestamp_taipei_date": "2026-10-20"}
        ledger = {"schema_version": 1, "events": [
            {"appid": 4, "type": "added", "date": late["release_start"],
             "update_reason": "twitch_rankings", "at": "2026-09-28T00:40:00+00:00"},
            {"appid": 3, "type": "added", "date": early["release_start"],
             "update_reason": "steam_daily_search", "at": "2026-09-28T00:05:00+00:00"},
            {"appid": 3, "type": "release_date", "date": "2026-10-20", "previous_date": early["release_start"],
             "update_reason": "steam_metadata_refresh", "at": "2026-09-28T01:10:00+00:00"},
            # A receipt from after this run (clock skew beyond five minutes) is not evidence.
            {"appid": 5, "type": "added", "date": game(5)["release_start"],
             "update_reason": "twitch_rankings", "at": "2026-09-28T01:30:00+00:00"}]}
        state = M.update(self.baseline(), catalog(game(), early, late, game(5)), observed_at="2026-09-28T01:00:00Z",
                         origin_ledger=ledger)
        self.assertEqual([(event["appid"], event["at"]) for event in state["events"]],
                         [(3, "2026-09-28T00:05:00Z"), (4, "2026-09-28T00:40:00Z"), (5, "2026-09-28T01:00:00Z")])
        self.assertEqual(state["events"][2]["update_reason"], "legacy_unrecorded")
        later = M.update(state, catalog(game(), changed, late, game(5)), observed_at="2026-09-28T02:00:00Z",
                         origin_ledger=ledger)
        self.assertEqual((later["events"][-1]["type"], later["events"][-1]["at"]),
                         ("release_date", "2026-09-28T01:10:00Z"))
        self.assertEqual(later["events"][:3], state["events"])

    def test_receipt_after_the_run_never_moves_an_event_later(self):
        row = game(3)
        ledger = {"schema_version": 1, "events": [{"appid": 3, "type": "added", "date": row["release_start"],
                  "update_reason": "steam_daily_search", "at": "2026-09-28T01:03:00Z"}]}
        state = M.update(self.baseline(), catalog(game(), row), observed_at="2026-09-28T01:00:00Z",
                         origin_ledger=ledger)
        self.assertEqual((state["events"][0]["update_reason"], state["events"][0]["at"]),
                         ("steam_daily_search", "2026-09-28T01:00:00Z"))

    def test_twitch_added_event_remains_twitch_after_a_later_steam_date_update(self):
        row = twitch_game()
        state = M.update(self.baseline(), catalog(game(), row), observed_at="2026-09-28T01:00:00Z")
        self.assertEqual(state["events"][0]["update_reason"], "twitch_rankings")
        changed = {**row, "release_start": "2026-09-02", "release_end": "2026-09-02",
                   "release_time_utc": "2026-09-01T17:00:00Z", "release_timestamp_taipei_date": "2026-09-02"}
        later = M.update(state, catalog(game(), changed), observed_at="2026-09-29T01:00:00Z")
        self.assertEqual([event["update_reason"] for event in later["events"]],
                         ["twitch_rankings", "steam_metadata_refresh"])
        self.assertEqual(later["events"][0], state["events"][0])

    def test_historical_addition_can_recover_twitch_but_future_admission_is_not_evidence(self):
        row = twitch_game()
        state = M.update(self.baseline(), catalog(game(), row), observed_at="2026-09-28T01:00:00Z")
        original_id = state["events"][0]["id"]
        state["events"][0].pop("update_reason")
        state["events"][0].pop("update_context")
        repaired = M.update(state, catalog(game(), row), observed_at="2026-09-29T01:00:00Z")
        self.assertEqual(repaired["events"][0]["id"], original_id)
        self.assertEqual(repaired["events"][0]["update_reason"], "twitch_rankings")
        later_admission = {**row, "twitch_admission": {**row["twitch_admission"],
                            "checked_at": "2026-09-29T00:00:00Z"}}
        not_evidenced = M.update(state, catalog(game(), later_admission), observed_at="2026-09-29T01:00:00Z")
        self.assertEqual(not_evidenced["events"][0]["update_reason"], "legacy_unrecorded")

    def test_missing_daily_search_evidence_and_malformed_or_future_receipts_do_not_invent_causes(self):
        row = game(3)
        for ledger in [None, {"schema_version": 2, "events": []},
                {"schema_version": 1, "events": [{"appid": 3, "type": "added", "date": row["release_start"],
                    "update_reason": "steam_daily_search", "at": "2026-09-29T00:00:00Z"}]},
                {"schema_version": 1, "events": [{"appid": 3, "type": "added", "date": row["release_start"],
                    "update_reason": "unknown", "at": "2026-09-27T00:00:00Z"}]}]:
            state = M.update(self.baseline(), catalog(game(), row), observed_at="2026-09-28T01:00:00Z",
                             origin_ledger=ledger)
            self.assertEqual(state["events"][0]["update_reason"], "legacy_unrecorded")

    def test_igdb_console_flow_keeps_its_reason_even_when_the_job_uses_twitch_credentials(self):
        state = M.update(self.baseline(), catalog(game()), observed_at="2026-10-04T00:00:00Z",
                         nintendo_catalog=nintendo_catalog(nintendo_game()))
        event = state["events"][0]
        self.assertEqual(event["source"], "nintendo")
        self.assertEqual(event["update_reason"], "igdb_update")
        self.assertEqual(event["update_context"]["catalog_at"], "2026-10-03T16:40:12Z")


if __name__ == "__main__":
    unittest.main()
