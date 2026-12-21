"""Find the best graphics card (GPU), prove that it works, and run the sentiment model on it.

The CPU is always the starting point and the way back: a GPU is used only after check() passed and
the person said yes. The installed app uses DirectML, the part of Windows that runs models on any
NVIDIA, AMD or Intel card. In development, a CUDA build of PyTorch is used when there is one.
"""
import copy
import ctypes
import json
import logging
import os
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path

import torch

logger = logging.getLogger(__name__)

MIN_MEMORY = 1.9 * 2**30  # a "2 GB" card reports a little less; the model needs about 1.1 GB
MIN_SPEEDUP = 1.5  # below this, switching is not worth it
MAX_SCORE_CHANGE = 0.03  # 16-bit rounding changes scores by up to about 0.01
TESTS = ["I love this phone, best purchase ever!", "Worst service. I will never come back.",
         "The meeting starts at 10 on Monday.", "Das Essen war schrecklich.", "¡Me encanta, qué día tan feliz!",
         "C'est vraiment nul, je suis déçu.", "यह फिल्म बहुत अच्छी है", "Not bad, but not great either 😐"]


def _windows_gpus():
    """Graphics cards as DirectML numbers them. Read from Windows itself (DXGI), so nothing to install."""
    if os.name != "nt":
        return []

    class Description(ctypes.Structure):
        _fields_ = [("name", ctypes.c_wchar * 128), ("ids", ctypes.c_uint * 4), ("memory", ctypes.c_size_t),
                    ("system_memory", ctypes.c_size_t), ("shared_memory", ctypes.c_size_t),
                    ("luid", ctypes.c_byte * 8), ("flags", ctypes.c_uint)]

    def call(this, slot, *args):  # a method of a COM object, by its place in the interface
        table = ctypes.cast(this, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p)))[0]
        return ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *map(type, args))(table[slot])(this, *args)

    release, enum_adapters1, get_desc1 = 2, 12, 10
    factory = ctypes.c_void_p()
    iid = (ctypes.c_byte * 16).from_buffer_copy(uuid.UUID("770aae78-f26f-4dba-a829-253c83d1b387").bytes_le)
    if ctypes.WinDLL("dxgi").CreateDXGIFactory1(ctypes.byref(iid), ctypes.byref(factory)) != 0:
        return []
    found, index = [], 0
    while True:
        adapter = ctypes.c_void_p()
        if call(factory, enum_adapters1, ctypes.c_uint(index), ctypes.pointer(adapter)) != 0:
            break
        description = Description()
        if call(adapter, get_desc1, ctypes.pointer(description)) == 0 and not description.flags & 2:  # 2: not real hardware
            found.append({"name": description.name, "memory": description.memory, "kind": "directml", "index": index})
        call(adapter, release)
        index += 1
    call(factory, release)
    return found


def find_gpus():
    """All graphics cards, the one with the most memory of its own first."""
    try:
        if torch.cuda.is_available():
            devices = [(i, torch.cuda.get_device_properties(i)) for i in range(torch.cuda.device_count())]
            gpus = [{"name": d.name, "memory": d.total_memory, "kind": "cuda", "index": i} for i, d in devices]
        else:
            gpus = _windows_gpus()
    except Exception:
        logger.exception("Could not list the graphics cards")
        return []
    return sorted(gpus, key=lambda gpu: -gpu["memory"])


def _faulty_gpus():
    """Cards that Windows itself reports a problem with, such as a missing driver: [(name, error code)]."""
    if os.name != "nt":
        return []
    command = ("[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_VideoController | "
               "Where-Object ConfigManagerErrorCode | ForEach-Object { \"$($_.ConfigManagerErrorCode)|$($_.Name)\" }")
    try:
        output = subprocess.run(["powershell", "-NoProfile", "-Command", command], capture_output=True, text=True,
                                encoding="utf-8", timeout=20, creationflags=subprocess.CREATE_NO_WINDOW).stdout
        return [tuple(reversed(line.strip().split("|", 1))) for line in output.splitlines() if "|" in line]
    except (OSError, subprocess.SubprocessError):
        return []


