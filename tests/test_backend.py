"""Quick checks without network, model download or MySQL. Run: python tests/test_backend.py"""
import os
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import torch
from backend.databases import result_row
from backend import gpu
from backend.sentiment_analysis import RobertaSentimentAnalyzer
from backend.text_processor import TextPreprocessor
from backend.trend_analysis import TrendAnalyzer


class FakeInputs(dict):
    def to(self, device):
        return self


def fake_analyzer():
    """The real class with a model that calls every text containing 'hate' negative."""
    analyzer = RobertaSentimentAnalyzer.__new__(RobertaSentimentAnalyzer)
    analyzer.device = torch.device("cpu")
    analyzer.labels = ["Negative", "Neutral", "Positive"]
    analyzer.tokenizer = lambda texts, **kw: FakeInputs(texts=texts)
    analyzer.model = lambda texts: SimpleNamespace(logits=torch.tensor(
        [[4.0, 0.0, -2.0] if "hate" in t else [-2.0, 0.0, 4.0] for t in texts]))
    return analyzer


pre = TextPreprocessor()
assert pre.clean_text("This is not good 😡 @bob https://x.co/a") == "This is not good 😡 @user http"

items = pre.preprocess_social_media_data([
    # a live tweet, an imported tweet and an Instagram post without a caption
    {"id": "1", "text": "I hate this #Phone", "created_at": "2025-04-01T00:00:00+00:00", "like_count": 50},
    {"id": 2, "tweet_text": "I hate the long queue for this #phone", "date_time": "2025-04-03T00:00:00.000Z",
     "tweet_like_count": 10},
    {"id": "c", "caption": None, "hashtags": ["#Sun"], "ownerUsername": "amy", "timestamp": 1745393058},
    {"id": 4, "tweet_text": "love it"},
])
assert [i["platform"] for i in items] == ["twitter", "twitter", "instagram", "twitter"]
assert items[2]["hashtags"] == ["sun"] and items[2]["username"] == "amy"
assert str(result_row({'timestamp': items[2]["timestamp"]})['timestamp']) == "2025-04-23 07:24:18"
assert pre.normalize_timestamp("2025-03-04T18:20:00+0000") == "2025-03-04 18:20:00"  # Facebook
assert str(result_row({'timestamp': pre.normalize_timestamp("Mon Apr 06 22:19:45 PDT 2009")})['timestamp']) == "2009-04-07 05:19:45"

results = fake_analyzer().analyze_social_media_data(items, batch_size=2)
assert [r["id"] for r in results] == ["1", 2, "c", 4]  # batching keeps the order
assert [r["sentiment"] for r in results] == ["Negative", "Negative", "Neutral", "Positive"]
assert results[0]["sentiment_score"] < -0.9 < 0.9 < results[3]["sentiment_score"]

phone = TrendAnalyzer().analyze_hashtags(results)["top_hashtags"][0]
assert (phone["hashtag"], phone["count"], phone["sentiment_category"]) == ("phone", 2, "Negative")
assert phone["engagement"]["avg_likes"] == 30

# comments become items of their own, linked to the post by id
post, comment = pre.preprocess_social_media_data(
    [{"id": "p", "caption": "new", "comments": [{"id": 5, "text": "hate it"}, {"id": 6, "text": None}]}])
assert (comment["id"], comment["type"], comment["platform"]) == ("p_comment_5", "comment", "instagram")
assert fake_analyzer().analyze_social_media_data([post, comment])[1]["sentiment"] == "Negative"

# Graphics card: the best suitable one is offered, nothing switches without an answer, and a failure goes back to the CPU
GB = 2**30
small, slow, good = ({"name": n, "memory": m, "kind": "directml", "index": i} for i, (n, m) in
                     enumerate([("Small", GB // 8), ("Slow", 8 * GB), ("Good", 4 * GB)]))
gpu.find_gpus = lambda: sorted([small, slow, good], key=lambda g: -g["memory"])
gpu._faulty_gpus = lambda: [("Broken", "43")]
with tempfile.TemporaryDirectory() as folder:
    def switch_for(speeds):
        switch = gpu.GpuSwitch(fake_analyzer(), "model", folder)
        switch._load = lambda g: (lambda inputs: g["name"])
        switch._test = lambda run: speeds[run(None)]
        return switch

    switch = switch_for({"Slow": 1.1, "Good": 9})
    assert switch.status()["ask"] and switch.status()["device"] == "cpu"
    report = switch.check()
    assert report["ok"] and report["name"] == "Good"
    assert "code 43" in report["steps"][0]["text"] and "not clearly faster" in report["steps"][1]["text"]
    assert switch.analyzer.run_on_gpu is None  # checking is not switching
    switch.use("gpu")
    assert switch.status()["device"] == "gpu" and not switch.status()["ask"]

    again = switch_for({"Slow": 1.1, "Good": 9})  # the next start remembers the answer
    again.restore()
    assert again.status()["name"] == "Good"
    def broken(inputs):
        raise RuntimeError("device removed")
    again.analyzer.run_on_gpu = broken
    assert again.analyzer.analyze_social_media_data([post, comment])[1]["sentiment"] == "Negative"
    assert "stopped working" in again.take_notice() and again.take_notice() is None and again.status()["device"] == "cpu"

    gpu.find_gpus = lambda: [small]  # the card is gone
    gone = switch_for({})
    gone.restore()
    status = gone.status()
    assert status["device"] == "cpu" and "Good was not found" in status["notice"] and not status["ask"]
    assert not gone.check()["ok"]

print("All backend checks passed")

# Only the app may use the server: not a website that points its name here, and not one without the app's key
import flask_server


def status(path, method="GET", **headers):
    with flask_server.app.test_request_context(path, method=method, headers={k.replace("_", "-"): v for k, v in headers.items()}):
        return flask_server.app.full_dispatch_request().status_code


assert status("/ping") == 200
assert status("/ping", Host="evil.example:5000") == 403
os.environ["SENTIMENT_APP_KEY"] = "test-key"
assert status("/db/connect", "POST", Origin="null") == 403
assert status("/ping", X_App_Key="test-key") == 200
del os.environ["SENTIMENT_APP_KEY"]
print("Server access checks passed")
