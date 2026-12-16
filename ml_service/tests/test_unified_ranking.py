from copy import deepcopy
from pathlib import Path
import tempfile
import unittest
import numpy as np

from test_unified_patterns import sample
from ml_service.registry import Registry, ArtifactError
from ml_service.training import TrainingResult
from ml_service.unified.data import market
from ml_service.unified.ranking import (FEATURES, SCHEMA, STRATEGIES, evidence, independent, inputs, label_groups,
                                        ranking, split_groups, top_hit, train)


def fixture():
    payload = sample(730)
    payload["fingerprint"] = "a" * 64
    payload["samples"] = [
        {"anchor": anchor, "buyHold": float(np.sin(anchor / 14)), "outcomes": [
            {"strategyId": name, "net": float(np.sin(anchor / 9 + index) + (index - 5) / 20), "trades": 1,
             "wins": int(np.sin(anchor / 9 + index) > 0), "grossProfit": 40, "grossLoss": 35, "drawdown": 1.5}
            for index, name in enumerate(STRATEGIES)
        ]} for anchor in range(140, 705, 5)
    ]
    return payload


class RankingTests(unittest.TestCase):
    def test_group_purge_and_features_ignore_labels_whose_windows_are_open(self):
        payload = fixture()
        data = market(payload)
        groups = label_groups(payload, data)
        training, validation, test = split_groups(groups)
        self.assertLess(training[-1].anchor + 21, validation[0].anchor)
        self.assertLess(validation[-1].anchor + 21, test[0].anchor)
        indexes = independent(groups)
        self.assertTrue(all(groups[b].anchor > groups[a].anchor + 21 for a, b in zip(indexes, indexes[1:])))
        self.assertAlmostEqual(top_hit(np.array([1, 1, 0]), np.array([.5, .5, .5]), 1), 2 / 3)
        anchor = groups[8].anchor
        changed = deepcopy(payload)
        for group in changed["samples"]:
            if group["anchor"] + 21 >= anchor:
                group["outcomes"][0]["net"] = 123
        np.testing.assert_array_equal(inputs(data, groups, [anchor], [None]),
                                      inputs(data, label_groups(changed, data), [anchor], [None]))

    def test_historical_ranking_and_artifact_roundtrip(self):
        payload = fixture()
        with tempfile.TemporaryDirectory() as directory:
            registry = Registry(Path(directory), schema=SCHEMA, features=FEATURES, prefix="s1",
                                prediction_method="predict")
            fallback = ranking(payload, registry, "10")
            self.assertEqual(fallback["status"], "HISTORICAL_ONLY")
            self.assertEqual(len(fallback["rankings"]), 11)
            self.assertTrue(all(row["predictedNet"] is None for row in fallback["rankings"]))
            result = train(payload)
            approved = evidence(result.report["validation"], result.report["baselines"]["validation"])
            if result.report["validationStatus"] == "APPROVED":
                self.assertTrue(approved)
            version = registry.publish("10", result)["modelVersion"]
            self.assertIsNotNone(registry.load("10", version)[1]["model"])
            with self.assertRaises(ArtifactError):
                registry.load("11", version)
            # A synthetic approval exercises rendering data and contributions only.
            registry.publish("12", TrainingResult(
                {**result.report, "validationStatus": "APPROVED"}, result.artifact
            ))
            supported = ranking(payload, registry, "12")
            self.assertEqual(supported["status"], "PREDICTIVE")
            self.assertTrue(all(item["predictedNet"] is not None for item in supported["rankings"]))
            self.assertTrue(all(item["drivers"] for item in supported["rankings"] if item["strategyId"] != "cash"))
