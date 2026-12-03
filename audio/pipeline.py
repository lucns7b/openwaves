"""Process private audio locally. The listener Worker never imports this module."""
import argparse
import fcntl
import hashlib
import hmac
import json
import math
import os
import re
import secrets
import subprocess
import sys
import tempfile
import uuid
from array import array
from pathlib import Path
from typing import Protocol


FORMATS = "wav,flac,mp3,ogg,aiff,mov,m4a,aac,matroska,webm"
INPUT_OPTIONS = ["-protocol_whitelist", "fd", "-format_whitelist", FORMATS, "-i", "fd:"]
FFMPEG = ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror"]
MAX_SECONDS = 1800
MAX_BYTES = 512 * 1024 * 1024


def run(command, *, cwd=None, timeout=900, stdin=subprocess.DEVNULL):
    try:
        result = subprocess.run(command, cwd=cwd, capture_output=True, timeout=timeout,
                                stdin=stdin, check=False)
    except (FileNotFoundError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError(f"{command[0]} indisponível ou tempo de processamento excedido.") from exc
    if result.returncode:
        # Decoder diagnostics may contain paths, embedded titles or metadata.
        raise RuntimeError(f"{command[0]} falhou (código {result.returncode}).")
    return result.stdout


def read_audio(command, source, output, *, timeout=900):
    # A regular stdin descriptor supports seeking without giving the demuxer a file URL.
    with Path(source).open("rb") as stream:
        return run([*command, *INPUT_OPTIONS, *output], stdin=stream, timeout=timeout)


def checksum(source):
    with Path(source).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def probe(source):
    path = Path(source).resolve(strict=True)
    if not path.is_file() or not 0 < path.stat().st_size <= MAX_BYTES:
        raise ValueError("O arquivo deve ser regular, ter conteúdo e ocupar até 512 MiB.")
    fields = "format=duration:stream=channels,sample_rate,duration"
    raw = read_audio(["ffprobe", "-v", "error"], path,
                     ["-select_streams", "a:0", "-show_entries", fields, "-of", "json"], timeout=30)
    try:
        info = json.loads(raw)
        stream = info["streams"][0]
        duration = float(stream.get("duration") or info["format"]["duration"])
        rate, channels = int(stream["sample_rate"]), int(stream["channels"])
    except (ValueError, TypeError, KeyError, IndexError) as exc:
        raise ValueError("O arquivo não contém uma faixa de áudio com duração conhecida.") from exc
    if not math.isfinite(duration) or not 0 < duration <= MAX_SECONDS or not 1 <= channels <= 2:
        raise ValueError("Use áudio mono ou estéreo de até 30 minutos.")
    return {"duration": duration, "sampleRate": rate, "channels": channels}


def inspect_audio(source, *, sha256=None):
    meta = probe(source)
    path = Path(source).resolve()
    # Downsample only the visualization. Stereo copies retain both channels.
    raw = read_audio(FFMPEG, path, ["-map", "0:a:0", "-t", str(MAX_SECONDS + 1),
                                   "-ac", "1", "-ar", "3000", "-f", "s16le", "-"])
    samples = array("h")
    samples.frombytes(raw)
    if sys.byteorder != "little":
        samples.byteswap()
    if not 0 < len(samples) <= MAX_SECONDS * 3000:
        raise ValueError("A duração decodificada está fora do limite.")
    count = min(512, len(samples))
    view = memoryview(samples)
    peaks = []
    for i in range(count):
        block = view[i * len(samples) // count:(i + 1) * len(samples) // count]
        peaks.append(round(max(abs(value) for value in block) / 32768, 4))
    return {**meta, "peaks": peaks, "sha256": sha256 if sha256 is not None else checksum(path)}


def private_keys(key_dir):
    path = Path(key_dir).resolve()
    if any(part.casefold().startswith("onedrive") for part in path.parts):
        raise ValueError("Guarde as chaves em um diretório local privado fora do OneDrive.")
    return path / "payload-hmac.key", path / "audiowmark.key"


def initialize_keys(key_dir):
    secret, watermark = private_keys(key_dir)
    secret.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (secret.parent / ".audio-init.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if secret.exists() != watermark.exists():
            raise RuntimeError("Conjunto de chaves incompleto. Restaure o backup antes de continuar.")
        if secret.exists():
            if secret.stat().st_size != 32 or not watermark.stat().st_size:
                raise RuntimeError("Chaves inválidas. Restaure o backup.")
            return
        with tempfile.TemporaryDirectory(dir=secret.parent) as tmp:
            root = Path(tmp)
            run(["audiowmark", "gen-key", str(root / "wm.key")])
            (root / "hmac.key").write_bytes(secrets.token_bytes(32))
            for src, dst in [(root / "wm.key", watermark), (root / "hmac.key", secret)]:
                src.chmod(0o600)
                src.rename(dst)


def payload_id(key_dir, version_id, share_id, *, domain=b"OpenWaves:watermark:v1\x00"):
    secret, _ = private_keys(key_dir)
    key = secret.read_bytes()
    if len(key) != 32:
        raise ValueError("Chave HMAC inválida.")
    message = domain + uuid.UUID(str(version_id)).bytes + uuid.UUID(str(share_id)).bytes
    return hmac.digest(key, message, "sha256")[:16].hex()


class Watermarker(Protocol):
    def embed(self, source: Path, target: Path, key: Path, payload: str, strength: int): ...
    def read(self, source: Path, key: Path, speed: bool) -> dict: ...


class Audiowmark:
    def embed(self, source, target, key, payload, strength):
        run(["audiowmark", "add", "--key", str(key), "--strength", str(strength),
             str(source), str(target), payload])

    def read(self, source, key, speed):
        options = ["--detect-speed"] if speed else []
        # Keep only blocks above upstream's sync threshold. Unregistered 128-bit
        # values remain evidence for review, never a positive identification.
        data = run(["audiowmark", "get", "--key", str(key), "--n-best", "0", "--chunk-size", "10",
                    "--json", "-", *options, str(source)], timeout=1800)
        result = json.loads(data)
        matches = result["matches"]
        ids = sorted({m["bits"] for m in matches})
        if any(re.fullmatch("[0-9a-f]{32}", item) is None for item in ids):
            raise ValueError("Resposta do detector inválida.")
        return {"candidates": ids, "raw": data.decode("utf-8"),
                "status": "candidates" if ids else "no_mark"}


ENGINE: Watermarker = Audiowmark()


def decode(source, output, *, trusted_hls=False):
    arguments = ["-map", "0:a:0", "-map_metadata", "-1", "-t", str(MAX_SECONDS + 1),
                 "-ar", "48000", "-c:a", "pcm_s24le", str(output)]
    if trusted_hls:
        run([*FFMPEG, "-protocol_whitelist", "file", "-f", "hls", "-i", str(source), *arguments])
    else:
        read_audio(FFMPEG, source, arguments)


def detect(source, key_dir, speed=False):
    source = Path(source).resolve(strict=True)
    _, key = private_keys(key_dir)
    if not key.is_file():
        raise RuntimeError("Chave de detecção ausente. Restaure o backup.")
    if not source.is_file() or source.stat().st_size > MAX_BYTES:
        raise ValueError("Arquivo fora do limite de 512 MiB.")
    digest = checksum(source)
    try:
        meta = probe(source)
        with tempfile.TemporaryDirectory(prefix="openwaves-analysis-") as scratch:
            pcm = Path(scratch) / "audio.wav"
            decode(source, pcm)
            report = ENGINE.read(pcm, key, speed)
        if report["status"] == "no_mark" and meta["duration"] < 50:
            report["status"] = "inconclusive"
    except (OSError, RuntimeError, ValueError, KeyError) as exc:
        return {"sha256": digest, "candidates": [], "raw": str(exc), "status": "inconclusive"}
    return {"sha256": digest, **report}

def export_marked(source, target, key_dir, version_id, copy_id, *, engine: Watermarker = ENGINE):
    payload = payload_id(key_dir, version_id, copy_id, domain=b"OpenWaves:export:v1\x00")
    _, key = private_keys(key_dir)
    pcm = target.parent / "unmarked.wav"
    decode(source, pcm)
    engine.embed(pcm, target, key, payload, 10)
    if payload not in engine.read(target, key, False)["candidates"]:
        raise RuntimeError("A marca não foi confirmada na cópia. Tente uma versão mais longa.")
    return payload


def render(source, output_dir, key_dir, version_id, share_id, *, engine: Watermarker = ENGINE):
    source = Path(source).resolve(strict=True)
    destination = Path(output_dir).resolve()
    if destination.exists():
        raise FileExistsError("Diretório de publicação já existe.")
    meta = probe(source)
    payload = payload_id(key_dir, version_id, share_id)
    _, key = private_keys(key_dir)
    with tempfile.TemporaryDirectory(dir=destination.parent, prefix=".openwaves-build-") as temp:
        stage = Path(temp)
        public = stage / "segments"
        public.mkdir()
        decode(source, stage / "input.wav")
        engine.embed(stage / "input.wav", stage / "marked.wav", key, payload, 10)
        (stage / "input.wav").unlink(missing_ok=True)
        run([*FFMPEG, "-i", str(stage / "marked.wav"), "-map", "0:a:0", "-map_metadata", "-1",
             "-c:a", "aac", "-profile:a", "aac_low", "-b:a", "192k", "-f", "hls",
             "-hls_time", "6", "-hls_playlist_type", "vod", "-hls_list_size", "0",
             "-hls_segment_filename", "seg%05d.ts", "index.m3u8"], cwd=public)
        (stage / "marked.wav").unlink()
        decode(public / "index.m3u8", stage / "verify.wav", trusted_hls=True)
        result = engine.read(stage / "verify.wav", key, False)
        if payload not in result["candidates"]:
            raise RuntimeError("A marca esperada não foi recuperada do HLS. Publicação bloqueada.")
        (stage / "verify.wav").unlink()
        segments = sorted(p.name for p in public.glob("seg*.ts"))
        if not segments:
            raise RuntimeError("HLS não contém segmentos.")
        hashes = {name: checksum(public / name) for name in [*segments, "index.m3u8"]}
        public.rename(destination)
    return {"payload": payload, "duration": meta["duration"], "segments": segments,
            "manifest": "index.m3u8", "hashes": hashes}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="operation", required=True)
    sub.add_parser("keys").add_argument("key_dir")
    sub.add_parser("inspect").add_argument("source")
    r = sub.add_parser("render")
    for field in ("source", "output_dir", "key_dir", "version_id", "share_id"):
        r.add_argument(field)
    d = sub.add_parser("detect")
    d.add_argument("source")
    d.add_argument("key_dir")
    d.add_argument("--speed", action="store_true")
    args = vars(parser.parse_args())
    operation = args.pop("operation")
    functions = {"keys": initialize_keys, "inspect": inspect_audio, "render": render, "detect": detect}
    try:
        print(json.dumps(functions[operation](**args), ensure_ascii=False))
    except (ValueError, RuntimeError, OSError) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
