import unittest
import numpy as np
from ml_service.unified.data import market
from ml_service.unified.regimes import past_contexts, regime_report
from test_unified_patterns import sample


class Regimes(unittest.TestCase):
    def test_fit_reproducible_and_only_prior_data_used_for_training_features(self):
        data = market(sample(650))
        baseline = list(past_contexts(data, [220, 300, 399]))
        data.features[400:] *= 10
        self.assertEqual(list(past_contexts(data, [220, 300, 399])), baseline)
        report = regime_report(data)
        self.assertEqual(report["status"], "AVAILABLE")
        self.assertLess(report["trainingThrough"], report["asOf"])
        self.assertEqual(report["timeline"], regime_report(data)["timeline"])
        self.assertEqual(sum(row["count"] for row in report["clusters"]), report["classified"])
        self.assertTrue(np.isfinite(report["separation"]))

    def test_flat_degenerate_market_has_no_regime(self):
        data = market(sample())
        data.features[:] = 0
        self.assertEqual(regime_report(data)["status"], "INSUFFICIENT_DATA")