class GpuSwitch:
    """Moves one RobertaSentimentAnalyzer, loaded on the CPU, to a GPU and back."""

    def __init__(self, analyzer, model_name, folder=None):
        self.analyzer = analyzer
        self.model_name = model_name
        self.folder = Path(folder or Path(os.getenv("LOCALAPPDATA") or Path.home()) / "SocialMediaSentimentAnalyzer")
        self.settings_file = self.folder / "gpu.json"
        self.model_file = self.folder / "sentiment-xlm-roberta-16bit.onnx"
        self.lock = threading.RLock()  # one check or switch at a time
        self.ready = None  # (gpu, run) that passed the check
        self.active = None  # the GPU in use
        self.notice = None  # something the person should hear about once

    # ---- the saved answer

    def _saved(self):
        try:
            saved = json.loads(self.settings_file.read_text(encoding="utf-8"))
            return saved if isinstance(saved, dict) else {}
        except (OSError, ValueError):
            return {}

    def _save(self, device, gpu_name):
        self.folder.mkdir(parents=True, exist_ok=True)
        self.settings_file.write_text(json.dumps({"device": device, "gpu": gpu_name}), encoding="utf-8")

    def _delete_model(self):
        """500 MB that only the GPU needs; made again in seconds when the person changes their mind."""
        try:
            self.model_file.unlink(missing_ok=True)
        except OSError:
            pass

    # ---- running the model on a GPU

    def _export(self):
        """Write the model in the 16-bit form that DirectML reads. Needed once; takes some seconds."""
        from transformers import AutoModelForSequenceClassification
        self.folder.mkdir(parents=True, exist_ok=True)
        if shutil.disk_usage(self.folder).free < 1.2e9:
            raise RuntimeError("there is not enough free disk space (1.2 GB is needed)")

        class Logits(torch.nn.Module):
            def __init__(self, model):
                super().__init__()
                self.model = model

            def forward(self, input_ids, attention_mask):
                return self.model(input_ids=input_ids, attention_mask=attention_mask).logits

        # "eager": the default attention mixes 16 and 32 bit when it is exported
        model = AutoModelForSequenceClassification.from_pretrained(
            self.model_name, use_safetensors=False, attn_implementation="eager").half().eval()
        example = self.analyzer.tokenizer(["one two three", "one"], return_tensors="pt", padding=True)
        partial = self.model_file.with_suffix(".tmp")
        with torch.no_grad():
            torch.onnx.export(
                Logits(model), (example["input_ids"], example["attention_mask"]), str(partial),
                input_names=["input_ids", "attention_mask"], output_names=["logits"],
                dynamic_axes={"input_ids": {0: "batch", 1: "length"}, "attention_mask": {0: "batch", 1: "length"},
                              "logits": {0: "batch"}}, opset_version=17, dynamo=False)
        partial.replace(self.model_file)  # a stopped export never leaves a half file behind

    def _load(self, gpu):
        """A function that turns tokenized texts into logits on this GPU."""
        if gpu["kind"] == "cuda":
            device = torch.device("cuda", gpu["index"])
            model = copy.deepcopy(self.analyzer.model).half().to(device).eval()

            def forward(ids, mask):
                with torch.no_grad():
                    return model(input_ids=ids.to(device), attention_mask=mask.to(device)).logits.float().cpu()
        else:
            import onnxruntime
            if "DmlExecutionProvider" not in onnxruntime.get_available_providers():
                raise RuntimeError("this installation has no GPU support")
            if not self.model_file.exists():
                self._export()
            options = onnxruntime.SessionOptions()
            options.enable_mem_pattern = False  # DirectML needs this
            options.log_severity_level = 3
            session = onnxruntime.InferenceSession(str(self.model_file), options, providers=[
                ("DmlExecutionProvider", {"device_id": gpu["index"]}), "CPUExecutionProvider"])
            if "DmlExecutionProvider" not in session.get_providers():
                raise RuntimeError("DirectML could not start on this card")
            session.disable_fallback()  # report a failure instead of quietly using the CPU

            def forward(ids, mask):
                return torch.from_numpy(session.run(
                    None, {"input_ids": ids.numpy(), "attention_mask": mask.numpy()})[0]).float()

        one_at_a_time = threading.Lock()  # DirectML cannot run one session from two threads

        def run(inputs):
            ids, mask = inputs["input_ids"], inputs["attention_mask"]
            size = 64 if ids.shape[1] <= 128 else 16  # long texts in small groups, to stay near 1 GB
            with one_at_a_time:
                logits = torch.cat([forward(ids[i:i + size], mask[i:i + size]) for i in range(0, len(ids), size)])
            if not torch.isfinite(logits).all():
                raise RuntimeError("the graphics card returned invalid numbers")
            return logits

        return run

    def _test(self, run):
        """Same answers as the CPU, also for the longest texts? Returns how many times faster the GPU is."""
        predict, tokenize = self.analyzer.predict_with, self.analyzer.tokenize
        predict(None, TESTS)
        started = time.perf_counter()
        expected = predict(None, TESTS * 3)
        cpu = (time.perf_counter() - started) / len(expected)
        predict(run, TESTS * 8)  # the first run is slow, because the GPU prepares itself
        times = []
        for _ in range(3):  # the best of three, because a resting card first has to speed up
            started = time.perf_counter()
            answers = predict(run, TESTS * 8)
            times.append(time.perf_counter() - started)
        gpu = min(times) / len(answers)
        for (label, score, _), (cpu_label, cpu_score, _) in zip(answers, expected):
            if abs(score - cpu_score) > MAX_SCORE_CHANGE or (label != cpu_label and abs(score - cpu_score) > 0.01):
                raise RuntimeError("its answers are different from the CPU's")
        run(tokenize(["word " * 600] * 16))
        return cpu / gpu

    def check(self, only=None):
        """Test the cards, best first, until one is right. Does not switch.

        Returns {ok, name, speedup, steps: [{ok, text}]}; steps say what was checked, for the person."""
        with self.lock:
            steps = []

            def step(ok, text):
                steps.append({"ok": ok, "text": text})
                logger.info("GPU check: %s %s", "ok" if ok else "NO", text)

            gpus = [gpu for gpu in find_gpus() if only in (None, gpu["name"])]
            for name, code in _faulty_gpus():
                step(False, f"{name}: Windows reports a problem with this card (code {code}). Try updating its driver.")
            if not gpus:
                step(False, "No working graphics card was found.")
            for gpu in gpus:
                name, memory = gpu["name"], gpu["memory"] / 2**30
                if gpu["memory"] < MIN_MEMORY:
                    step(False, f"{name}: not suitable. It has {memory:.1f} GB of its own memory and 2 GB is needed.")
                    continue
                if self.active and self.active["name"] == name and self.ready:
                    run = self.ready[1]
                else:
                    run = None
                try:
                    run = run or self._load(gpu)
                    speedup = self._test(run)
                except Exception as error:
                    logger.exception("GPU check failed")
                    step(False, f"{name}: the test on this card failed: {str(error).splitlines()[0][:200] if str(error) else type(error).__name__}")
                    continue
                if speedup < MIN_SPEEDUP:
                    step(False, f"{name}: it works, but it is not clearly faster than your processor ({speedup:.1f} times).")
                    continue
                step(True, f"{name} is connected and has {memory:.1f} GB of memory (2 GB is needed).")
                step(True, "It gives the same answers as your processor in a test with the real model.")
                step(True, f"It is about {speedup:.0f} times faster than your processor.")
                self.ready = (gpu, run)
                return {"ok": True, "name": name, "speedup": round(speedup, 1), "steps": steps}
            if not self.active:
                self.ready = None
                if gpus and not only:
                    self._save("cpu", gpus[0]["name"])  # do not test the same card at every start
                    self._delete_model()
            return {"ok": False, "name": None, "speedup": None, "steps": steps}

    # ---- switching

    def use(self, device):
        with self.lock:
            if device == "gpu":
                if not self.ready and not self.check()["ok"]:
                    raise RuntimeError("No suitable graphics card passed the check")
                self.active, self.analyzer.run_on_gpu = self.ready
                self._save("gpu", self.active["name"])
            else:
                gpus = find_gpus()
                self.active = self.ready = self.analyzer.run_on_gpu = None
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
                self._save("cpu", gpus[0]["name"] if gpus else None)
                self._delete_model()

    def restore(self):
        """At start: the GPU the person chose last time, if it is still there and still works."""
        saved = self._saved()
        if saved.get("device") != "gpu":
            return
        if not any(gpu["name"] == saved.get("gpu") for gpu in find_gpus()):
            self.notice = f"{saved.get('gpu')} was not found, so the CPU is used."
        elif self.check(only=saved["gpu"])["ok"]:
            self.active, self.analyzer.run_on_gpu = self.ready
        else:
            self.notice = f"{saved['gpu']} did not pass the check at start, so the CPU is used."

    def status(self):
        gpus = find_gpus()
        best = gpus[0] if gpus else None
        saved = self._saved()
        return {"device": "gpu" if self.active else "cpu", "name": self.active["name"] if self.active else None,
                # ask once for each card: after an answer, or a failed check, only the button asks again
                "ask": bool(best and best["memory"] >= MIN_MEMORY and not self.active and saved.get("gpu") != best["name"]),
                "notice": self.take_notice()}

    def take_notice(self):
        """What the person should know, once. Also notices when the analyzer gave up on the GPU."""
        if self.active and not self.analyzer.run_on_gpu:
            self.notice = (f"{self.active['name']} stopped working, so the app continued on the CPU. "
                           "No posts were lost. Click the device name below to check the card again.")
            self.active = self.ready = None
        notice, self.notice = self.notice, None
        return notice
