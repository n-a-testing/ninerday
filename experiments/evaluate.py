"""Compare rankers on D3's week-later dry run or prepare and score a blind review."""
import argparse
import csv
import json
import math
from pathlib import Path
import random

import joblib

from experiments.hybrid_ranker import MiniLM, rank_profile
from experiments.personalized_ranker import TYPED_MATCH_FLOOR, CrossEncoder, rank_for_student, rank_shortlist
from pipeline_def import build_pool, event_text, group_key, parse_dt

ROOT = Path(__file__).resolve().parents[1]


def read_ratings(path, profile_col="profile_id", event_col="event_id"):
    ratings = {}
    with path.open(newline="", encoding="utf-8-sig") as source:
        for row in csv.DictReader(source):
            key = (row[profile_col], row[event_col])
            if row["rating"] not in ("0", "1", "2") or key in ratings:
                raise ValueError(f"Expected one rating of 0, 1 or 2 for {key}")
            ratings[key] = int(row["rating"])
    return ratings


def ndcg(gains, ideal):
    def dcg(values):
        return sum((2**rating - 1) / math.log2(i + 2) for i, rating in enumerate(values[:10]))

    target = dcg(sorted(ideal, reverse=True))
    return dcg(gains) / target if target else None


def metrics(rankings, ratings, event_groups):
    summary = {}
    for method in next(iter(rankings.values())):
        scores, judged, total, repeats = [], 0, 0, 0
        for profile, methods in rankings.items():
            known = {event: value for (owner, event), value in ratings.items() if owner == profile}
            top = methods[method]
            result = ndcg([known.get(event, 0) for event in top], list(known.values()))
            if result is not None:
                scores.append(result)
            groups = [event_groups[event] or event for event in top]
            repeats += len(groups) - len(set(groups))
            judged += sum(event in known for event in top)
            total += len(top)
        summary[method] = {
            "ndcg_at_10": round(sum(scores) / len(scores), 4) if scores else None,
            "profiles_with_positive_judgments": len(scores),
            "judged_in_top_10": judged,
            "total_in_top_10": total,
            "repeated_series_in_top_10": repeats,
        }
    return summary


def prepare_review(directory, profiles, events, rankings):
    directory.mkdir(parents=True, exist_ok=False)
    keys = {}
    with (directory / "blind-student-ratings.csv").open("w", newline="", encoding="utf-8") as output:
        writer = csv.writer(output)
        writer.writerow(["profile", "review_id", "interests", "preferences", "saved_events", "event", "starts_at", "description", "rating"])
        rng = random.Random(3602)
        for profile in profiles:
            pid = profile["profile_id"]
            pooled = sorted({event for results in rankings[pid].values() for event in results})
            rng.shuffle(pooled)
            for i, event_id in enumerate(pooled, start=1):
                key = f"{pid}-{i:02d}"
                keys[key] = [pid, event_id]
                event = events[event_id]
                saved_titles = [events[item]["title"] for item in profile["saved_ids"] if item in events]
                # Public event content may begin with characters spreadsheets interpret as formulas.
                cells = [pid, key, ", ".join(profile["interests"]), profile["free_text"],
                         "; ".join(saved_titles), event["title"], event["start_at"], event.get("description") or ""]
                writer.writerow([
                    "'" + value if value and value.lstrip().startswith(("=", "+", "-", "@")) else value
                    for value in cells
                ] + [""])
    groups = {event: group_key(events[event]) for _, event in keys.values()}
    (directory / "private-ranking-key.json").write_text(
        json.dumps({"keys": keys, "rankings": rankings, "event_groups": groups}, indent=2) + "\n"
    )


