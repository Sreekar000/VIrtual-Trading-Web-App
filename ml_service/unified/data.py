"""Strict shared observation contract for Stock Intelligence."""

from dataclasses import dataclass

import numpy as np

from ..dataset import DataError, numeric
from ..direction.data import SYMBOL, session

FEATURES = (
    "return1", "return5", "return21", "return63", "rsi14", "macd12_26", "sma20_distance",
    "sma50_distance", "volatility20", "atr14", "relative_volume20", "bollinger_width", "drawdown63",
    "market_structure", "trend1d", "trend1w", "trend1m", "trend1y"
)
HORIZONS = (1, 5, 21)


@dataclass(frozen=True)
class Market:
    symbol: str
    years: int
    dates: tuple
    segments: np.ndarray
    prices: np.ndarray
    features: np.ndarray
    outcomes: np.ndarray


def market(payload):
    symbol, years = payload.get("symbol"), payload.get("years")
    if not isinstance(symbol, str) or not SYMBOL.fullmatch(symbol) or type(years) is not int or years not in (5, 10):
        raise DataError("Choose an NSE or BSE symbol and a five- or ten-year period.")
    rows = payload.get("observations")
    if not isinstance(rows, list) or not 1 <= len(rows) <= 3660:
        raise DataError("Supply a bounded chronological observation series.")
    dates, prices, features, segments = [], [], [], []
    for row in rows:
        if not isinstance(row, dict) or set(row) != {"date", "close", "segment", "features"}:
            raise DataError("Invalid technical observation.")
        at = session(row["date"])
        segment = row["segment"]
        close = numeric(row["close"])
        if (type(segment) is not int or segment < 0 or close <= 0 or close > 10**9
                or (dates and (at <= dates[-1] or segment < segments[-1]))):
            raise DataError("Expected positive closes in chronological segments.")
        values = row["features"]
        if values is not None and (not isinstance(values, list) or len(values) != len(FEATURES)):
            raise DataError("Invalid technical feature vector.")
        vector = [np.nan] * len(FEATURES) if values is None else [
            np.nan if item is None else numeric(item) for item in values
        ]
        if any(np.isfinite(value) and abs(value) > 10**7 for value in vector):
            raise DataError("Feature magnitude is outside the supported range.")
        dates.append(at)
        segments.append(segment)
        prices.append(close)
        features.append(vector)
    prices, segments = np.asarray(prices), np.asarray(segments)
    outcomes = np.full((len(rows), len(HORIZONS)), np.nan)
    for column, horizon in enumerate(HORIZONS):
        if horizon < len(rows):
            same = segments[horizon:] == segments[:-horizon]
            outcomes[:-horizon, column] = np.where(same, 100 * (prices[horizon:] / prices[:-horizon] - 1), np.nan)
    return Market(symbol, years, tuple(dates), segments, prices, np.asarray(features), outcomes)
