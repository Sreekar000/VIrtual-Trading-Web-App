import copy
import unittest
from datetime import timedelta

import numpy as np

from ml_service.dataset import DataError, InsufficientData, prepare, split_samples
from ml_service.features import FEATURES, OutcomeHistory, history_records, matrix, vector
from ml_service.tests.fixtures import START, payload, trade


class DatasetTests(unittest.TestCase):
    def test_labels_are_net_and_open_or_forced_exits_are_excluded(self):
        rows = [trade(0, net=0), trade(1, net=4), trade(2, net=-1), trade(3), trade(4), trade(5)]
        rows[3]["outcome"]["exitAt"] = None
        rows[4]["outcome"]["netPnL"] = None
        rows[5]["outcome"]["exitReason"] = "END_OF_PERIOD"
        samples, summary = prepare(payload(rows[::-1]))
        self.assertEqual([row.label for row in samples], [0, 1, 0])
        self.assertEqual(summary["excluded"], {"incomplete": 2, "forcedBoundaryExit": 1})

    def test_explicit_future_features_and_timestamps_are_rejected(self):
        for key in ("exitPrice", "futureReturn", "futureWinRate"):
            with self.subTest(key=key):
                row = trade(0)
                row["decision"]["technical"][key] = 42
                with self.assertRaises(DataError):
                    prepare(payload([row]))
        for key in ("date", "featureDate"):
            row = trade(1)
            row["decision"][key] = (START + timedelta(days=4)).isoformat()
            with self.assertRaises(DataError):
                prepare(payload([row]))
        row = trade(1)
        row["decision"]["market"]["date"] = (START + timedelta(days=4)).isoformat()
        with self.assertRaises(DataError):
            prepare(payload([row]))

    def test_schema_symbol_strategy_ordering_and_nonfinite_numbers(self):
        for key, value in (("symbol", "NOT/LISTED"), ("strategyId", "unknown")):
            inputs = payload(count=1)
            inputs["runs"][0]["profile"][key] = value
            with self.assertRaises(DataError):
                prepare(inputs)
        for patch in ({"entryAt": "2024-01-01"}, {"exitAt": "2023-01-01"}, {"netPnL": np.inf},
                      {"netPnL": np.nan}, {"netPnL": 843}):
            row = trade(0)
            row["outcome"].update(patch)
            with self.assertRaises(DataError):
                prepare(payload([row]))

    def test_identity_repeats_conflicts_and_overlapping_positions(self):
        row = trade(0)
        with self.assertRaises(DataError):
            prepare(payload([row, row]))
        source = payload([row])
        repeat = copy.deepcopy(source["runs"][0])
        repeat["runId"] = 2
        repeat["trades"][0]["tradeId"] = "2:1"
        source["runs"].append(repeat)
        samples, summary = prepare(source)
        self.assertEqual(len(samples), 1)
        self.assertEqual(summary["excluded"]["duplicateReplay"], 1)
        repeat["trades"][0]["decision"]["technical"]["RSI"] = 30
        samples, summary = prepare(source)
        self.assertFalse(samples)
        self.assertEqual(summary["excluded"]["conflictingOverlap"], 2)
        _, summary = prepare(payload([trade(0, holding=5), trade(1)]))
        self.assertEqual(summary["excluded"]["overlappingTrade"], 1)
        source = payload([row])
        repeat = copy.deepcopy(source["runs"][0])
        repeat["runId"] = 2
        repeat["profile"]["strategyId"] = "momentum"
        repeat["trades"][0]["tradeId"] = "2:1"
        source["runs"].append(repeat)
        samples, summary = prepare(source)
        self.assertEqual(len(samples), 1)
        self.assertEqual(summary["excluded"]["overlappingInstrument"], 1)

    def test_temporal_holdout_and_purge_use_entire_label_window(self):
        samples, summary = prepare(payload())
        parts, report = split_samples(samples, summary)
        for before, after in (("training", "validation"), ("validation", "test")):
            self.assertLess(max(row.exit_at for row in parts[before]), min(row.at for row in parts[after]))
        self.assertEqual(report["purged"], 0)
        # An outcome from another stock/profile can cross a split even though each
        # individual profile carries at most one open position.
        from dataclasses import replace
        boundary = parts["validation"][0].at
        index = len(parts["training"]) - 1
        late = replace(samples[index], exit_at=boundary + timedelta(days=1))
        adjusted = [late if i == index else sample for i, sample in enumerate(samples)]
        purged, report = split_samples(adjusted, summary)
        self.assertNotIn(late, purged["training"])
        self.assertEqual(report["purged"], 1)
        small, summary = prepare(payload(count=4))
        with self.assertRaises(InsufficientData):
            split_samples(small, summary)

    def test_engineered_features_and_identical_training_inference_projection(self):
        samples, _ = prepare(payload([trade(0, net=3), trade(1, net=-2), trade(2, net=3)]))
        history = OutcomeHistory(history_records(samples))
        last = samples[-1]
        projected = vector(last.profile, last.profile_id, last.decision, last.at, history)
        train_inputs, labels = matrix(samples, history)
        np.testing.assert_allclose(train_inputs[-1], projected, equal_nan=True)
        values = dict(zip(FEATURES, projected))
        self.assertAlmostEqual(values["close_to_sma20"], 0.25)
        self.assertAlmostEqual(values["close_to_ema12"], 100 / 96 - 1)
        self.assertAlmostEqual(values["macd_to_close"], 0.02)
        self.assertEqual(values["rsi14"], 45)
        self.assertEqual(values["volume_vs_prior_session"], 1)
        self.assertEqual(values["prior_positive_rate"], 0.5)
        self.assertEqual(values["prior_exit_drawdown"], 2)
        self.assertEqual(values["prior_completed_count"], 2)
        self.assertEqual(labels.tolist(), [1, 0, 1])
        self.assertEqual(history.prior(last.profile_id, samples[0].exit_at), (None, None, 0))
        self.assertEqual(history.prior(last.profile_id, last.at + timedelta(days=400)), (None, None, 0))


if __name__ == "__main__":
    unittest.main()
