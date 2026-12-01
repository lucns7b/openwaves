"""Run the synthetic watermark benchmark and export only public test artifacts."""
import argparse
import json
import os
import re
import subprocess
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID

from .pipeline import ENGINE, FFMPEG, checksum, decode, detect, initialize_keys, payload_id, render, run
from .synthetic import synthesize


VERSION = UUID(int=1)
SHARES = (UUID(int=2), UUID(int=3))


def transcode(source, output, *options):
    run([*FFMPEG, "-i", str(source), "-map", "0:a:0", "-map_metadata", "-1", *options, str(output)])


def digital_capture(source, root):
    """Play PCM to a private PulseAudio sink and record its monitor in real time."""
    runtime = root / "pulse-runtime"
    runtime.mkdir(mode=0o700)
    sock = runtime / "socket"
    env = {**os.environ, "HOME": str(runtime), "XDG_RUNTIME_DIR": str(runtime),
           "PULSE_SERVER": f"unix:{sock}"}
    daemon = subprocess.Popen([
        "pulseaudio", "-n", "--daemonize=no", "--exit-idle-time=-1", "--use-pid-file=no",
        "-L", f"module-native-protocol-unix socket={sock} auth-anonymous=1",
        "-L", "module-null-sink sink_name=bench format=s16le rate=48000 channels=2",
    ], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            if sock.exists() and subprocess.run(["pactl", "info"], env=env, capture_output=True).returncode == 0:
                break
            if daemon.poll() is not None:
                raise RuntimeError("PulseAudio não iniciou.")
            time.sleep(0.1)
        else:
            raise RuntimeError("Tempo de inicialização do PulseAudio excedido.")
        capture = root / "capture.pcm"
        with capture.open("wb") as dst:
            recorder = subprocess.Popen(["parec", "-d", "bench.monitor", "--raw", "--rate=48000",
                                         "--channels=2", "--format=s16le", "--latency-msec=40"],
                                        env=env, stdout=dst, stderr=subprocess.DEVNULL)
            try:
                time.sleep(0.6)
                subprocess.run(["paplay", "-d", "bench", str(source)], env=env, check=True,
                               capture_output=True, timeout=140)
                time.sleep(0.5)
                if recorder.poll() is not None:
                    raise RuntimeError("Captura digital interrompida.")
            finally:
                recorder.terminate()
                recorder.wait(timeout=10)
        if capture.stat().st_size < 75 * 48000 * 4:
            raise RuntimeError("Captura digital incompleta.")
        out = root / "capture.wav"
        run([*FFMPEG, "-f", "s16le", "-ar", "48000", "-ac", "2", "-i", str(capture), str(out)])
        return out
    finally:
        daemon.terminate()
        daemon.wait(timeout=10)


def volume(path):
    out = subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-i", str(path), "-af",
                          "volumedetect", "-f", "null", "-"], capture_output=True, check=True)
    return {k: float(v) for k, v in re.findall(r"(mean_volume|max_volume):\s*(-?[0-9.]+) dB",
                                                 out.stderr.decode("utf-8", "replace"))}


