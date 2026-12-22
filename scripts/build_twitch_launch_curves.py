"""Summarize the first seven days of each launch and fit the week-later forecast.

A launch is a release, an Early Access start, or an Early Access game's full
release (the last two are separate launches). Its days are counted every 24
hours from where it starts, which the site's own code says
(src/features/twitch/launch-model.js, run by scripts/launch_starts.mjs), so the
pages, the monthly review and these samples cannot disagree.

The forecast keeps, for every launch whose days 7-9 (hours 144-216 after the
start) ended before today (00:00 Taiwan time), the ratio of those days' median
to the median of its first 24 and 48 hours, so it is refitted once a day as
launches complete their first week. ``later`` does the same for days 13-15
(hours 288-360), about two weeks on: in the 2026-11-30 backtest it ranked the
launches about as well as days 7-9 but missed by more, so the site shows its
chances first. A launch whose first 24 hours reached FORECAST_THIRD_DAY_FLOOR
gets a third ratio, to its third day alone (hours 48-72): by then the level it
settles at shows, and on the launches up to 2026-12-22 that ratio missed days
7-9 by a median 1.5 times against 2.3 for the first 48 hours (48 launches),
with a range half as wide. Smaller launches' single days are too noisy for it
and keep the first 48 hours. Each launch is compared with the past
launches closest to it in size (the median of those same first hours): the
closer half, at least 40. Small launches can lose every viewer by days 7-9,
big ones never did, so a big launch no longer inherits a small one's drop to
zero. The site picks them the same way (src/features/twitch/launch-model.js);
both are checked against tests/fixtures/launch-forecast-cases.json. The
backtest beside it predicts each of those launches only from the launches that
had completed by its own 24th, 48th or 72nd hour.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import json
import math
from pathlib import Path
from statistics import median
import subprocess

try:
    from scripts.build_radar_insights import stamp, write
except ModuleNotFoundError:
    from build_radar_insights import stamp, write


TAIPEI = timezone(timedelta(hours=8))
HOUR = 3600
DAY = 24 * HOUR
DAYS = 7
MIN_HOURS = 12
CHINESE_HOT_VIEWERS = 100
CHINESE_HOT_HOURS = 4
CHINESE_INDEPENDENT_SOURCE = "helix_language_filter"
GENRES = {
    "Action": "動作", "Adventure": "冒險", "RPG": "角色扮演", "Strategy": "策略",
    "Simulation": "模擬", "Casual": "休閒", "Racing": "競速", "Sports": "運動",
    "Massively Multiplayer": "大型多人連線",
}
START_DAYS = 14                # a launch's days start at most this long before it
FORECAST_FLOOR = 50            # first 24 hours below this are not forecast
FORECAST_CHECKPOINTS = (24, 48, 72)
# The third day alone is the base only for a first day of this size (the site's
# LAUNCH_RULES.firstDay, src/features/twitch/launch-model.js: change both together).
FORECAST_THIRD_DAY_FLOOR = 300
FORECAST_TARGET = (144, 216)   # days 7-9 (1-based) after the start
FORECAST_LATER = (288, 360)    # days 13-15: about two weeks on
FORECAST_TARGET_HOURS = 36     # observed hours needed in the target days
FORECAST_MIN_LAUNCHES = 20
FORECAST_SHARE = 0.5           # compared with the closer half of past launches by size,
FORECAST_NEIGHBOURS = 40       # and at least this many (all of them while there are fewer)
THRESHOLDS = (100, 1000, 3000)


def iso(instant):
    return datetime.fromtimestamp(instant, timezone.utc).isoformat().replace("+00:00", "Z")


def taipei_date(instant):
    return datetime.fromtimestamp(instant, TAIPEI).date().isoformat()


def launch_starts(data_dir):
    """{game ID: [{kind, launch_at, start_at, start_basis}]} by the site's own rules (scripts/launch_starts.mjs)."""
    script = Path(__file__).resolve().with_name("launch_starts.mjs")
    return json.loads(subprocess.run(["node", str(script), str(data_dir)], check=True, timeout=100,
                                     stdout=subprocess.PIPE, encoding="utf-8").stdout)


