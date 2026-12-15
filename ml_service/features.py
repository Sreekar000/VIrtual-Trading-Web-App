"""The same feature projection runs during fitting and inference."""
from bisect import bisect_left
from collections import defaultdict
from datetime import date, timedelta
import math
import numpy as np

from .dataset import PARAMETERS, STRATEGIES

MARKET_FEATURES = (
    "daily_change", "range_percent", "body_percent", "close_to_sma20", "close_to_ema12", "rsi14",
    "macd_to_close", "macd_histogram_to_close", "log_volume", "volume_vs_prior_session",
    "close_to_fibonacci_reference", "rule_pass_fraction", "potential_entry_signal",
    "prior_positive_rate", "prior_exit_drawdown", "prior_completed_count"
)
FEATURES = MARKET_FEATURES + tuple(f"strategy:{name}" for name in sorted(STRATEGIES)) + tuple(
    f"parameter:{name}" for name in sorted(PARAMETERS)
)


class OutcomeHistory:
    def __init__(self, entries):
        self.entries = defaultdict(list)
        for row in entries:
            self.entries[row["profileId"]].append(row)
        self.dates = {}
        for key, rows in self.entries.items():
            rows.sort(key=lambda row: (row["exitAt"], row["decisionAt"]))
            self.dates[key] = [date.fromisoformat(row["exitAt"]) for row in rows]

    def prior(self, key, at):
        dates = self.dates.get(key, [])
        end = bisect_left(dates, at)
        start = bisect_left(dates, at - timedelta(days=365), hi=end)
        recent = self.entries.get(key, [])[max(start, end - 20):end]
        if not recent:
            return None, None, 0
        return (sum(row["label"] for row in recent) / len(recent),
                max(row["exitDrawdown"] for row in recent), len(recent))


def history_records(samples):
    return [{"profileId": s.profile_id, "exitAt": s.exit_at.isoformat(), "decisionAt": s.at.isoformat(),
             "label": s.label, "exitDrawdown": s.outcome["exitDrawdown"]} for s in samples]


def ratio(value, denominator, offset=0):
    if value is None or denominator in (0, None):
        return np.nan
    result = value / denominator - offset
    return result if math.isfinite(result) else np.nan


def vector(profile, key, decision, at, history):
    market = decision["market"]
    current, previous = decision["technical"], decision["previous"]
    close = market["close"]
    rate, drawdown, count = history.prior(key, at)
    return np.asarray([
        current["DAILY_CHANGE"], ratio(market["high"] - market["low"], close),
        ratio(close, market["open"], 1), ratio(close, current["SMA"], 1), ratio(close, current["EMA"], 1),
        current["RSI"], ratio(current["MACD"], close), ratio(decision["macdHistogram"], close),
        math.log1p(market["volume"]), ratio(market["volume"], previous["VOLUME"], 1),
        ratio(close, decision["fibonacciReference"], 1), ratio(decision["rulePassed"], decision["ruleTotal"]),
        int(decision["strategySignal"] == "POTENTIAL_BUY"), rate, drawdown, count,
        *(int(profile["strategyId"] == strategy) for strategy in sorted(STRATEGIES)),
        *(profile["parameters"].get(parameter) for parameter in sorted(PARAMETERS))
    ], dtype=float)


def matrix(rows, history):
    return (np.vstack([vector(row.profile, row.profile_id, row.decision, row.at, history) for row in rows]),
            np.asarray([row.label for row in rows], dtype=int))