def benchmark(output):
    output = Path(output).resolve()
    output.mkdir(parents=True, exist_ok=True)
    if any(output.iterdir()):
        raise FileExistsError("Escolha um diretório de resultados vazio.")
    findings = []
    with tempfile.TemporaryDirectory(prefix="openwaves-benchmark-") as tmp:
        root = Path(tmp)
        keys = root / "keys"
        initialize_keys(keys)
        original = root / "synthetic.wav"
        synthesize(original)
        ids = [payload_id(keys, VERSION, share) for share in SHARES]
        print("Gerando e validando HLS de duas cópias.", flush=True)
        for i, share in enumerate(SHARES):
            render(original, root / f"hls-{i}", keys, VERSION, share)
        marked = root / "marked.wav"
        ENGINE.embed(original, marked, keys / "audiowmark.key", ids[0], 10)

        def check(label, sample, expected, speed=False):
            report = detect(sample, keys, speed=speed)
            known = sorted(set(report["candidates"]) & set(ids))
            outcome = ("match" if known == [expected] else "unmatched") if expected else (
                "false_positive" if known else "no_registered_match")
            findings.append({"case": label, "expected": expected, "outcome": outcome,
                             "registered": known, "speed_search": speed,
                             **{k: v for k, v in report.items() if k != "raw"},
                             "raw": json.loads(report["raw"]) if report["raw"].startswith("{") else report["raw"]})
            print(f"{label}: {outcome} ({report['status']})", flush=True)

        check("PCM marcado, força 10", marked, ids[0])
        for i in range(2):
            sample = root / f"decoded-{i}.wav"
            decode(root / f"hls-{i}/index.m3u8", sample, trusted_hls=True)
            check(f"HLS AAC-LC 192 kb/s, cópia {i + 1}", sample, ids[i])

        cases = [
            ("MP3 96 kb/s", ".mp3", ["-c:a", "libmp3lame", "-b:a", "96k"]),
            ("MP3 160 kb/s", ".mp3", ["-c:a", "libmp3lame", "-b:a", "160k"]),
            ("AAC-LC 96 kb/s", ".m4a", ["-c:a", "aac", "-b:a", "96k"]),
            ("AAC-LC 256 kb/s", ".m4a", ["-c:a", "aac", "-b:a", "256k"]),
            ("Taxa de amostragem 44,1 kHz", ".wav", ["-ar", "44100"]),
            ("Normalização EBU R128, alvo −16 LUFS", ".wav", ["-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "48000"]),
            ("Mono, média de L/R", ".wav", ["-ac", "1"]),
            ("Recorte 12–72 s (60 s)", ".wav", ["-ss", "12", "-t", "60"]),
            ("Recorte 20–28 s (8 s)", ".wav", ["-ss", "20", "-t", "8"]),
            ("Equalizador +4 dB em 2 kHz", ".wav", ["-af", "equalizer=f=2000:t=o:w=1:g=4"]),
        ]
        for i, (name, suffix, opts) in enumerate(cases):
            sample = root / f"case-{i}{suffix}"
            transcode(marked, sample, *opts)
            check(name, sample, ids[0])
        fast = root / "fast.wav"
        transcode(marked, fast, "-af", "asetrate=49440,aresample=48000")
        check("Velocidade +3%, busca comum", fast, ids[0])
        check("Velocidade +3%, busca de velocidade", fast, ids[0], True)
        for strength in (5, 15):
            other = root / f"strength-{strength}.wav"
            ENGINE.embed(original, other, keys / "audiowmark.key", ids[0], strength)
            aac = root / f"strength-{strength}.m4a"
            transcode(other, aac, "-c:a", "aac", "-b:a", "192k")
            check(f"Força {strength}, AAC-LC 192 kb/s", aac, ids[0])
        check("Controle sem marca, áudio A", original, None)
        clean = root / "clean.wav"
        synthesize(clean, seed=107)
        check("Controle sem marca, áudio B", clean, None)
        control_aac = root / "control.m4a"
        transcode(clean, control_aac, "-c:a", "aac", "-b:a", "96k")
        check("Controle sem marca, áudio B em AAC 96 kb/s", control_aac, None)
        check("Captura digital do HLS, monitor PulseAudio 48 kHz/16 bits",
              digital_capture(root / "decoded-0.wav", root), ids[0])

        # Excerpts use identical sample boundaries. Residual is B minus A at unity gain.
        for filename, source in [("A-original.flac", original), ("B-marcado.flac", marked)]:
            transcode(source, output / filename, "-ss", "10", "-t", "12", "-c:a", "flac")
        residual = output / "residual-B-menos-A.flac"
        run([*FFMPEG, "-i", str(output / "B-marcado.flac"), "-i", str(output / "A-original.flac"),
             "-filter_complex", "[1:a]aeval=exprs=-val(0)|-val(1):c=same[inverted];"
             "[0:a][inverted]amix=inputs=2:normalize=0", "-c:a", "flac", str(residual)])
        artifacts = {p.name: {"sha256": checksum(p), "dBFS": volume(p)} for p in sorted(output.glob("*.flac"))}
        report = {"timestampUTC": datetime.now(timezone.utc).isoformat(), "durationSeconds": 82,
                  "fixtureSHA256": checksum(original), "versions": {
                      tool: run([tool, flag]).decode().splitlines()[0] for tool, flag in
                      [("audiowmark", "--version"), ("ffmpeg", "-version"), ("pulseaudio", "--version")]},
                  "artifacts": artifacts, "results": findings}
        (output / "results.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", help="Diretório vazio para os resultados públicos do teste.")
    benchmark(parser.parse_args().output)
