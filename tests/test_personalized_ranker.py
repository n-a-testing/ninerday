import unittest

import numpy as np

from experiments.personalized_ranker import EventFilters, eligible_events, rank_for_student, rank_shortlist
from pipeline_def import parse_dt


def event(key, title, **updates):
    return {"id": key, "title": title, "start_at": "2026-11-24", "status": "active",
            "location": "Union Room", "tags": {"topics": ["academic"], "free_admission": "yes"}, **updates}


class PersonalizedRankerTests(unittest.TestCase):
    def test_filters_run_before_deduplication_and_ranking(self):
        bad = dict(event("other", "Python class"), location="Other building", duplicate_key="copied")
        good = dict(event("union", "Python class"), duplicate_key="copied")
        restricted = event("restricted", "Private class", tags={"audience_restricted": "yes"})
        late = dict(event("late", "Late class"), start_at="2026-11-25")
        saved = event("saved", "Saved class")
        profile = {"as_of": "2026-11-22", "saved_ids": ["saved"]}
        pool = eligible_events([bad, good, restricted, late, saved], profile,
                               EventFilters(parse_dt("2026-11-25"), "union", ("academic",), True))
        self.assertEqual([candidate["id"] for candidate in pool], ["union"])

    def test_same_candidate_pool_can_rank_differently_by_student(self):
        class Embedder:
            def encode(self, texts):
                return [[1.0, 0.0] if "python" in title else [0.0, 1.0] for title in texts]

        class Reranker:
            def score(self, query, texts):
                return [int(query in text.lower()) for text in texts]

        pool = [event("a", "Python Basics"), event("b", "Basketball Game")]
        embeddings = {"a": np.array([1, 0]), "b": np.array([0, 1])}
        for query, expected in (("python", "a"), ("basketball", "b")):
            results = rank_shortlist({"free_text": query}, pool, [], Embedder(), embeddings, Reranker())
            self.assertEqual(rank_for_student({"free_text": query}, pool, [], Embedder(), embeddings)[0], expected)
            self.assertEqual(results["cross_encoder"][0], expected)
            self.assertEqual(results["semantic_reranked"][0], expected)

    def test_weak_typed_matches_return_empty_instead_of_unrelated_events(self):
        class Embedder:
            def encode(self, texts):
                return np.array([[1.0, 0.0]])

        pool = [event("a", "Concert")]
        self.assertEqual(rank_for_student({"free_text": "Python"}, pool, [], Embedder(),
                                          {"a": np.array([0.0, 1.0])}, min_similarity=0.35), [])

    def test_cold_start_uses_date_order_without_loading_models(self):
        pool = [event("a", "Python Basics"), event("b", "Basketball Game")]
        result = rank_shortlist({}, pool, [], None, {}, None, limit=1)
        self.assertEqual(result["semantic_reranked"], ["a"])
