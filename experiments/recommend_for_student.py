"""Run the experimental filtered ranker on the frozen, non-reserved event catalog."""
import argparse
import json
from pathlib import Path

import joblib

from experiments.hybrid_ranker import MiniLM
from experiments.personalized_ranker import (
    CrossEncoder, EventFilters, eligible_events, preference_query,
    rank_for_student, rank_shortlist,
)
from pipeline_def import TOPICS, event_text, parse_dt, tags_of


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", type=Path, required=True, help="MiniLM embedding checkpoint")
    parser.add_argument("--cross-encoder-dir", type=Path, help="Optional experimental second-pass ranker")
    parser.add_argument("--as-of", required=True, help="Start of the snapshot window, ISO date or timestamp")
    parser.add_argument("--before", help="Optional exclusive end of the window, ISO date or timestamp")
    parser.add_argument("--query", default="", help="What the student would like to find")
    parser.add_argument("--interest", action="append", choices=TOPICS, default=[])
    parser.add_argument("--topic", action="append", choices=TOPICS, default=[],
                        help="Require at least one of the selected tags")
    parser.add_argument("--saved-id", action="append", default=[])
    parser.add_argument("--venue", default="")
    parser.add_argument("--free-admission", action="store_true")
    parser.add_argument("--limit", type=int, default=5)
    parser.add_argument("--min-similarity", type=float, default=0.0,
                        help="Minimum cosine similarity for typed requests (0 disables the guard)")
    args = parser.parse_args()
    if not 1 <= args.limit <= 50:
        parser.error("--limit must be between 1 and 50")
    if not 0 <= args.min_similarity <= 1:
        parser.error("--min-similarity must be between 0 and 1")
    as_of = parse_dt(args.as_of)
    before = parse_dt(args.before) if args.before else None
    if before and before <= as_of:
        parser.error("--before must be after --as-of")
    root = Path(__file__).resolve().parents[1]
    catalog = joblib.load(root / "pipeline.joblib")["catalog"]
    by_id = {event["id"]: event for event in catalog}
    saved = [by_id[event_id] for event_id in dict.fromkeys(args.saved_id) if event_id in by_id]
    profile = {"as_of": as_of.isoformat(), "free_text": args.query, "interests": args.interest,
               "saved_ids": args.saved_id}
    pool = eligible_events(catalog, profile, EventFilters(before, args.venue, tuple(args.topic),
                                                          args.free_admission))
    if pool and preference_query(profile, saved):
        encoder = MiniLM(args.model_dir)
        texts = [event_text(event) for event in pool + saved]
        embeddings = dict(zip((event["id"] for event in pool + saved), encoder.encode(texts), strict=True))
        if args.cross_encoder_dir:
            order = rank_shortlist(profile, pool, saved, encoder, embeddings,
                                   CrossEncoder(args.cross_encoder_dir), args.limit, args.min_similarity)["semantic_reranked"]
            method = "semantic_reranked"
        else:
            order = rank_for_student(profile, pool, saved, encoder, embeddings, args.limit, args.min_similarity)
            method = "semantic"
    else:
        order = [event["id"] for event in pool[:args.limit]]
        method = "date_order"

    events = [{**{key: by_id[event_id].get(key) for key in ("id", "title", "start_at", "location", "url")},
               "matching_interests": sorted(tags_of(by_id[event_id]).intersection(args.interest))}
              for event_id in order]
    print(json.dumps({"source": "frozen event snapshot", "method": method, "eligible": len(pool),
                      "results": events,
                      "status": "ok" if events else "no_close_matches" if pool else "no_eligible_events"}, indent=2))


if __name__ == "__main__":
    main()
