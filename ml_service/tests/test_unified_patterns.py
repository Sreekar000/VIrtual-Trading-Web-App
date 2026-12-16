from datetime import date, timedelta
import unittest
import numpy as np
from ml_service.unified.data import market, FEATURES
from ml_service.unified.patterns import matches, pattern_report


def sample(size=420):
    return {"symbol": "TCS.NS", "years": 5, "observations": [
        {"date": (date(2024, 1, 1) + timedelta(days=index)).isoformat(), "segment": int(index >= 80),
         "close": float(100 + index / 6 + np.cos(index / 12) * 7),
         "features": [float(np.sin(index / (6 + col))) for col in range(len(FEATURES))]}
        for index in range(size)
    ]}


class Patterns(unittest.TestCase):
    def test_only_mature_nonoverlapping_neighbors(self):
        data = market(sample())
        anchor = 300
        nearest, _, pool = matches(data, anchor)
        self.assertTrue(nearest)
        self.assertTrue(all(index + 21 < anchor for index in pool))
        self.assertTrue(all(abs(a - b) > 21 for i, (a, _) in enumerate(nearest) for b, _ in nearest[i+1:]))
        baseline = nearest.copy()
        data.features[anchor + 1:] *= 99
        self.assertEqual(matches(data, anchor)[0], baseline)
        self.assertTrue(np.isnan(data.outcomes[79, -1]))
        report = pattern_report(data)
        self.assertTrue(report["validation"])
        for item in report["statistics"]:
            self.assertAlmostEqual(item["positive"] + item["negative"] + item["neutral"], 1)
