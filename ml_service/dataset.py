"""Versioned input contract for authenticated Express exports."""
import hashlib
import json
import math
import re
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date

SCHEMA = "decision-v1"
LABEL = "positive_strategy_outcome"
SYMBOL = re.compile(r"[A-Z0-9][A-Z0-9&-]{0,24}\.(NS|BO)")
STRATEGIES = {
    "sma-crossover", "ema-crossover", "rsi", "macd", "bollinger-bands", "fibonacci-retracement",
    "momentum", "volume-breakout", "price-vs-moving-average", "support-resistance", "rule-only"
}
TECHNICAL = {"RSI", "SMA", "EMA", "MACD", "VOLUME", "DAILY_CHANGE"}
PARAMETERS = {"fast", "slow", "period", "oversold", "overbought", "signal", "deviations",
              "lookback", "threshold", "multiplier", "neighbors"}
POLICY = {"initialCapital", "positionQuantity", "positionSizePercent", "brokeragePercent",
          "slippagePercent", "stopLossPercent", "targetPercent", "includePotentialSignals", "fibonacciTriggerPercent"}
KINDS = {"BUY", "POTENTIAL_BUY", "HOLD", "SELL", "POTENTIAL_SELL", "INSUFFICIENT_DATA"}
OPERATORS = {"GT", "LT", "EQ", "GTE", "LTE", "CROSSES_ABOVE", "CROSSES_BELOW"}
RULE_INDICATORS = TECHNICAL | {"ROI", "ROCE", "PE", "PB", "ROE", "EPS", "REVENUE_GROWTH", "DEBT_TO_EQUITY"}


class DataError(ValueError):
    pass


class InsufficientData(ValueError):
    def __init__(self, message, summary=None):
        super().__init__(message)
        self.summary = summary


def obj(value, keys, required=None):
    if not isinstance(value, dict) or set(value) - keys or not (keys if required is None else required) <= set(value):
        raise DataError("An input object does not match the versioned ML schema.")
    return value


def numeric(value, nullable=False):
    if value is None and nullable:
        return None
    if type(value) not in (int, float) or abs(value) > 1e15 or not math.isfinite(value):
        raise DataError("Numerical fields must be finite numeric values within the supported range.")
    return value


def calendar(value):
    try:
        parsed = date.fromisoformat(value)
        if value == parsed.isoformat():
            return parsed
    except (ValueError, TypeError):
        pass
    raise DataError("A timestamp must use an ISO calendar date.")


def digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def profile_key(profile):
    return digest(profile)


def validate_profile(profile):
    obj(profile, {"symbol", "strategyId", "parameters", "rule", "policy", "engineVersion"})
    if (not isinstance(profile["symbol"], str) or not SYMBOL.fullmatch(profile["symbol"])
            or not isinstance(profile["strategyId"], str) or profile["strategyId"] not in STRATEGIES
            or profile["engineVersion"] != "1"):
        raise DataError("Invalid stock, strategy, or backtesting engine version.")
    parameters = obj(profile["parameters"], PARAMETERS, set())
    for value in parameters.values():
        numeric(value)
    policy = obj(profile["policy"], POLICY)
    for key, value in policy.items():
        if key == "includePotentialSignals":
            if type(value) is not bool:
                raise DataError("Invalid signal policy.")
        else:
            numeric(value, True)
    rule = profile["rule"]
    if rule is not None:
        obj(rule, {"logic", "action", "conditions"})
        if (rule["logic"] not in ("AND", "OR") or rule["action"] not in ("BUY", "SELL", "HOLD")
                or not isinstance(rule["conditions"], list) or not 1 <= len(rule["conditions"]) <= 20):
            raise DataError("Invalid rule snapshot.")
        for condition in rule["conditions"]:
            obj(condition, {"indicator", "operator", "threshold"})
            if (not isinstance(condition["indicator"], str) or condition["indicator"] not in RULE_INDICATORS
                    or not isinstance(condition["operator"], str) or condition["operator"] not in OPERATORS):
                raise DataError("Invalid rule condition.")
            numeric(condition["threshold"])
    if profile["strategyId"] == "rule-only" and rule is None:
        raise DataError("A rule-only profile must have a rule snapshot.")
    return profile