def seconds(value):
    return int(stamp(value).timestamp())


def window_median(hours, start, length, now, need):
    values = [hours[at][1] for at in range(start, start + length * HOUR, HOUR)
              if hours.get(at) and hours[at][0] == "observed" and hours[at][1] is not None and hours[at][2] <= now]
    return median(values) if len(values) >= need else None


def chinese_heat(viewers):
    hits = sum(value >= CHINESE_HOT_VIEWERS for value in viewers)
    if hits >= CHINESE_HOT_HOURS:
        return True
    if hits + 24 - len(viewers) < CHINESE_HOT_HOURS:
        return False
    return None


def launch_days(hours, chinese, start, cutoff):
    """The first seven 24-hour days from the start that have ended by the cutoff."""
    daily, zh, sources = [], [], []
    for offset in range(DAYS):
        begin = start + offset * DAY
        closed = begin + DAY <= cutoff
        viewers = [hours[at][1] for at in range(begin, begin + DAY, HOUR)
                   if closed and hours.get(at) and hours[at][0] == "observed" and hours[at][1] is not None]
        regional = [chinese[at] for at in range(begin, begin + DAY, HOUR) if closed and at in chinese]
        daily.append(median(viewers) if len(viewers) >= MIN_HOURS else None)
        zh.append([value for value, _ in regional])
        sources.append({source for _, source in regional})
    curve = {"daily": daily}
    if any(sources):
        curve["audience_regions"] = {"zh": {
            "daily": [median(values) if len(values) >= MIN_HOURS else None for values in zh],
            "heat": [chinese_heat(values) if day_sources else None for values, day_sources in zip(zh, sources)],
            "measurement_sources": [None if not day_sources else next(iter(day_sources)) if len(day_sources) == 1 else "mixed"
                                    for day_sources in sources],
        }}
    return curve


def game_hours(root, game_id, game, slots):
    """Every hour of a game's tracked span: (status, viewers, receipt) and the Chinese-region counts."""
    first, last = stamp(game.get("first_hour") or ""), stamp(game.get("last_hour") or "")
    if first is None or last is None:
        return {}, {}
    chunks = {}
    for month in game.get("months", []):
        chunk = json.loads((root / game_id / f"{month}.json").read_text(encoding="utf-8"))
        if (chunk.get("schema_version") != 1 or chunk.get("timezone") != "Asia/Taipei"
                or chunk.get("game_id") != game_id or chunk.get("month") != month):
            raise ValueError(f"Invalid Twitch launch history for {game_id}/{month}")
        chunks[month] = chunk["hours"]
    hours, chinese = {}, {}
    for at in range(int(first.timestamp()), int(last.timestamp()) + 1, HOUR):
        slot = slots.get(at)
        if slot is None:
            hours[at] = ("missing", None, 0)
            continue
        month, key, receipt, received = slot
        row = chunks.get(month, {}).get(key)
        if not isinstance(row, dict):
            hours[at] = ("absent", None, receipt)
            continue
        if row.get("generated_at") != received:
            # A row from another collection run than the index names is not used.
            hours[at] = ("missing", None, 0)
            continue
        viewers = row.get("viewer_count")
        viewers = viewers if type(viewers) is int and viewers >= 0 else None
        hours[at] = ("observed", viewers, receipt)
        regions = row.get("audience_regions")
        region = regions.get("zh") if isinstance(regions, dict) else None
        if viewers is None or not isinstance(region, dict):
            continue
        count, source = region.get("viewer_count"), region.get("measurement_source")
        if (type(count) is not int or count < 0 or source not in (None, CHINESE_INDEPENDENT_SOURCE)
                or source is None and count > viewers):
            continue
        chinese[at] = (count, source or "global_census")
    return hours, chinese


def closest(samples, base):
    """The past launches (size, ratio) closest in size to ``base``: the closer half, at
    least FORECAST_NEIGHBOURS. Size is compared as a multiple (100 is as close to 50 as
    to 200); ties go to the smaller launch, then the lower ratio."""
    count = max(FORECAST_NEIGHBOURS, math.ceil(len(samples) * FORECAST_SHARE))
    if count >= len(samples):
        return list(samples)
    return sorted(samples, key=lambda sample: (max(sample[0], base) / min(sample[0], base), sample[0], sample[1]))[:count]


