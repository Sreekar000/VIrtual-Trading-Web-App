import copy
from datetime import timedelta
from pathlib import Path
import tempfile
import time
import unittest

from fastapi.testclient import TestClient
import numpy as np

from ml_service.analysis import recommendations
from ml_service.app import create_app
from ml_service.dataset import InsufficientData, SCHEMA, profile_key, prepare, split_samples
from ml_service.features import FEATURES
from ml_service.inference import analyze
from ml_service.registry import ArtifactError, Registry
from ml_service.tests.fixtures import START, payload, profile, trade
from ml_service.training import evaluate, factories, train


class TrainingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.inputs = payload()
        cls.result = train(cls.inputs)

    def test_manually_calculated_metrics_and_single_class_auc(self):
        result = evaluate(np.array([0, 0, 1, 1]), [0.1, 0.8, 0.4, 0.9])
        self.assertEqual(result["confusionMatrix"], [[1, 1], [1, 1]])
        for key in ("accuracy", "precision", "recall", "f1"):
            self.assertEqual(result[key], 0.5)
        self.assertAlmostEqual(result["rocAuc"], 0.75)
        self.assertAlmostEqual(result["prAuc"], 5 / 6)
        self.assertAlmostEqual(result["brier"], 0.255)
        self.assertEqual(sum(row["count"] for row in result["calibration"]), 4)
        self.assertIsNone(evaluate(np.array([0, 0]), [0.2, 0.3])["rocAuc"])

    def test_real_estimators_walk_forward_and_optional_xgboost(self):
        report = self.result.report
        names = set(report["candidates"])
        self.assertTrue({"Logistic Regression", "Random Forest", "Majority baseline"} <= names)
        if "XGBoost" in factories()[0]:
            self.assertIn("XGBoost", names)
        self.assertIn(report["validationStatus"], {"PASSED_HOLDOUT_GATE", "RESEARCH_ONLY"})
        self.assertTrue(report["walkForward"])
        for fold in report["walkForward"]:
            self.assertLess(fold["training"]["lastOutcome"], fold["evaluation"]["firstDecision"])
            self.assertLess(fold["evaluation"]["lastOutcome"], report["dataset"]["splits"]["test"]["firstDecision"])
        self.assertEqual(tuple(self.result.artifact["features"]), FEATURES)

    def test_single_class_and_imbalanced_sets_with_insufficient_minority(self):
        for positive_frequency in (0, 1):
            data = payload([trade(index, net=9 if index < positive_frequency else -8) for index in range(180)])
            samples, summary = prepare(data)
            with self.assertRaises(InsufficientData):
                split_samples(samples, summary)

    def test_final_test_cannot_change_selection_or_training_preprocessing(self):
        inputs = copy.deepcopy(self.inputs)
        cutoff = self.result.report["dataset"]["splits"]["test"]["firstDecision"]
        for index, row in enumerate(inputs["runs"][0]["trades"]):
            if row["decision"]["date"] >= cutoff:
                # Flip test labels and radically change an observed test feature.
                new = trade(index, net=-row["outcome"]["netPnL"])
                row["outcome"] = new["outcome"]
                row["decision"]["technical"]["SMA"] = 4000
        changed = train(inputs)
        self.assertEqual(self.result.report["algorithm"], changed.report["algorithm"])
        self.assertEqual(self.result.report["candidates"], changed.report["candidates"])
        statistic = FEATURES.index("close_to_sma20")
        self.assertAlmostEqual(changed.artifact["model"][0].statistics_[statistic], 0.25)
        self.assertNotEqual(changed.report["finalTest"], self.result.report["finalTest"])

    def test_rule_filter_is_discovered_before_later_evidence_and_withheld_on_reversal(self):
        from dataclasses import replace
        samples, data = prepare(self.inputs)
        parts, _ = split_samples(samples, data)
        key = profile_key(profile())
        suggestion = recommendations(parts)[key]
        self.assertEqual(suggestion["validationStatus"], "HISTORICAL_FILTER_HOLDOUT")
        self.assertGreater(suggestion["test"]["returnDifference"], 0)
        reversed_outcomes = [
            replace(row, label=1 - row.label, outcome={**row.outcome, "netReturn": -row.outcome["netReturn"]})
            for row in parts["test"]
        ]
        self.assertFalse(recommendations({**parts, "test": reversed_outcomes}))

    def test_persistence_versions_inference_and_corrupt_artifacts(self):
        with tempfile.TemporaryDirectory() as path:
            registry = Registry(path)
            old = registry.publish("1", self.result)
            new = registry.publish("1", self.result)
            self.assertNotEqual(old["modelVersion"], new["modelVersion"])
            self.assertFalse(registry.list("2"))
            self.assertEqual(len(registry.list("1")), 2)
            with self.assertRaises(ArtifactError):
                registry.report("2", old["modelVersion"])
            self.assertNotIn("artifactChecksum", new)
            # Reload from disk through a separate registry instance.
            registry = Registry(path)
            report, artifact = registry.load("1", new["modelVersion"])
            self.assertEqual(report["featureSchema"], SCHEMA)
            self.assertEqual(tuple(artifact["features"]), FEATURES)
            request = {"featureSchema": SCHEMA, "profile": profile(), "decision": trade(200, net=8)["decision"]}
            self.assertEqual(analyze(registry, "2", request)["analysisStatus"], "MODEL_NOT_TRAINED")
            result = analyze(registry, "1", request)
            self.assertEqual(new["validationStatus"], "PASSED_HOLDOUT_GATE")
            self.assertEqual(result["analysisStatus"], "AVAILABLE")
            self.assertGreaterEqual(result["positiveOutcomeProbability"], 0)
            self.assertLessEqual(result["positiveOutcomeProbability"], 1)
            request["decision"]["technical"]["SMA"] = None
            self.assertEqual(analyze(registry, "1", request)["dataStatus"], "MISSING_TECHNICAL_FEATURES")
            request["decision"] = trade(179, net=8)["decision"]
            self.assertEqual(analyze(registry, "1", request)["dataStatus"], "MODEL_CONTAINS_LATER_OUTCOMES")
            request["decision"] = trade(200, net=8)["decision"]
            (Path(path) / "1" / new["modelVersion"] / "pipeline.joblib").write_bytes(b"corrupt")
            self.assertEqual(analyze(registry, "1", request)["analysisStatus"], "MODEL_UNAVAILABLE")

    def test_fastapi_owner_access_validation_and_training_job(self):
        with tempfile.TemporaryDirectory() as path:
            fixture = create_app(token="disposable-ml-test-token", artifact_dir=path)
            headers = {"Authorization": "Bearer disposable-ml-test-token", "X-ML-Owner": "1"}
            with TestClient(fixture) as client:
                self.assertEqual(client.get("/health").json(), {"status": "OK"})
                self.assertEqual(client.get("/models").status_code, 401)
                message = client.post("/dataset/validate", headers=headers, json=payload(count=4))
                self.assertEqual(message.json()["status"], "INSUFFICIENT_DATA")
                malformed = payload(count=1)
                malformed["runs"][0]["trades"][0]["decision"]["technical"]["future"] = 9
                self.assertEqual(client.post("/dataset/validate", headers=headers, json=malformed).status_code, 422)
                accepted = client.post("/training/run", headers=headers, json=payload(count=4))
                self.assertEqual(accepted.status_code, 202)
                job_id = accepted.json()["jobId"]
                self.assertEqual(client.get(f"/training/status/{job_id}", headers={**headers, "X-ML-Owner": "2"}).status_code, 404)
                for _ in range(100):
                    job = client.get(f"/training/status/{job_id}", headers=headers).json()
                    if job["status"] != "RUNNING":
                        break
                    time.sleep(0.02)
                self.assertEqual(job["status"], "INSUFFICIENT_DATA")
                self.assertEqual(client.post("/training/run", headers=headers, json=payload(count=4)).status_code, 429)

    def test_completed_and_interrupted_jobs_survive_service_restart(self):
        from datetime import datetime, timezone
        from ml_service.jobs import JobJournal
        owner = "1"
        completed = "a" * 32
        interrupted = "b" * 32
        with tempfile.TemporaryDirectory() as path:
            journal = JobJournal(path)
            started = datetime.now(timezone.utc).isoformat()
            journal.write(owner, {"jobId": completed, "startedAt": started, "status": "RUNNING"})
            model = Registry(path).publish(owner, self.result, job_id=completed)
            journal.write(owner, {"jobId": interrupted, "startedAt": started, "status": "RUNNING"})
            with TestClient(create_app(token="restart-test", artifact_dir=path)) as client:
                headers = {"Authorization": "Bearer restart-test", "X-ML-Owner": owner}
                done = client.get(f"/training/status/{completed}", headers=headers).json()
                self.assertEqual(done["status"], "COMPLETED")
                self.assertEqual(done["modelVersion"], model["modelVersion"])
                recovered = client.get(f"/training/status/{interrupted}", headers=headers).json()
                self.assertEqual(recovered["status"], "INTERRUPTED")
                self.assertEqual(client.get(f"/training/status/{interrupted}", headers={**headers, "X-ML-Owner": "2"}).status_code, 404)
                self.assertEqual(client.get("/training/latest", headers=headers).status_code, 200)
                self.assertEqual(client.post("/training/run", headers=headers, json=payload(count=4)).status_code, 429)


if __name__ == "__main__":
    unittest.main()
