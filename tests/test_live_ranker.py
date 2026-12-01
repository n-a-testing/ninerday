import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import numpy as np
from fastapi.testclient import TestClient

from live_ranker import EventEmbeddings
import serve


class TinyEncoder:
    def __init__(self):
        self.calls = []

    def encode(self, texts):
        self.calls.append(texts)
        return np.array([[1.0, 0.0] if "code" in text.lower() else [0.0, 1.0] for text in texts])


class LiveRankingTests(unittest.TestCase):
    def test_personalized_api_uses_hybrid_and_returns_grounded_reason(self):
        start = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
        events = [
            {"id": key, "title": title, "description": "", "source_id": "campusevents",
             "start_at": start, "status": "active", "tags": {"topics": topics}}
            for key, title, topics in [
                ("student-code", "Code Night", ["technology"]),
                ("student-club", "Book Club", ["culture"]),
            ]
        ]
        encoder = TinyEncoder()
        response_body = {"sources": {"campusevents": start}, "events": events}
        with patch.dict("os.environ", {"MINILM_MODEL_DIR": "/model"}), \
             patch("serve.current_window", return_value=response_body), \
             patch("serve.load_ranker", return_value=EventEmbeddings(encoder)):
            client = TestClient(serve.app)
            for _ in range(2):
                response = client.post("/live/recommendations", json={
                    "interests": ["technology"], "free_text": "code", "limit": 1,
                })
                self.assertEqual(response.status_code, 200)
                result = response.json()
                self.assertEqual(result["model"], "minilm_hybrid")
                self.assertEqual(result["results"][0]["event_id"], "student-code")
                self.assertEqual(result["results"][0]["match_reason"], "Matches your interests in technology.")
        self.assertCountEqual(encoder.calls[0], ["Code Night ", "Book Club "])
        self.assertEqual(encoder.calls[1:], [["technology code"], ["technology code"]])