def predict(samples, base):
    """Days 7-9 for a launch whose first 24 or 48 hours had median ``base``: the median,
    the 80% range and the chance of each threshold from the closest past launches."""
    ratios = sorted(ratio for _, ratio in closest(samples, base))
    return {"launches": len(ratios), "ratio": quantile(ratios, 0.5),
            "median": base * quantile(ratios, 0.5), "low": base * quantile(ratios, 0.1),
            "high": base * quantile(ratios, 0.9),
            "chances": {threshold: sum(base * ratio >= threshold for ratio in ratios) / len(ratios)
                        for threshold in THRESHOLDS}}


def forecast(observations, later, trained_through):
    """Days 7-9 and (``later``) days 13-15 against the first 24 and 48 hours."""
    return {"trained_through": iso(trained_through), **fit(observations, trained_through),
            "later": {"from": FORECAST_LATER[0], "to": FORECAST_LATER[1], **fit(later, trained_through)}}


def fit(observations, trained_through):
    """Ratios of the target days to the first 24 and 48 hours (and to the third day, for
    the launches that have one) with each launch's size, and how a rolling refit would
    have done."""
    known = [item for item in observations if item["target_end"] <= trained_through]
    model = {"launches": len(known), "checkpoints": {}, "samples": {}, "backtest": {}}
    for checkpoint in FORECAST_CHECKPOINTS:
        usable = sorted((item for item in known if item[checkpoint]), key=lambda item: item["start"])
        model["checkpoints"][str(checkpoint)] = sorted(round(item["target"] / item[checkpoint], 4) for item in usable)
        model["samples"][str(checkpoint)] = sorted([round(item[checkpoint], 1), round(item["target"] / item[checkpoint], 4)]
                                                  for item in usable)
        cases = []
        for item in usable:
            prior = [(other[checkpoint], other["target"] / other[checkpoint]) for other in usable
                     if other is not item and other["target_end"] <= item["start"] + checkpoint * HOUR]
            if len(prior) < FORECAST_MIN_LAUNCHES:
                continue
            guess = predict(prior, item[checkpoint])
            cases.append((guess["median"], item["target"], guess["low"], guess["high"], guess["chances"]))
        if not cases:
            continue
        misses = sorted(abs(math.log10((estimate + 1) / (actual + 1))) for estimate, actual, *_ in cases)
        model["backtest"][str(checkpoint)] = {
            "launches": len(cases),
            "median_miss": round(10 ** median(misses), 2),
            "within_range": round(sum(low <= actual <= high for _, actual, low, high, _ in cases) / len(cases), 2),
            "thresholds": {str(threshold): {
                "reached": sum(actual >= threshold for _, actual, *_ in cases),
                "likely": sum(chances[threshold] >= 0.5 for *_, chances in cases),
                "likely_reached": sum(chances[threshold] >= 0.5 and actual >= threshold for _, actual, *_, chances in cases),
            } for threshold in THRESHOLDS},
        }
    return model


def quantile(ordered, share):
    position = (len(ordered) - 1) * share
    lower = math.floor(position)
    return ordered[lower] + (ordered[math.ceil(position)] - ordered[lower]) * (position - lower)


