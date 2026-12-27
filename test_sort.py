import json
import subprocess
import unittest
from collections import Counter


def invoke(program, *args):
    return subprocess.run(
        [f"./{program}", *args], capture_output=True, text=True
    )


class SortTest(unittest.TestCase):
    def records(self, program, *args):
        process = invoke(program, *args)
        self.assertEqual(process.returncode, 0, process.stderr)
        self.assertEqual(process.stderr, "")
        return [json.loads(line) for line in process.stdout.splitlines()]

    def test_trace_replay_and_benchmark(self):
        cases = [
            (0, 0, []),
            (1, 4294967295, [7722]),
            (6, 134, [9437, 14184, 18692, 20580, 22628, 26708]),
            (6, 3775, [22907, 22455, 19440, 13259, 9640, 7547]),
            (6, 5921, [17392, 10995, 32021, 27583, 17392, 26799]),
        ]
        for algorithm in ("bubble", "insertion"):
            for size, seed, initial in cases:
                with self.subTest(algorithm=algorithm, size=size, seed=seed):
                    args = (algorithm, "--size", str(size), "--seed", str(seed))
                    trace = self.records("trace", *args)
                    self.assertEqual(trace, self.records("trace", *args))
                    header, start, *events, result = trace
                    self.assertEqual(start, {"type": "initial", "array": initial})
                    self.assertEqual(header["version"], 1)
                    self.assertEqual(header["algorithm"], algorithm)
                    self.assertEqual(header["n"], size)
                    self.assertEqual(header["seed"], seed)
                    self.assertEqual(header["generator"], "lcg32-high15-v1")
                    array = initial.copy()
                    counts = Counter()
                    for event in events:
                        kind = event["type"]
                        counts[kind] += 1
                        i = event["i"]
                        self.assertIn(i, range(size))
                        if kind == "compare":
                            self.assertEqual(event["left"], array[i])
                            j = event["j"]
                            if algorithm == "insertion":
                                self.assertIsNone(j)
                            else:
                                self.assertIn(j, range(size))
                                self.assertEqual(event["right"], array[j])
                        elif kind == "swap":
                            j = event["j"]
                            self.assertIn(j, range(size))
                            array[i], array[j] = array[j], array[i]
                        elif kind == "write":
                            array[i] = event["value"]
                        else:
                            self.fail(f"unexpected event {kind}")
                    self.assertEqual(array, sorted(initial))
                    self.assertEqual(result, {
                        "type": "result", "sorted": True,
                        "comparisons": counts["compare"],
                        "swaps": counts["swap"], "writes": counts["write"],
                    })
                    for repeat in ("1", "2", "3"):
                        measured_header, measured = self.records(
                            "benchmark", *args, "--repeat", repeat
                        )
                        self.assertEqual(measured_header, header)
                        self.assertEqual(measured["type"], "result")
                        self.assertIs(measured["sorted"], True)
                        self.assertEqual(measured["repeat"], int(repeat))
                        self.assertGreaterEqual(measured["elapsed_ns"], 0)

    def assert_rejected(self, program, *args):
        process = invoke(program, *args)
        self.assertNotEqual(process.returncode, 0)
        self.assertEqual(process.stdout, "")
        self.assertTrue(process.stderr)
        return process.stderr

    def test_invalid_arguments(self):
        valid = ("bubble", "--size", "5", "--seed", "42")
        for program in ("benchmark", "trace"):
            for args in (
                (), ("quick",), ("bubble", "--size", "5"),
                (*valid, "--size", "5"), (*valid, "--seed", "42"),
                (*valid, "--unknown", "1"), (*valid, "--size"),
                ("bubble", "--size", "-1", "--seed", "42"),
                ("bubble", "--size", "1", "--seed", "4294967296"),
                ("bubble", "--size", "1", "--seed", " 42"),
                ("bubble", "--size", "18446744073709551616", "--seed", "42"),
            ):
                with self.subTest(program=program, args=args):
                    self.assert_rejected(program, *args)
        self.assert_rejected("trace", *valid, "--repeat", "1")
        self.assert_rejected("benchmark", *valid, "--repeat", "0")
        self.assert_rejected("benchmark", *valid, "--repeat", "1", "--repeat", "2")

    def test_trace_limit(self):
        error = self.assert_rejected(
            "trace", "bubble", "--size", "2000", "--seed", "42"
        )
        self.assertIn("trace event limit exceeded", error)


if __name__ == "__main__":
    unittest.main()
