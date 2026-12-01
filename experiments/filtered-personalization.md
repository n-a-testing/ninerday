# Filtered personalized recommendations

For You can filter the catalog first and then rank the eligible events by semantic similarity to a student profile. The profile combines the student’s preference text, interests, and saved events. MiniLM embeds the profile and the catalog text. Two students with different profiles can get different rankings over the same catalog. The date bounds, venue, required topic tags, and known free admission are optional filters. Each selected filter is applied before ranking. An empty profile uses date order.

The prototype runs locally on the shipped artifact’s frozen event catalog. It does not fit the artifact, modify the app’s live recommendation path, or use reserved D6 events.

## Run a recommendation

Use the Python 3.12 environment, experiment dependencies, and MiniLM checkpoint in [the pilot setup](README.md). The start date defines the 14-day snapshot window. A supplied end is exclusive and can shorten the window. Date-only values are interpreted in UTC. The topic filter matches at least one selected tag. Multiple interests are preference signals. The free admission filter requires an explicit free-admission tag. It does not infer the price of an event.

```sh
python -m experiments.recommend_for_student \
  --model-dir /tmp/ninerday-minilm \
  --as-of 2026-11-22 --before 2026-11-29 \
  --interest technology --query "beginner Python or software development workshops" \
  --limit 5
```

Add `--topic academic`, `--venue "Student Union"`, `--free-admission`, or repeat `--saved-id ID` to try different constraints and history. To return only stronger semantic matches for a typed request, pass `--min-similarity 0.40`. That mode returns an empty list if nothing crosses the threshold. The score is cosine similarity, not a calibrated relevance probability. Explanations returned by the CLI include event topics that actually overlap the student’s selected interests.

## Evaluation and second-pass comparison

The [benchmark](filtered-personalization-results.json) compares date order, the shipped logistic model, the existing topic rules and hybrid, standalone MiniLM, and two approaches that rerank the best 40 semantic matches with an MS MARCO cross-encoder. One reranker uses only the cross-encoder order. The other combines both orders with reciprocal rank fusion. It uses no new training labels.

Standalone MiniLM scored 0.7101 nDCG@10. Rank fusion scored 0.7082, the cross-encoder alone 0.5956, and deployed logistic regression 0.4001. The standalone MiniLM mode is the default because it had the highest score in this run and avoids the extra pairwise inference. Applying a 0.40 similarity guard cut the list to 39 of 120 possible results and reduced nDCG@10 to 0.2933. The guard remains opt-in for narrow searches where fewer results are acceptable. The comparison spans 12 synthetic profiles and 340 AI-assigned relevance judgments in the D3 week-later replay. Unjudged events count as zero, and judged coverage differs across methods. The benchmark compares ranking on those judgments. It provides no direct evidence of attendance or live student satisfaction.

To reproduce the second-pass comparison, use the pilot setup and download the pinned cross-encoder checkpoint. The optional `--cross-encoder-dir` flag can also be passed to the recommendation CLI to run rank fusion.

```sh
mkdir -p /tmp/ninerday-cross
model=https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2/resolve/233902d25c440f23af6f7d6e94d2946bac0bee0a
curl -fL "$model/tokenizer.json" -o /tmp/ninerday-cross/tokenizer.json
curl -fL "$model/onnx/model.onnx" -o /tmp/ninerday-cross/model.onnx
shasum -a 256 -c <<'CHECKSUMS'
d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66  /tmp/ninerday-cross/tokenizer.json
5d3e70fd0c9ff14b9b5169a51e957b7a9c74897afd0a35ce4bd318150c1d4d4a  /tmp/ninerday-cross/model.onnx
CHECKSUMS
python -m experiments.evaluate run --model-dir /tmp/ninerday-minilm \
  --cross-encoder-dir /tmp/ninerday-cross --d3-repo ../ninerday-d3
```