def build(data_dir):
    root = data_dir / "twitch_series"
    index = json.loads((root / "index.json").read_text(encoding="utf-8"))
    generated = stamp(index.get("generated_at"))
    if index.get("schema_version") != 1 or index.get("timezone") != "Asia/Taipei" or not generated:
        raise ValueError("A valid Twitch series index is required")
    catalog = json.loads((data_dir / "catalog.json").read_text(encoding="utf-8"))
    by_app = {str(game["appid"]): game for game in catalog["games"]}
    slots = {}
    for month, hours in index["months"].items():
        for hour, received in hours.items():
            instant, receipt = stamp(hour), stamp(received)
            if instant and receipt and receipt <= generated and not instant.timestamp() % HOUR:
                slots[int(instant.timestamp())] = (month, hour, int(receipt.timestamp()), received)
    # Days end on whole hours: everything up to the latest collected hour is final.
    cutoff = max((at for at in slots), default=None)
    if cutoff is None:
        return {"schema_version": 2, "generated_at": iso(int(generated.timestamp()) // HOUR * HOUR),
                "genres": GENRES, "games": {}, "forecast": None}
    cutoff += HOUR
    now = int(generated.timestamp())
    data_start = min(slots)
    starts = launch_starts(data_dir)
    output, observations, later = {}, [], []
    for game_id, game in sorted(index["games"].items()):
        if (game.get("archive_eligible") is not True or not game_id.isascii()
                or not game_id.isdecimal() or game_id.startswith("0") or len(game_id) > 16):
            continue
        appid = str((game.get("release_reference") or {}).get("steam_appid") or "")
        if not appid:
            appid = next((source[6:] for source in game.get("admission_sources", [])
                          if isinstance(source, str) and source.startswith("steam:")), "")
        steam = by_app.get(appid)
        # Upcoming launches stay listed so the page can show same-genre curves before them.
        launches = [launch for launch in starts.get(game_id, [])
                    if seconds(launch["launch_at"]) >= data_start - START_DAYS * DAY]
        if not launches:
            continue
        hours, chinese = game_hours(root, game_id, game, slots)
        raw_genres = steam.get("genres") if steam else None
        genres = [genre for genre in GENRES if isinstance(raw_genres, list) and genre in raw_genres]
        entries = []
        for launch in launches:
            start = seconds(launch["start_at"])
            if genres:
                # A single launch of a game Steam sells as Early Access is its Early Access start.
                kind = "early_access" if launch["kind"] == "release" and "Early Access" in raw_genres else launch["kind"]
                # The Taiwan day of the instant: Steam's time can fall on the day after a stale reference date.
                entries.append({**launch, "kind": kind, "date": taipei_date(seconds(launch["launch_at"])),
                                **launch_days(hours, chinese, start, cutoff)})
            first = window_median(hours, start, 24, now, MIN_HOURS)
            target_end = start + FORECAST_TARGET[1] * HOUR
            last = stamp(game.get("last_hour") or "")
            if (first is None or first < FORECAST_FLOOR or start < data_start or target_end > cutoff
                    or last is None or target_end > int(last.timestamp()) + HOUR):
                continue
            target = window_median(hours, start + FORECAST_TARGET[0] * HOUR, FORECAST_TARGET[1] - FORECAST_TARGET[0],
                                   now, FORECAST_TARGET_HOURS)
            second = window_median(hours, start, 48, now, 24)
            third = (window_median(hours, start + 2 * DAY, 24, now, MIN_HOURS)
                     if first >= FORECAST_THIRD_DAY_FLOOR else None)
            if target is not None:
                observations.append({"start": start, "target_end": target_end, "target": target,
                                     24: first, 48: second if second else None,
                                     72: third if third else None})
            later_end = start + FORECAST_LATER[1] * HOUR
            if later_end > cutoff or later_end > int(last.timestamp()) + HOUR:
                continue
            target = window_median(hours, start + FORECAST_LATER[0] * HOUR, FORECAST_LATER[1] - FORECAST_LATER[0],
                                   now, FORECAST_TARGET_HOURS)
            if target is not None:
                later.append({"start": start, "target_end": later_end, "target": target,
                              24: first, 48: second if second else None,
                              72: third if third else None})
        if entries:
            output[game_id] = {"genres": genres, "launches": entries}
    today = datetime.fromtimestamp(cutoff - HOUR, TAIPEI).replace(hour=0, minute=0, second=0, microsecond=0)
    return {"schema_version": 2, "generated_at": iso(cutoff), "genres": GENRES, "games": output,
            "forecast": forecast(observations, later, int(today.timestamp()))}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("data"))
    args = parser.parse_args()
    write(args.data_dir / "twitch-launch-curves.json", build(args.data_dir))


if __name__ == "__main__":
    main()
