"""Offline rankers. All methods share the same candidate and eligibility rules."""
from collections import Counter

import numpy as np

from pipeline_def import event_text, group_key, make_rows, parse_dt, tags_of


class MiniLM:
    """CPU inference with the published MiniLM tokenizer and ONNX checkpoint."""

    def __init__(self, model_dir):
        import onnxruntime
        from tokenizers import Tokenizer

        self.tokenizer = Tokenizer.from_file(str(model_dir / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=256)
        self.tokenizer.enable_padding()
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = 2
        self.session = onnxruntime.InferenceSession(
            str(model_dir / "model.onnx"), options, providers=["CPUExecutionProvider"]
        )

    def encode(self, texts):
        vectors = []
        for start in range(0, len(texts), 32):
            batch = self.tokenizer.encode_batch(texts[start:start + 32])
            mask = np.asarray([item.attention_mask for item in batch], dtype=np.int64)
            arrays = {
                "input_ids": np.asarray([item.ids for item in batch], dtype=np.int64),
                "token_type_ids": np.asarray([item.type_ids for item in batch], dtype=np.int64),
                "attention_mask": mask,
            }
            hidden = self.session.run(["last_hidden_state"], {
                item.name: arrays[item.name] for item in self.session.get_inputs()
            })[0]
            pooled = (hidden * mask[..., None]).sum(axis=1) / mask.sum(axis=1, keepdims=True)
            vectors.extend(pooled / np.linalg.norm(pooled, axis=1, keepdims=True).clip(min=1e-8))
        return np.asarray(vectors)


def rank(pool, scores, k=10, diversify=False):
    """Greedily penalize recurring titles and known organizers in the top results."""
    remaining = list(range(len(pool)))
    series, organizers = Counter(), Counter()
    keys = [
        (group_key(event), tuple(sorted(name.casefold() for name in (event.get("organizers") or []) if name)))
        for event in pool
    ]
    results = []
    while remaining and len(results) < k:
        def sort_key(i):
            title, organizer = keys[i]
            penalty = 0
            if diversify:
                penalty = min(series[title], 2) * 0.06 + min(organizers[organizer], 2) * 0.03
            return (-scores[i] + penalty, parse_dt(pool[i]["start_at"]), pool[i]["id"])

        selected = min(remaining, key=sort_key)
        remaining.remove(selected)
        results.append(pool[selected]["id"])
        title, organizer = keys[selected]
        if title:
            series[title] += 1
        if organizer:
            organizers[organizer] += 1
    return results


def score_profile(profile, candidates, saved, encoder, embeddings):
    interests = set(profile.get("interests") or [])
    saved_topics = set().union(*(tags_of(event) for event in saved))
    query = " ".join(filter(None, (" ".join(sorted(interests)), profile.get("free_text", "").strip())))
    # Average saved vectors independently so long event descriptions cannot truncate the query.
    signals = [embeddings[event["id"]] for event in saved]
    signals = ([encoder.encode([query])[0]] if query else []) + ([np.mean(signals, axis=0)] if signals else [])
    semantic = np.zeros(len(candidates))
    if signals:
        vector = np.mean(signals, axis=0)
        vector /= max(float(np.linalg.norm(vector)), 1e-8)
        semantic = np.asarray([embeddings[event["id"]] for event in candidates]) @ vector
        semantic = np.clip(semantic, 0, 1)

    features = [tags_of(event) for event in candidates]
    interest = np.array([len(tags & interests) / max(1, len(interests)) for tags in features])
    history = np.array([len(tags & saved_topics) / max(1, len(tags | saved_topics)) for tags in features])
    # Set weights before viewing the review window. They remain fixed for the pilot.
    weights = np.array([0.75 * bool(signals), 0.15 * bool(interests), 0.10 * bool(saved_topics)])
    hybrid = (weights @ np.stack([semantic, interest, history])) / max(weights.sum(), 1e-8)
    return semantic, interest, history, hybrid, bool(weights.sum())


def rank_profile(profile, pool, bundle, encoder, embeddings):
    catalog = bundle["catalog"]
    saved_ids = set(profile.get("saved_ids") or [])
    saved = [event for event in catalog if event["id"] in saved_ids]
    rows = [row for row in make_rows(profile, pool, catalog)
            if row["event"]["id"] not in saved_ids
            and (row["event"].get("tags") or {}).get("audience_restricted") != "yes"]
    if not rows:
        return {name: [] for name in ("deployed_logistic", "rules", "embedding", "hybrid")}
    candidates = [row["event"] for row in rows]

    semantic, interest, history, hybrid, has_signals = score_profile(profile, candidates, saved, encoder, embeddings)
    logistic = bundle["pipeline"].predict_proba(rows)[:, 1]
    return {
        "deployed_logistic": rank(candidates, logistic),
        "rules": rank(candidates, (2 * interest + history) / 3, diversify=True),
        "embedding": rank(candidates, semantic),
        "hybrid": rank(candidates, hybrid, diversify=has_signals),
    }
