"""MiniLM personalization for the live feed. The submitted D4 artifact is independent."""
from collections import OrderedDict
from functools import lru_cache
from pathlib import Path
from threading import Lock

from experiments.hybrid_ranker import MiniLM, rank, score_profile
from pipeline_def import build_pool, event_text, parse_dt, tags_of


class EventEmbeddings:
    def __init__(self, encoder, capacity=1024):
        self.encoder = encoder
        self.capacity = capacity
        self.cache = OrderedDict()
        self.lock = Lock()

    def for_events(self, events):
        texts = {event["id"]: event_text(event)[:4000] for event in events}
        with self.lock:
            by_text = {}
            missing = []
            for value in dict.fromkeys(texts.values()):
                if value in self.cache:
                    by_text[value] = self.cache[value]
                    self.cache.move_to_end(value)
                else:
                    missing.append(value)
            if missing:
                for value, vector in zip(missing, self.encoder.encode(missing), strict=True):
                    self.cache[value] = by_text[value] = vector
            while len(self.cache) > self.capacity:
                self.cache.popitem(last=False)
        return {event_id: by_text[value] for event_id, value in texts.items()}


@lru_cache(maxsize=1)
def load_ranker(model_dir):
    return EventEmbeddings(MiniLM(Path(model_dir)))


def hybrid_recommendations(model, catalog, profile, limit):
    saved_ids = set(profile["saved_ids"])
    saved = [event for event in catalog if event["id"] in saved_ids]
    preference = profile["free_text"].strip()
    if not (saved or preference or profile["interests"]):
        return None
    pool = [
        event for event in build_pool(catalog, parse_dt(profile["as_of"]))
        if event["id"] not in saved_ids and (event.get("tags") or {}).get("audience_restricted") != "yes"
    ]
    if not pool:
        return []
    embeddings = model.for_events(pool + saved)
    semantic, _, _, scores, diversify = score_profile(profile, pool, saved, model.encoder, embeddings)
    order = rank(pool, scores, k=limit, diversify=diversify)
    by_id = {event["id"]: i for i, event in enumerate(pool)}
    interests = set(profile["interests"])
    saved_topics = set().union(*(tags_of(event) for event in saved))
    results = []
    for event_id in order:
        i = by_id[event_id]
        event = pool[i]
        topics = tags_of(event)
        direct = sorted(topics & interests)
        related = sorted(topics & saved_topics)
        if direct:
            reason = "Matches your interests in " + ", ".join(direct) + "."
        elif related:
            reason = "Shares topics with events you saved: " + ", ".join(related) + "."
        elif semantic[i] >= 0.30:
            reason = "The event description is similar to your preferences or saved events."
        else:
            reason = None
        results.append({
            "event_id": event_id, "title": event["title"], "start_at": event["start_at"],
            "location": event.get("location"), "url": event.get("url"), "source": event["source_id"],
            "topics": sorted(topics), "image_url": event.get("image_url"),
            "description": (event.get("description") or "")[:1800],
            "match_reason": reason,
        })
    return results
