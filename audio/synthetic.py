"""Generate an original stereo fixture using FFmpeg's synthesis filters."""
import subprocess
from pathlib import Path


def synthesize(destination: Path, seed: int = 27, duration: int = 82) -> None:
    # Independent, amplitude-modulated pink noise plus a decaying chord/beat.
    # Wide-band energy matters for a meaningful watermark smoke test.
    tones = (
        "aevalsrc=0.15*sin(2*PI*110*t)*exp(-3*mod(t\\,1))"
        "+0.08*sin(2*PI*277.18*t)*exp(-4*mod(t\\,0.75))"
        "+0.07*sin(2*PI*329.63*t)*exp(-5*mod(t\\,0.5)):s=48000"
    )
    graph = (
        "[0:a]tremolo=f=2:d=0.85[l];[1:a]tremolo=f=4:d=0.75[r];"
        "[l][r]amerge=inputs=2[st];[2:a]pan=stereo|c0=c0|c1=c0[music];"
        "[st][music]amix=inputs=2:normalize=0[out]"
    )
    subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i",
        f"anoisesrc=color=pink:amplitude=0.55:r=48000:s={seed}",
        "-f", "lavfi", "-i", f"anoisesrc=color=pink:amplitude=0.48:r=48000:s={seed + 1}",
        "-f", "lavfi", "-i", tones, "-filter_complex", graph, "-map", "[out]",
        "-t", str(duration), "-c:a", "pcm_s24le", str(destination)
    ], check=True, timeout=180)
