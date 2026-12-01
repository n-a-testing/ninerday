# NinerDay ranking pilot

See [filtered personalized recommendations](filtered-personalization.md) for the filter-first prototype and cross-encoder comparison.

This offline experiment compares the shipped logistic model with topic rules, MiniLM sentence similarity, and a hybrid. The hybrid combines semantic similarity (75%), interest-topic matches (15%), and overlap with saved-event topics (10%). Available signals are renormalized, and a small penalty moves repeat series and organizers down the results. The weights were fixed for this replay. The app and API continue to use the shipped model.

## Reproduce the replay

From the NinerDay repository root, use the Python 3.12 environment that can already load `pipeline.joblib`. Install the optional experiment dependencies and download the pinned model release.

```sh
python -m pip install -r experiments/requirements.txt
git clone https://github.com/onlytvisha/charlotte-events-model-eval.git ../ninerday-d3
git -C ../ninerday-d3 checkout --detach 078c5a99e0868497c1febdd9c79a5488ac985fa8
mkdir -p /tmp/ninerday-minilm
model=https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/1110a243fdf4706b3f48f1d95db1a4f5529b4d41
curl -fL "$model/tokenizer.json" -o /tmp/ninerday-minilm/tokenizer.json
curl -fL "$model/onnx/model.onnx" -o /tmp/ninerday-minilm/model.onnx
shasum -a 256 -c <<'CHECKSUMS'
be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037  /tmp/ninerday-minilm/tokenizer.json
6fd5d72fe4589f189f8ebc006442dbb529bb7ce38f8082112682524616046452  /tmp/ninerday-minilm/model.onnx
CHECKSUMS
python -m experiments.evaluate run --model-dir /tmp/ninerday-minilm --d3-repo ../ninerday-d3 --review-dir /tmp/ninerday-review
```

The [replay results](week-later-results.json) use the November 22 D3 retrospective window, 12 synthetic profiles, and 340 eligible Claude-assigned ratings, including carry-over. All methods rank the same eligible events per profile. Reserved D6 events, known restricted events, and events already saved by the profile are excluded. Unjudged events count as zero in this dry run. The report lists top-ten judgment coverage because it differs by method. The results measure ranking on these labels. Some labels also appear in the earlier training window.

## Run a blind student review

Share `blind-student-ratings.csv` with students. Hold back `private-ranking-key.json`, which maps each shuffled row to the scoring methods. The cards describe historical campus events and fictional scenarios. Each reviewer can filter the sheet to one profile and rate every event for that scenario.

| Rating | Question |
| --- | --- |
| 0 | Would you skip this recommendation for the profile? |
| 1 | Would you consider it? |
| 2 | Would you want it near the top? |

Collect the completed profile rows into one CSV with the original column names. Leave other profiles' rows out of the returned CSV. Do not collect names, emails, or attendance information. If two students rate the same scenario, score their files separately so disagreements remain visible.

```sh
python -m experiments.evaluate score-review --key /tmp/ninerday-review/private-ranking-key.json --ratings /path/to/completed-ratings.csv
```

The evaluator rejects a partially rated profile and reports nDCG@10 and repeated series counts. Use these results to choose between relevance and variety. A subsequent review with new events and actual student preferences would test how well the choice generalizes.
