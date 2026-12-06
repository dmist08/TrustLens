"""Chunked inference with a tiny randomly initialised DistilBERT (architecture-level test, no trained weights)."""
import json

import pytest

torch = pytest.importorskip("torch")
transformers = pytest.importorskip("transformers")


@pytest.fixture(scope="module")
def tiny_model_root(tmp_path_factory):
    from transformers import AutoTokenizer, DistilBertConfig, DistilBertForSequenceClassification
    try:
        tok = AutoTokenizer.from_pretrained("hf-internal-testing/tiny-random-DistilBertModel")
    except Exception:
        pytest.skip("tiny tokenizer not available offline")
    root = tmp_path_factory.mktemp("models")
    id2label = {0: "LOW", 1: "MEDIUM", 2: "HIGH"}
    for mid in ("gptoss_student", "mistral_student"):
        cfg = DistilBertConfig(vocab_size=tok.vocab_size, dim=32, hidden_dim=37, n_layers=2, n_heads=4, num_labels=3,
                               id2label=id2label, label2id={v: k for k, v in id2label.items()}, max_position_embeddings=512)
        torch.manual_seed(0)
        m = DistilBertForSequenceClassification(cfg)
        d = root / mid
        m.save_pretrained(d)
        tok.save_pretrained(d)
        (d / "trustlens_model.json").write_text(json.dumps({"version": f"{mid}-tiny"}))
    return root


def test_registry_loads_and_predicts(tiny_model_root):
    from app.models import ModelRegistry
    reg = ModelRegistry(model_root=str(tiny_model_root))
    reg.load()
    assert all(v["status"] == "loaded" for v in reg.health().values())
    out = reg.predict("short text")
    for r in out.values():
        assert r["status"] == "available" and r["chunks_evaluated"] == 1
        assert abs(sum(r["scores"].values()) - 1) < 1e-3 and r["scores_calibrated"] is False


def test_long_input_is_chunked_not_truncated(tiny_model_root):
    from app.models import ModelRegistry, WINDOW, STRIDE
    reg = ModelRegistry(model_root=str(tiny_model_root))
    reg.load()
    text = " ".join(f"word{i}" for i in range(1500))
    n = reg.count_tokens(text)
    assert n > WINDOW
    out = reg.predict(text)
    expected = 1 + -(-(n - WINDOW) // STRIDE)
    for r in out.values():
        assert r["chunks_evaluated"] == expected and r["chunk_aggregation"] == "max_severity_over_windows"
