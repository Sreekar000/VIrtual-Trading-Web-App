"""Descriptive summaries and pre-specified, holdout-screened filter hypotheses."""
from collections import defaultdict
from statistics import mean


def describe(rows):
    if not rows:
        return {"completedTrades": 0, "positivePercent": None, "averageNetReturn": None,
                "averageHoldingDays": None, "maximumObservedExitDrawdown": None}
    return {
        "completedTrades": len(rows), "positivePercent": 100 * mean(row.label for row in rows),
        "averageNetReturn": mean(row.outcome["netReturn"] for row in rows),
        "averageHoldingDays": mean(row.outcome["holdingDays"] for row in rows),
        "maximumObservedExitDrawdown": max(row.outcome["exitDrawdown"] for row in rows)
    }


def group_statistics(rows):
    market = defaultdict(list)
    strategies = defaultdict(list)
    profiles = defaultdict(list)
    for row in rows:
        change = row.decision["technical"]["DAILY_CHANGE"]
        market["Rising close" if change is not None and change > 0 else
               "Flat or falling close" if change is not None else "Unavailable"].append(row)
        strategies[row.profile["strategyId"]].append(row)
        profiles[row.profile_id].append(row)
    return {
        "overall": describe(rows),
        "byMarketCondition": {name: describe(group) for name, group in market.items()},
        "byStrategy": {name: describe(group) for name, group in strategies.items()},
        "byProfile": {name: describe(group) for name, group in profiles.items()}
    }


def _evidence(rows, threshold, min_kept):
    filtered = [row for row in rows if row.decision["technical"]["RSI"] is not None
                and row.decision["technical"]["RSI"] >= threshold]
    if len(filtered) < min_kept or len(rows) - len(filtered) < 5:
        return None
    base, variant = describe(rows), describe(filtered)
    return {"original": base, "filtered": variant,
            "returnDifference": variant["averageNetReturn"] - base["averageNetReturn"],
            "winRateDifference": variant["positivePercent"] - base["positivePercent"]}


def recommendations(parts):
    by_profile = defaultdict(list)
    for sample in parts["training"]:
        by_profile[sample.profile_id].append(sample)
    result = {}
    for key, original in by_profile.items():
        rule = original[0].profile["rule"]
        if len(original) < 30 or (rule and (rule["logic"] != "AND" or rule["action"] != "BUY" or len(rule["conditions"]) >= 20)):
            continue
        candidates = [(threshold, _evidence(original, threshold, 12)) for threshold in (30, 40, 50, 60)]
        viable = [(threshold, evidence) for threshold, evidence in candidates if evidence and
                  evidence["returnDifference"] > 0 and evidence["winRateDifference"] > 0]
        if not viable:
            continue
        threshold, discovered = max(viable, key=lambda candidate: candidate[1]["returnDifference"])
        validation = _evidence([row for row in parts["validation"] if row.profile_id == key], threshold, 8)
        if not validation or validation["returnDifference"] <= 0 or validation["winRateDifference"] <= 0:
            continue
        test = _evidence([row for row in parts["test"] if row.profile_id == key], threshold, 8)
        if not test or test["returnDifference"] <= 0 or test["winRateDifference"] <= 0:
            continue
        result[key] = {
            "id": f"rsi-min-{threshold}", "condition": {"indicator": "RSI", "operator": "GTE", "threshold": threshold},
            "originalConditions": rule["conditions"] if rule else [],
            "reason": "The preselected RSI minimum retained trades with higher mean net return and positive-outcome rates in both later slices.",
            "validationStatus": "HISTORICAL_FILTER_HOLDOUT",
            "training": discovered, "validation": validation, "test": test,
            "limitation": "This compares filtered entries with the original ledger. A fresh backtest is needed to measure changes to cash and subsequent entries."
        }
    return result
