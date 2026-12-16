from copy import deepcopy
from datetime import date, timedelta
from pathlib import Path
import math
import tempfile
import unittest

from ml_service.dataset import DataError, InsufficientData
from ml_service.direction.api import analyze
from ml_service.direction.data import FEATURES, SCHEMA, observations, prepare, split, validate
from ml_service.direction.training import gate, train
from ml_service.registry import ArtifactError, Registry
from ml_service.training import TrainingResult


def fixture(horizon=10, count=800):
    rows = []
    day = date(2023, 1, 2)
    while len(rows) < count:
        if day.weekday() < 5:
            index = len(rows)
            close = 100 + index / 50 + 10 * math.sin(index / 8) + 3 * math.sin(index / 21)
            rows.append({"date": day.isoformat(), "open": close, "close": close, "high": close + 2,
                         "low": close - 2, "volume": 1000 + index % 23, "adjustedClose": close})
        day += timedelta(days=1)
    return {"symbol": "POLYCAB.NS", "years": 3, "horizon": horizon, "priceBasis": "YAHOO_ADJUSTED_CLOSE",
            "candles": rows, "splitDates": []}


class DirectionTests(unittest.TestCase):
    def test_feature_prefix_and_adjusted_label(self):
        payload = fixture()
        rows, days, splits = validate(payload)
        prefix = observations(rows[:250], days[:250], splits)
        full = observations(rows, days, splits)
        self.assertEqual(prefix, full[:len(prefix)])
        self.assertEqual(full[0][0], 199)
        first = dict(zip(FEATURES, full[0][1].values))
        expected = rows[199]["close"] / (sum(row["close"] for row in rows[180:200]) / 20) - 1
        self.assertAlmostEqual(first["close_to_sma20"], expected)
        self.assertAlmostEqual(first["return5"], rows[199]["close"] / rows[194]["close"] - 1)
        payload["candles"][209]["adjustedClose"] = rows[199]["close"] * 2
        samples, _, _ = prepare(payload)
        self.assertEqual(samples[0].label, 1)
        self.assertAlmostEqual(samples[0].change, 1)
        self.assertEqual(samples[0].observation, full[0][1])

    def test_purge_all_horizons_and_final_candle(self):
        for horizon in (5, 10, 20):
            payload = fixture(horizon)
            samples, report, fingerprint = prepare(payload)
            parts = split(samples, report)
            self.assertEqual(parts["test"][-1].outcome.isoformat(), payload["candles"][-2]["date"])
            self.assertLess(parts["train"][-1].outcome, parts["validation"][0].observation.at)
            self.assertLess(parts["validation"][-1].outcome, parts["test"][0].observation.at)
            payload["candles"][-1]["adjustedClose"] *= 3
            changed, _, changed_fingerprint = prepare(payload)
            self.assertEqual(samples, changed)
            self.assertEqual(fingerprint, changed_fingerprint)

    def test_split_warmup_and_invalid_series(self):
        payload = fixture()
        payload["splitDates"] = [payload["candles"][300]["date"]]
        rows, dates, splits = validate(payload)
        points = dict(observations(rows, dates, splits))
        self.assertIn(299, points)
        self.assertNotIn(498, points)
        self.assertIn(499, points)
        payload["missingDates"] = [payload["candles"][525]["date"]]
        rows, dates, boundaries = validate(payload)
        self.assertNotIn(600, dict(observations(rows, dates, boundaries)))
        invalid = deepcopy(payload)
        invalid["candles"][5]["adjustedClose"] = None
        with self.assertRaises(DataError):
            validate(invalid)
        samples, summary, _ = prepare(fixture(count=230))
        with self.assertRaises(InsufficientData):
            split(samples, summary)

    def test_gate_persistence_and_owner_isolation(self):
        payload = fixture(horizon=5)
        result = train(payload)
        self.assertFalse(gate({"rocAuc": 0.8, "balancedAccuracy": 0.7, "brier": 0.25},
                              {"Historical frequency": {"brier": 0.24}}))
        self.assertIn("independent", result.report)
        report = {**result.report, "validationStatus": "RESEARCH_ONLY"}
        with tempfile.TemporaryDirectory() as folder:
            registry = Registry(Path(folder), schema=SCHEMA, features=FEATURES, prefix="d1")
            public = registry.publish("1", TrainingResult(report, result.artifact))
            restarted = Registry(Path(folder), schema=SCHEMA, features=FEATURES, prefix="d1")
            version = public["modelVersion"]
            self.assertEqual(restarted.load("1", version)[0]["dataset"], report["dataset"])
            with self.assertRaises(ArtifactError):
                restarted.load("2", version)
            self.assertEqual(analyze(restarted, "2", payload)["status"], "NOT_TRAINED")
            comparison = analyze(restarted, "1", payload)
            self.assertEqual(comparison["status"], "INSUFFICIENT_PREDICTIVE_EVIDENCE")
            self.assertIsNone(comparison["upProbability"])
            after = deepcopy(payload)
            after["candles"][-1]["date"] = (date.fromisoformat(after["candles"][-1]["date"]) + timedelta(days=91)).isoformat()
            self.assertEqual(analyze(restarted, "1", after)["status"], "STALE_MODEL")
            # Exercise the approved inference branch without implying a production model passed.
            approved = registry.publish("1", TrainingResult({**report, "validationStatus": "APPROVED"}, result.artifact))
            supported = analyze(restarted, "1", {**payload, "version": approved["modelVersion"]})
            self.assertEqual(supported["status"], "APPROVED")
            self.assertAlmostEqual(supported["upProbability"] + supported["downProbability"], 1)