def validate_decision(decision):
    obj(decision, {"date", "featureDate", "phase", "market", "technical", "previous", "strategySignal",
                   "signal", "rulePassed", "ruleTotal", "macdHistogram", "fibonacciReference"})
    at = calendar(decision["date"])
    if calendar(decision["featureDate"]) != at or decision["phase"] != "SESSION_CLOSE":
        raise DataError("Decision features must be timestamped at the decision close.")
    market = obj(decision["market"], {"date", "open", "high", "low", "close", "volume"})
    if calendar(market["date"]) != at:
        raise DataError("The market snapshot date must match the decision date.")
    opening, high, low, close, volume = (numeric(market[key]) for key in ("open", "high", "low", "close", "volume"))
    if low <= 0 or low > min(opening, close) or high < max(opening, close) or type(volume) is not int or volume < 0:
        raise DataError("Invalid decision-time OHLCV.")
    for name in ("technical", "previous"):
        technical = obj(decision[name], TECHNICAL)
        for value in technical.values():
            numeric(value, True)
        if technical["RSI"] is not None and not 0 <= technical["RSI"] <= 100:
            raise DataError("Invalid RSI value.")
        for field in ("SMA", "EMA"):
            if technical[field] is not None and technical[field] <= 0:
                raise DataError("Invalid moving average.")
        if technical["VOLUME"] is not None and technical["VOLUME"] < 0:
            raise DataError("Invalid volume feature.")
    for key in ("signal", "strategySignal"):
        value = decision[key]
        if not isinstance(value, (str, type(None))) or value not in KINDS | {None}:
            raise DataError("Unknown strategy signal.")
    counts = (decision["rulePassed"], decision["ruleTotal"])
    if any(type(value) is not int for value in counts) or not 0 <= counts[0] <= counts[1] <= 20:
        raise DataError("Invalid rule condition counts.")
    numeric(decision["macdHistogram"], True)
    numeric(decision["fibonacciReference"], True)
    return at


@dataclass(frozen=True)
class Sample:
    trade_id: str
    profile_id: str
    profile: dict
    at: date
    exit_at: date
    decision: dict
    outcome: dict
    label: int


def parse_outcome(outcome, decision_at):
    obj(outcome, {"entryAt", "exitAt", "entryPrice", "exitPrice", "quantity", "grossPnL", "netPnL",
                  "brokerage", "slippage", "netReturn", "holdingDays", "exitReason", "exitDrawdown"})
    if outcome["exitAt"] is None or outcome["netPnL"] is None:
        return None
    entry, exit_at = calendar(outcome["entryAt"]), calendar(outcome["exitAt"])
    if not decision_at < entry <= exit_at:
        raise DataError("A trade must enter after its signal and exit on or after entry.")
    for key in ("entryPrice", "exitPrice", "quantity", "grossPnL", "netPnL", "brokerage", "slippage",
                "netReturn", "holdingDays", "exitDrawdown"):
        numeric(outcome[key])
    if (min(outcome["entryPrice"], outcome["exitPrice"]) <= 0 or type(outcome["quantity"]) is not int
            or outcome["quantity"] <= 0 or min(outcome["brokerage"], outcome["slippage"]) < 0
            or outcome["holdingDays"] != (exit_at - entry).days or not 0 <= outcome["exitDrawdown"] <= 100):
        raise DataError("The completed trade has invalid or inconsistent outcome fields.")
    price_pnl = (round(outcome["exitPrice"] * 100) - round(outcome["entryPrice"] * 100)) * outcome["quantity"]
    gross_pnl, brokerage, slippage, net_pnl = (round(outcome[key] * 100)
                                             for key in ("grossPnL", "brokerage", "slippage", "netPnL"))
    if gross_pnl - slippage != price_pnl or price_pnl - brokerage != net_pnl:
        raise DataError("The net trade outcome does not reconcile to its fills and costs.")
    if outcome["exitReason"] not in ("SIGNAL_EXIT", "STOP_LOSS", "TARGET", "END_OF_PERIOD"):
        raise DataError("Unknown trade exit reason.")
    return exit_at, int(outcome["netPnL"] > 0)


