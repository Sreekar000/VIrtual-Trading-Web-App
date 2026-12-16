"""Validated observations, causal technical features, and adjusted-close labels."""

from collections import deque
from dataclasses import dataclass
from datetime import date
import re

import numpy as np

from ..dataset import DataError, InsufficientData, digest

SCHEMA = "daily-direction-1"
HORIZONS = (5, 10, 20)
YEARS = (3, 5, 10)
FEATURES = (
    "close_to_sma20", "close_to_sma50", "close_to_sma200", "close_to_ema12", "close_to_ema26",
    "rsi14", "macd", "macd_signal", "macd_histogram", "bollinger_position", "bollinger_width",
    "atr14", "volatility20", "return1", "return5", "return10", "return20", "momentum10_atr",
    "relative_volume20", "volume_change", "sma_cross", "ema_cross", "rsi_signal",
    "macd_cross", "bollinger_signal"
)
SYMBOL = re.compile(r"[A-Z0-9][A-Z0-9&-]{0,24}\.(NS|BO)")


@dataclass(frozen=True)
class Observation:
    at: date
    values: tuple
    segment: int


@dataclass(frozen=True)
class Sample:
    observation: Observation
    outcome: date
    label: int
    change: float


def session(value):
    try:
        parsed = date.fromisoformat(value)
        if parsed.isoformat() == value:
            return parsed
    except (ValueError, TypeError):
        pass
    raise DataError("Invalid stock session date.")


def settings(payload):
    symbol, years, horizon = (payload.get(key) for key in ("symbol", "years", "horizon"))
    if not isinstance(symbol, str) or not SYMBOL.fullmatch(symbol) or type(years) is not int or years not in YEARS \
            or type(horizon) is not int or horizon not in HORIZONS:
        raise DataError("Supply an NSE or BSE symbol, a supported training period and a supported horizon.")
    return symbol, years, horizon


def validate(payload):
    settings(payload)
    rows, splits, missing = payload.get("candles"), payload.get("splitDates"), payload.get("missingDates", [])
    if payload.get("priceBasis") != "YAHOO_ADJUSTED_CLOSE" or not isinstance(rows, list) or len(rows) > 3660 \
            or not isinstance(splits, list) or len(splits) > 100 or not isinstance(missing, list) or len(missing) > 3660:
        raise DataError("A bounded Yahoo daily series with adjusted closes is required.")
    previous = None
    dates = []
    for row in rows:
        if not isinstance(row, dict) or set(row) != {"date", "open", "high", "low", "close", "adjustedClose", "volume"}:
            raise DataError("An OHLCV observation has an invalid shape.")
        at = session(row["date"])
        if previous and at <= previous:
            raise DataError("Daily observations must be unique and chronological.")
        numbers = [row[key] for key in ("open", "high", "low", "close", "adjustedClose", "volume")]
        if any(type(value) not in (float, int) or not 0 <= value <= 1e16 for value in numbers):
            raise DataError("Daily observations require finite nonnegative values.")
        opening, high, low, close, adjusted, _ = numbers
        if min(low, adjusted) <= 0 or not low <= min(opening, close) <= max(opening, close) <= high:
            raise DataError("Daily observations require valid positive prices.")
        dates.append(at)
        previous = at
    return rows, dates, sorted({session(value) for value in splits + missing})


def crossing(before, after):
    return int(before <= 0 < after) - int(before >= 0 > after)