def read_review(key_path, ratings_path):
    key = json.loads(key_path.read_text())
    ratings = read_ratings(ratings_path, "profile", "review_id")
    reviewed = {pid for pid, _ in ratings}
    expected = {(pid, review_id) for review_id, (pid, _) in key["keys"].items() if pid in reviewed}
    if not ratings or set(ratings) != expected:
        raise ValueError(f"Expected the complete review packet: {len(expected - ratings.keys())} missing, "
                         f"{len(ratings.keys() - expected)} unexpected rows")
    return metrics({pid: key["rankings"][pid] for pid in reviewed}, {
        tuple(key["keys"][review_id]): rating for (_, review_id), rating in ratings.items()
    }, key["event_groups"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    run = modes.add_parser("run")
    run.add_argument("--model-dir", type=Path, required=True)
    run.add_argument("--d3-repo", type=Path, required=True)
    run.add_argument("--review-dir", type=Path)
    run.add_argument("--cross-encoder-dir", type=Path)
    score = modes.add_parser("score-review")
    score.add_argument("--key", type=Path, required=True)
    score.add_argument("--ratings", type=Path, required=True)
    args = parser.parse_args()
    if args.mode == "score-review":
        print(json.dumps(read_review(args.key, args.ratings), indent=2))
        return

    bundle = joblib.load(ROOT / "pipeline.joblib")
    catalog = bundle["catalog"]
    reserved = {row["event_id"] for row in json.loads((ROOT / "data/split_manifest.json").read_text())
                if row["split"] == "test"}
    assert not reserved.intersection(event["id"] for event in catalog), "Reserved events in catalog"
    profiles = json.loads((ROOT / "data/profiles.json").read_text())
    profiles = [dict(profile, as_of="2026-11-22", profile_id=profile["profile_id"] + "_t2") for profile in profiles]
    pool = build_pool(catalog, parse_dt("2026-11-22"))
    events = {event["id"]: event for event in catalog}
    to_encode = sorted({event["id"] for event in pool} |
                       {saved for profile in profiles for saved in profile["saved_ids"] if saved in events})
    encoder = MiniLM(args.model_dir)
    vectors = encoder.encode([event_text(events[event]) for event in to_encode])
    embeddings = dict(zip(to_encode, vectors, strict=True))
    rankings = {p["profile_id"]: rank_profile(p, pool, bundle, encoder, embeddings) for p in profiles}
    reranker = CrossEncoder(args.cross_encoder_dir) if args.cross_encoder_dir else None
    for profile in profiles:
        saved_ids = set(profile["saved_ids"])
        eligible = [event for event in pool if event["id"] not in saved_ids
                    and (event.get("tags") or {}).get("audience_restricted") != "yes"]
        methods = rankings[profile["profile_id"]]
        methods["date_order"] = [event["id"] for event in eligible[:10]]
        history = [events[event_id] for event_id in profile["saved_ids"] if event_id in events]
        methods["embedding_with_match_guard"] = rank_for_student(
            profile, eligible, history, encoder, embeddings, min_similarity=TYPED_MATCH_FLOOR
        )
        if reranker:
            methods.update(rank_shortlist(profile, eligible, history, encoder, embeddings, reranker))
    ratings = read_ratings(args.d3_repo / "data/judgments_t2.csv")
    # Restricted or saved events are ineligible for every method, including the ideal ordering.
    eligible = {event["id"] for event in pool if (event.get("tags") or {}).get("audience_restricted") != "yes"}
    saved_by_profile = {p["profile_id"]: set(p["saved_ids"]) for p in profiles}
    ratings = {(profile, event): rating for (profile, event), rating in ratings.items()
               if profile in saved_by_profile and event in eligible - saved_by_profile[profile]}
    print(json.dumps({
        "window": "2026-11-22, 14 days",
        "profiles": len(profiles),
        "pool_before_profile_filters": len(pool),
        "rating_count": len(ratings),
        "typed_match_floor": TYPED_MATCH_FLOOR,
        "label_source": "D3 Claude-assigned judgments, with carry-over. Unjudged items score zero.",
        "result": metrics(rankings, ratings, {event["id"]: group_key(event) for event in pool}),
    }, indent=2))
    if args.review_dir:
        prepare_review(args.review_dir, profiles, events, rankings)


if __name__ == "__main__":
    main()