def prepare(payload):
    obj(payload, {"featureSchema", "runs"})
    if payload["featureSchema"] != SCHEMA or not isinstance(payload["runs"], list) or not 1 <= len(payload["runs"]) <= 16:
        raise DataError("Send one to sixteen runs using the supported feature schema.")
    groups = defaultdict(list)
    ids = set()
    run_ids = set()
    skipped = Counter()
    for run in payload["runs"]:
        obj(run, {"runId", "profile", "source", "vintage", "fingerprint", "trades"})
        if (type(run["runId"]) is not int or run["runId"] <= 0 or run["runId"] in run_ids
                or run["source"] != "Yahoo Finance" or run["vintage"] != "PROVIDER_HISTORY_VINTAGE_UNVERIFIED"
                or not isinstance(run["fingerprint"], str) or not re.fullmatch(r"[a-f0-9]{64}", run["fingerprint"])
                or not isinstance(run["trades"], list) or len(run["trades"]) > 1826):
            raise DataError("Invalid or duplicate source run.")
        run_ids.add(run["runId"])
        profile = validate_profile(run["profile"])
        key = profile_key(profile)
        for trade in run["trades"]:
            obj(trade, {"tradeId", "decision", "outcome"})
            trade_id = trade["tradeId"]
            if (not isinstance(trade_id, str) or not re.fullmatch(fr"{run['runId']}:[1-9][0-9]*", trade_id)
                    or trade_id in ids):
                raise DataError("Invalid or duplicate trade identity.")
            ids.add(trade_id)
            if len(ids) > 3500:
                raise DataError("A training request is limited to 3,500 completed trade records.")
            decision = trade["decision"]
            at = validate_decision(decision)
            parsed = parse_outcome(trade["outcome"], at)
            if parsed is None or decision["signal"] != "BUY":
                skipped["incomplete"] += 1
                continue
            if trade["outcome"]["exitReason"] == "END_OF_PERIOD":
                skipped["forcedBoundaryExit"] += 1
                continue
            exit_at, label = parsed
            groups[(key, at)].append(Sample(trade_id, key, profile, at, exit_at, decision, trade["outcome"], label))

    samples = []
    for group in groups.values():
        # Exact repeats contribute one observation. Differing outcomes or indicators for an
        # identical profile/decision are ambiguous, including different rolling warm-up histories.
        if len({digest({"decision": s.decision, "outcome": s.outcome}) for s in group}) != 1:
            skipped["conflictingOverlap"] += len(group)
            continue
        skipped["duplicateReplay"] += len(group) - 1
        samples.append(min(group, key=lambda s: s.trade_id))
    samples.sort(key=lambda s: (s.at, s.profile_id, s.trade_id))
    # Treat position state as a time range, including the decision session. Across
    # overlapping exports retain only the earliest consistent trade per stock, including across strategy variants.
    unique = []
    last_exit = {}
    for sample in samples:
        symbol = sample.profile["symbol"]
        previous = last_exit.get(symbol)
        if previous and sample.at <= previous.exit_at:
            reason = "overlappingTrade" if sample.profile_id == previous.profile_id else "overlappingInstrument"
            skipped[reason] += 1
            continue
        unique.append(sample)
        last_exit[symbol] = sample
    summary = sample_counts(unique)
    summary.update({
        "sourceRuns": len(run_ids), "suppliedTrades": len(ids), "excluded": dict(+skipped),
        "lastOutcome": max((row.exit_at.isoformat() for row in unique), default=None),
        "datasetVersion": digest({"schema": SCHEMA, "samples": [
            {"profile": s.profile_id, "decision": s.decision, "outcome": s.outcome} for s in unique
        ]})
    })
    return unique, summary


def sample_counts(rows):
    return {"count": len(rows), "positive": sum(row.label for row in rows),
            "nonPositive": sum(not row.label for row in rows)}


def split_samples(samples, summary):
    dates = sorted({row.at for row in samples})
    if len(samples) < 120 or len(dates) < 30:
        raise InsufficientData("Training requires at least 120 unique completed trades on 30 decision dates.", summary)
    validation_start, test_start = dates[len(dates) * 3 // 5], dates[len(dates) * 4 // 5]
    train = [row for row in samples if row.at < validation_start and row.exit_at < validation_start]
    validation = [row for row in samples if validation_start <= row.at < test_start and row.exit_at < test_start]
    test = [row for row in samples if row.at >= test_start]
    parts = {"training": train, "validation": validation, "test": test}
    summary = {**summary, "purged": len(samples) - sum(map(len, parts.values())),
               "splits": {name: split_details(rows) for name, rows in parts.items()}}
    for part, minimum in [("training", 60), ("validation", 20), ("test", 20)]:
        counts = summary["splits"][part]
        if counts["count"] < minimum or min(counts["positive"], counts["nonPositive"]) < 5:
            raise InsufficientData("The purged training, validation and test sets need sufficient examples of both outcomes.", summary)
    return parts, summary


def split_details(rows):
    return {**sample_counts(rows), "firstDecision": rows[0].at.isoformat() if rows else None,
            "lastDecision": rows[-1].at.isoformat() if rows else None,
            "lastOutcome": max(row.exit_at for row in rows).isoformat() if rows else None}