def observations(rows, dates, break_dates):
    """Raw OHLC features use only the prefix in their segment. Adjusted prices are reserved for labels."""
    closes, volumes, moves = deque(maxlen=200), deque(maxlen=20), deque(maxlen=20)
    segment, break_index, count = 0, 0, 0
    ema12 = ema26 = macd_signal = atr = gain = loss = None
    last_close = last_volume = None
    prior_sma = prior_ema = prior_macd = 0
    output = []
    for index, (row, at) in enumerate(zip(rows, dates)):
        reset = index > 0 and (at - dates[index - 1]).days > 7
        while break_index < len(break_dates) and break_dates[break_index] <= at:
            reset = reset or index > 0
            break_index += 1
        if reset:
            segment += 1
            closes.clear()
            volumes.clear()
            moves.clear()
            ema12 = ema26 = macd_signal = atr = gain = loss = last_close = last_volume = None
            count = 0
        close, volume = row["close"], row["volume"]
        previous_volume_average = float(np.mean(volumes)) if len(volumes) == 20 else 0
        closes.append(close)
        volumes.append(volume)
        count += 1
        if count == 12:
            ema12 = float(np.mean(closes))
        elif ema12 is not None:
            ema12 += (close - ema12) * (2 / 13)
        if count == 26:
            ema26 = float(np.mean(closes))
            macd_seed = []
        elif ema26 is not None:
            ema26 += (close - ema26) * (2 / 27)
        if ema26 is not None:
            macd = ema12 - ema26
            if macd_signal is None:
                macd_seed.append(macd)
                if len(macd_seed) == 9:
                    macd_signal = float(np.mean(macd_seed))
            else:
                macd_signal += (macd - macd_signal) * 0.2
        if last_close is not None:
            move = close - last_close
            moves.append(close / last_close - 1)
            true_range = max(row["high"] - row["low"], abs(row["high"] - last_close), abs(row["low"] - last_close))
            up, down = max(move, 0), max(-move, 0)
            if count == 2:
                atr, gain, loss = true_range, up, down
            elif count <= 15:
                atr, gain, loss = atr + true_range, gain + up, loss + down
                if count == 15:
                    atr, gain, loss = atr / 14, gain / 14, loss / 14
            else:
                atr, gain, loss = ((13 * atr + true_range) / 14, (13 * gain + up) / 14, (13 * loss + down) / 14)
        if count >= 199:
            window = np.asarray(closes)
            sma20, sma50 = float(window[-20:].mean()), float(window[-50:].mean())
            sma_diff, ema_diff, histogram = sma20 - sma50, ema12 - ema26, macd - macd_signal
            if count >= 200:
                deviation = float(window[-20:].std())
                rsi = 50 if gain == loss == 0 else 100 if loss == 0 else 100 - 100 / (1 + gain / loss)
                values = (
                    close / sma20 - 1, close / sma50 - 1, close / float(window.mean()) - 1,
                    close / ema12 - 1, close / ema26 - 1, rsi / 100, macd / close, macd_signal / close, histogram / close,
                    (close - sma20) / (2 * deviation) if deviation else 0, 4 * deviation / sma20,
                    atr / close, float(np.std(moves)) * np.sqrt(252),
                    *(close / window[-offset - 1] - 1 for offset in (1, 5, 10, 20)),
                    (close - window[-11]) / atr if atr else 0,
                    volume / previous_volume_average if previous_volume_average else np.nan,
                    volume / last_volume - 1 if last_volume else np.nan,
                    crossing(prior_sma, sma_diff), crossing(prior_ema, ema_diff),
                    int(rsi < 30) - int(rsi > 70), crossing(prior_macd, histogram),
                    int(close < sma20 - 2 * deviation) - int(close > sma20 + 2 * deviation)
                )
                output.append((index, Observation(at, tuple(values), segment)))
            prior_sma, prior_ema, prior_macd = sma_diff, ema_diff, histogram
        last_close, last_volume = close, volume
    return output


def prepare(payload):
    symbol, years, horizon = settings(payload)
    rows, dates, breaks = validate(payload)
    # Reserve the newest completed candle as a true observation after the model cutoff.
    usable = observations(rows[:-1], dates[:-1], breaks)
    samples = []
    for index, point in usable:
        target = index + horizon
        if target >= len(rows) - 1:
            break
        if any(point.at < boundary <= dates[target] for boundary in breaks) or any(
            (dates[j] - dates[j - 1]).days > 7 for j in range(index + 1, target + 1)
        ):
            continue
        change = rows[target]["adjustedClose"] / rows[index]["adjustedClose"] - 1
        samples.append(Sample(point, dates[target], int(change > 0), change))
    summary = {"symbol": symbol, "years": years, "horizon": horizon, "candles": len(rows),
               "from": dates[0].isoformat() if dates else None, "to": dates[-1].isoformat() if dates else None,
               "trainingCutoff": dates[-2].isoformat() if len(dates) > 1 else None,
               "observations": len(samples), "reportedSplits": len(payload["splitDates"]),
               "reportedMissingSessions": len(payload.get("missingDates", [])),
               "positive": sum(row.label for row in samples), "nonPositive": sum(1 - row.label for row in samples)}
    return samples, summary, fingerprint(payload)


def fingerprint(payload):
    return digest({"rows": payload["candles"][:-1], "splits": payload["splitDates"],
                   "missing": payload.get("missingDates", [])})


def split(samples, summary):
    first, second = len(samples) * 3 // 5, len(samples) * 4 // 5
    train, validation, test = samples[:first], samples[first:second], samples[second:]
    if validation:
        train = [row for row in train if row.outcome < validation[0].observation.at]
    if test:
        validation = [row for row in validation if row.outcome < test[0].observation.at]
    parts = {"train": train, "validation": validation, "test": test}
    summary["splits"] = {
        name: {"total": len(rows), "positive": sum(row.label for row in rows),
               "nonPositive": sum(1 - row.label for row in rows),
               "from": rows[0].observation.at.isoformat() if rows else None,
               "to": rows[-1].observation.at.isoformat() if rows else None,
               "usableOutcomeThrough": rows[-1].outcome.isoformat() if rows else None}
        for name, rows in parts.items()
    }
    summary["purged"] = len(samples) - sum(len(rows) for rows in parts.values())
    for name, size, count in (("train", 120, 15), ("validation", 50, 10), ("test", 50, 10)):
        details = summary["splits"][name]
        if details["total"] < size or min(details["positive"], details["nonPositive"]) < count:
            raise InsufficientData("Too few eligible dates or examples of each class after the chronological purge.", summary)
    return parts
