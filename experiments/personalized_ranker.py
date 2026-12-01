"""Filter eligible events, retrieve semantic matches, and rerank the shortlist."""

from dataclasses import dataclass
from datetime import datetime

import numpy as np

from experiments.hybrid_ranker import rank, score_profile
from pipeline_def import build_pool, event_text, parse_dt, tags_of


TYPED_MATCH_FLOOR = 0.40


@dataclass(frozen=True)
class EventFilters:
    """Ends are exclusive; a venue is a case-insensitive substring."""

    before: datetime | None = None
    venue: str = ""
    topics: tuple[str, ...] = ()
    free_admission_only: bool = False

    def allows(self, event):
        tags = event.get("tags") or {}
        return (
            tags.get("audience_restricted") != "yes"
            and (self.before is None or parse_dt(event["start_at"]) < self.before)
            and self.venue.strip().casefold() in (event.get("location") or "").casefold()
            and (not self.topics or bool(tags_of(event).intersection(self.topics)))
            and (not self.free_admission_only or tags.get("free_admission") == "yes")
        )


class CrossEncoder:
    """Score a preference and an event together with a frozen MiniLM checkpoint."""

    def __init__(self, model_dir):
        import onnxruntime
        from tokenizers import Tokenizer

        self.tokenizer = Tokenizer.from_file(str(model_dir / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=256, strategy="longest_first")
        self.tokenizer.enable_padding()
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = 2
        self.session = onnxruntime.InferenceSession(
            str(model_dir / "model.onnx"), options, providers=["CPUExecutionProvider"]
        )
        self.input_names = {item.name for item in self.session.get_inputs()}

    def score(self, query, documents):
        scores = []
        pairs = [(query, document) for document in documents]
        for start in range(0, len(pairs), 16):
            tokens = self.tokenizer.encode_batch(pairs[start:start + 16])
            inputs = {
                name: np.asarray([getattr(item, field) for item in tokens], dtype=np.int64)
                for name, field in (("input_ids", "ids"), ("attention_mask", "attention_mask"),
                                    ("token_type_ids", "type_ids"))
                if name in self.input_names
            }
            logits = self.session.run(["logits"], inputs)[0].reshape(-1)
            if logits.size != len(tokens) or not np.isfinite(logits).all():
                raise ValueError("Cross-encoder returned invalid scores")
            scores.extend(logits.tolist())
        return scores


def eligible_events(catalog, profile, filters=EventFilters()):
    return build_pool(
        (event for event in catalog if filters.allows(event)),
        parse_dt(profile["as_of"]),
        excluded=set(profile.get("saved_ids") or ()),
    )


def preference_query(profile, saved):
    interests = ", ".join(profile.get("interests") or ())
    free_text = (profile.get("free_text") or "").strip()
    examples = "; ".join(event["title"] for event in saved[:3] if event.get("title"))
    return " ".join(filter(None, (
        free_text,
        f"Interested in {interests}." if interests else "",
        f"Saved events include {examples}." if examples else "",
    )))


def rank_for_student(profile, pool, saved, encoder, embeddings, limit=10, min_similarity=0.0):
    """Rank by semantic similarity, using date order when the profile is empty."""
    if not pool or not preference_query(profile, saved):
        return [event["id"] for event in pool[:limit]]
    semantic, _, _, _, _ = score_profile(profile, pool, saved, encoder, embeddings)
    if (profile.get("free_text") or "").strip():
        kept = [(event, value) for event, value in zip(pool, semantic, strict=True) if value >= min_similarity]
        if not kept:
            return []
        pool, semantic = zip(*kept)
    return rank(pool, semantic, k=limit)


def rank_shortlist(profile, pool, saved, encoder, embeddings, cross_encoder, limit=10, min_similarity=0.0):
    """Check the 40 strongest semantic matches, or more when the requested list is larger."""
    query = preference_query(profile, saved)
    if not pool or not query:
        upcoming = [event["id"] for event in pool[:limit]]
        return {"cross_encoder": upcoming, "semantic_reranked": upcoming}

    by_id = {event["id"]: event for event in pool}
    retrieved = rank_for_student(profile, pool, saved, encoder, embeddings, limit=max(40, limit),
                                 min_similarity=min_similarity)
    if not retrieved:
        return {"cross_encoder": [], "semantic_reranked": []}
    candidates = [by_id[event_id] for event_id in retrieved]
    # The cross-encoder sees the listing text and a bounded amount of preference history.
    scores = cross_encoder.score(query, [event_text(event) for event in candidates])
    cross_order = rank(candidates, scores, k=len(candidates))
    cross_ranks = {event_id: index for index, event_id in enumerate(cross_order, start=1)}
    # Fuse rankings to keep pretrained relevance and semantic similarity on the same scale.
    fusion_scores = [
        1 / (60 + index) + 1 / (60 + cross_ranks[event_id])
        for index, event_id in enumerate(retrieved, start=1)
    ]
    return {
        "cross_encoder": cross_order[:limit],
        "semantic_reranked": rank(candidates, fusion_scores, k=limit),
    }
