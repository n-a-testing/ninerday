import csv
import tempfile
import unittest
from pathlib import Path

from experiments.evaluate import prepare_review, read_review
from experiments.hybrid_ranker import rank


class HybridExperimentTests(unittest.TestCase):
    def test_repeated_series_rerank(self):
        pool = [
            {"id": "first", "title": "Yoga (A)", "start_at": "2026-11-23"},
            {"id": "repeat", "title": "Yoga (B)", "start_at": "2026-11-24"},
            {"id": "different", "title": "Concert", "start_at": "2026-11-25"},
        ]
        self.assertEqual(rank(pool, [0.8, 0.79, 0.77], k=2), ["first", "repeat"])
        self.assertEqual(rank(pool, [0.8, 0.79, 0.77], k=2, diversify=True),
                         ["first", "different"])

    def test_blind_review_rejects_missing_ratings_and_accepts_one_complete_profile(self):
        profiles = [dict(profile_id=pid, interests=[], free_text="", saved_ids=[])
                    for pid in ("p1", "p2")]
        events = {event: {"title": event, "description": "", "start_at": "2026-11-23"}
                  for event in ("x", "y")}
        ranked = {pid: {"logistic": ["x", "y"], "hybrid": ["y", "x"]} for pid in ("p1", "p2")}
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp) / "review"
            prepare_review(directory, profiles, events, ranked)
            key = directory / "private-ranking-key.json"
            with (directory / "blind-student-ratings.csv").open(newline="") as source:
                packet = list(csv.DictReader(source))
            self.assertNotIn("method", packet[0])
            rows = [dict(row, rating="2" if row["event"] == "y" else "0")
                    for row in packet if row["profile"] == "p1"]
            answers = directory / "answers.csv"
            def write(rows_to_score):
                with answers.open("w", newline="") as output:
                    writer = csv.DictWriter(output, fieldnames=rows[0].keys())
                    writer.writeheader()
                    writer.writerows(rows_to_score)

            write(rows[:1])
            with self.assertRaises(ValueError):
                read_review(key, answers)
            write(rows)
            result = read_review(key, answers)
            self.assertEqual(result["hybrid"]["ndcg_at_10"], 1)
            self.assertLess(result["logistic"]["ndcg_at_10"], 1)
