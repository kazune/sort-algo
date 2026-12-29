import argparse
from contextlib import ExitStack
import fcntl
from pathlib import Path
import shutil
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parent
SAMPLES = ROOT / "samples"
VIEWER = ROOT / "src" / "viewer"
ALGORITHMS = (
    "bubble",
    "insertion",
    "heap",
    "quick",
    "merge",
    "merge-bottom-up",
    "hybrid",
    "hybrid-bottom-up",
    "intro",
)
FULL_TRACE_ALGORITHMS = ALGORITHMS[2:]


def command(program, algorithm, size, *options):
    return [ROOT / program, algorithm, "--size", str(size), "--seed", "42",
            "--set", "rand", *options]


def benchmarks(staging, size):
    repeat = "101" if size == 64 else "5"
    rotations = [ALGORITHMS[i:] + ALGORITHMS[:i] for i in range(len(ALGORITHMS))]
    orders = rotations + [order[::-1] for order in rotations]
    with ExitStack() as stack:
        outputs = {
            algorithm: stack.enter_context((staging / f"{algorithm}.benchmark.jsonl").open("wb"))
            for algorithm in ALGORITHMS
        }
        for order in orders:
            for algorithm in order:
                subprocess.run(command("benchmark", algorithm, size, "--repeat", repeat),
                               stdout=outputs[algorithm], check=True)


def write_output(path, *commands):
    with path.open("wb") as output, ExitStack() as stack:
        processes = []
        upstream = None
        for index, args in enumerate(commands):
            sink = output if index == len(commands) - 1 else subprocess.PIPE
            try:
                process = stack.enter_context(subprocess.Popen(args, stdin=upstream, stdout=sink))
            finally:
                if upstream is not None:
                    upstream.close()
            processes.append(process)
            upstream = process.stdout

        for process in reversed(processes):
            process.wait()
        for args, process in zip(commands, processes):
            if process.returncode:
                raise subprocess.CalledProcessError(process.returncode, args)


def generate(size, zstd):
    destination = SAMPLES / f"rand-{size}-seed-42"
    print(f"Generating {size:,}-element samples", flush=True)
    with tempfile.TemporaryDirectory(prefix=".generate-", dir=SAMPLES) as temporary:
        staging = Path(temporary)
        benchmarks(staging, size)
        for algorithm in ALGORITHMS:
            trace = command("trace", algorithm, size)
            if size == 64:
                write_output(staging / f"{algorithm}.trace.jsonl", trace)
            else:
                compress = [zstd, "-9", "-q", "-c"]
                write_output(staging / f"{algorithm}.trace.filtered.jsonl.zst",
                             trace, [ROOT / "trace-filter", "--cells", "64"], compress)
                if algorithm in FULL_TRACE_ALGORITHMS:
                    write_output(staging / f"{algorithm}.trace.full.jsonl.zst", trace, compress)
                    write_output(staging / f"{algorithm}.profile.jsonl",
                                 command("profile", algorithm, size, "--every", "10000"))
            print(f"  {algorithm}", flush=True)

        destination.mkdir(exist_ok=True)
        published = []
        for sample in staging.iterdir():
            target = destination / sample.name
            sample.replace(target)
            published.append(target)
    print(f"Saved samples in {destination.relative_to(ROOT)}", flush=True)
    return published


def publish_dist(files):
    destination = ROOT / "dist"
    with tempfile.TemporaryDirectory(prefix=".build-", dir=ROOT) as temporary:
        staging = Path(temporary) / "dist"
        viewer = staging / "viewer"
        viewer.mkdir(parents=True)
        shutil.copyfile(VIEWER / "index.html", staging / "index.html")
        shutil.copyfile(VIEWER / "style.css", viewer / "style.css")
        for module in VIEWER.glob("*.mjs"):
            shutil.copyfile(module, viewer / module.name)
        for sample in files:
            target = staging / "samples" / sample.relative_to(SAMPLES)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(sample, target)

        previous = Path(temporary) / "previous"
        if destination.exists():
            destination.rename(previous)
        try:
            staging.rename(destination)
        except OSError:
            if previous.exists():
                previous.rename(destination)
            raise
    print("Built dist/", flush=True)


def main():
    parser = argparse.ArgumentParser(description="Generate sorting viewer samples.")
    parser.add_argument("--dist", action="store_true", help="publish the static viewer")
    parser.add_argument("sizes", nargs="+", type=int, choices=(64, 10000))
    args = parser.parse_args()
    if args.dist and set(args.sizes) != {64, 10000}:
        parser.error("--dist requires both sample sizes")
    zstd = shutil.which("zstd")
    if 10000 in args.sizes and zstd is None:
        parser.exit(1, "generate_samples: zstd is required for 10000-element samples\n")

    SAMPLES.mkdir(exist_ok=True)
    # Keep separately invoked sample targets from benchmarking concurrently.
    with (SAMPLES / ".generate.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            files = []
            for size in dict.fromkeys(args.sizes):
                files.extend(generate(size, zstd))
            if args.dist:
                publish_dist(files)
        except (OSError, subprocess.CalledProcessError) as error:
            parser.exit(1, f"generate_samples: {error}\n")


if __name__ == "__main__":
    main()
