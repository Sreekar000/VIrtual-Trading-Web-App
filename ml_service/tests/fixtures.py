"""Small artificial data confined to automated tests."""
from datetime import date, timedelta
import copy

from ml_service.dataset import SCHEMA, TECHNICAL

START = date(2024, 1, 1)


def profile(strategy="rsi"):
    return {
        "symbol": "POLYCAB.NS", "strategyId": strategy, "parameters": {"period": 14} if strategy == "rsi" else {},
        "rule": None, "engineVersion": "1",
        "policy": {"initialCapital": 1000000, "positionQuantity": None, "positionSizePercent": 10,
                   "brokeragePercent": 0.1, "slippagePercent": 0.05, "stopLossPercent": 5,
                   "targetPercent": 10, "includePotentialSignals": True, "fibonacciTriggerPercent": None}
    }


def trade(index, *, at=None, net=None, holding=0, run=1):
    at = at or START + timedelta(days=index * 3)
    net = net if net is not None else (9 - index % 3 if index % 2 else -8 + index % 3)
    at_text = at.isoformat()
    entry = at + timedelta(days=1)
    current = dict.fromkeys(TECHNICAL)
    current.update(RSI=45 if net > 0 else 25, SMA=80, EMA=96, MACD=2, DAILY_CHANGE=2, VOLUME=200)
    previous = dict.fromkeys(TECHNICAL)
    previous["VOLUME"] = 100
    return {
        "tradeId": f"{run}:{index + 1}",
        "decision": {"date": at_text, "featureDate": at_text, "phase": "SESSION_CLOSE",
                     "market": {"date": at_text, "open": 98, "high": 104, "low": 97, "close": 100, "volume": 200},
                     "technical": current, "previous": previous, "strategySignal": "POTENTIAL_BUY", "signal": "BUY",
                     "rulePassed": 0, "ruleTotal": 0, "macdHistogram": None, "fibonacciReference": None},
        "outcome": {"entryAt": entry.isoformat(), "exitAt": (entry + timedelta(days=holding)).isoformat(),
                    "entryPrice": 100, "exitPrice": 100 + net + 1, "quantity": 1,
                    "grossPnL": net + 2, "netPnL": net, "brokerage": 1, "slippage": 1,
                    "netReturn": net, "holdingDays": holding, "exitReason": "SIGNAL_EXIT", "exitDrawdown": 2}
    }


def payload(rows=None, count=180):
    return {"featureSchema": SCHEMA, "runs": [{"runId": 1, "source": "Yahoo Finance", "profile": profile(),
            "vintage": "PROVIDER_HISTORY_VINTAGE_UNVERIFIED", "fingerprint": "a" * 64,
            "trades": copy.deepcopy(rows if rows is not None else [trade(i) for i in range(count)])}]}
