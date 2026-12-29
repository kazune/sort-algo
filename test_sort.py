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
            (2, 24912, [29188, 29188]),
            (6, 134, [9437, 14184, 18692, 20580, 22628, 26708]),
            (6, 3775, [22907, 22455, 19440, 13259, 9640, 7547]),
            (6, 5921, [17392, 10995, 32021, 27583, 17392, 26799]),
        ]
        algorithms = ("bubble", "insertion", "heap", "quick", "merge", "merge-bottom-up")
        for algorithm in algorithms:
            for size, seed, initial in cases:
                with self.subTest(algorithm=algorithm, size=size, seed=seed):
                    args = (algorithm, "--size", str(size), "--seed", str(seed))
                    trace = self.records("trace", *args)
                    self.assertEqual(trace, self.records("trace", *args))
                    header, start, *events, result = trace
                    self.assertEqual(start, {"type": "initial", "array": initial})
                    legacy = algorithm in ("bubble", "insertion")
                    self.assertEqual(header["version"], 1 if legacy else 2)
                    uses_merge_workspace = algorithm in ("merge", "merge-bottom-up")
                    slots = 2 * size if uses_merge_workspace else size
                    if legacy:
                        self.assertNotIn("slots", header)
                    else:
                        self.assertEqual(header["slots"], slots)
                    self.assertEqual(header["algorithm"], algorithm)
                    self.assertEqual(header["n"], size)
                    self.assertEqual(header["seed"], seed)
                    self.assertEqual(header["generator"], "lcg32-high15-v1")
                    array = initial + [None] * (slots - size)
                    pivot = None
                    counts = Counter()
                    for event in events:
                        kind = event["type"]
                        counts[kind] += 1
                        if kind == "range":
                            self.assertFalse(legacy)
                            self.assertLessEqual(0, event["lo"])
                            self.assertLessEqual(event["lo"], event["hi"])
                            self.assertLessEqual(event["hi"], size)
                            continue
                        i = event["i"]
                        self.assertIn(i, range(slots))
                        if kind == "compare":
                            self.assertEqual(event["left"], array[i])
                            j = event["j"]
                            if algorithm == "insertion":
                                self.assertIsNone(j)
                            elif algorithm == "quick":
                                self.assertIsNone(j)
                                self.assertEqual(event["right"], pivot)
                            else:
                                self.assertIn(j, range(slots))
                                if uses_merge_workspace:
                                    self.assertGreaterEqual(i, size)
                                    self.assertGreaterEqual(j, size)
                                self.assertEqual(event["right"], array[j])
                        elif kind == "swap":
                            j = event["j"]
                            self.assertIn(j, range(size))
                            array[i], array[j] = array[j], array[i]
                        elif kind == "write":
                            if uses_merge_workspace:
                                source = event["from"]
                                self.assertIn(source, range(slots))
                                self.assertEqual(event["value"], array[source])
                                if i >= size:
                                    self.assertEqual(i, size + source)
                                else:
                                    self.assertGreaterEqual(source, size)
                            array[i] = event["value"]
                        elif kind == "pivot":
                            self.assertEqual(algorithm, "quick")
                            pivot = event["value"]
                            self.assertEqual(pivot, array[i])
                        else:
                            self.fail(f"unexpected event {kind}")
                    self.assertEqual(array[:size], sorted(initial))
                    if size > 1 and not legacy:
                        self.assertGreater(counts["range"], 0)
                        if algorithm == "quick":
                            self.assertGreater(counts["pivot"], 0)
                            if len(set(initial)) == 1:
                                self.assertEqual(counts["pivot"], 1)
                                self.assertEqual(counts["swap"], 0)
                        if uses_merge_workspace:
                            self.assertNotIn(None, array[size:])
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

    def test_bottom_up_merge_order(self):
        cases = (
            (0, []),
            (1, []),
            (7, [(0, 2), (2, 4), (4, 6), (0, 4), (4, 7), (0, 7)]),
            (8, [(0, 2), (2, 4), (4, 6), (6, 8), (0, 4), (4, 8), (0, 8)]),
        )
        for size, expected in cases:
            with self.subTest(size=size):
                _, _, *events, result = self.records(
                    "trace", "merge-bottom-up", "--size", str(size), "--seed", "42"
                )
                ranges = [(event["lo"], event["hi"]) for event in events
                          if event["type"] == "range"]
                self.assertEqual(ranges, expected)
                self.assertEqual(result["writes"], 2 * sum(hi - lo for lo, hi in expected))

    def test_hybrid_threshold_and_trace_indices(self):
        common = (
            (0, []),
            (1, []),
            (31, [(0, 31)]),
            (32, [(0, 32)]),
            (64, [(0, 32), (32, 64), (0, 64)]),
        )
        cases = {
            "hybrid": common + (
                (33, [(0, 16), (16, 33), (0, 33)]),
                (65, [(0, 32), (32, 48), (48, 65), (32, 65), (0, 65)]),
            ),
            "hybrid-bottom-up": common + (
                (33, [(0, 32), (0, 33)]),
                (65, [(0, 32), (32, 64), (0, 64), (0, 65)]),
                (96, [(0, 32), (32, 64), (64, 96), (0, 64), (0, 96)]),
            ),
        }
        for algorithm, algorithm_cases in cases.items():
            for size, expected_ranges in algorithm_cases:
                self.check_hybrid_trace(algorithm, size, expected_ranges)

    def check_hybrid_trace(self, algorithm, size, expected_ranges):
        with self.subTest(algorithm=algorithm, size=size):
            args = (algorithm, "--size", str(size), "--seed", "42")
            header, start, *events, result = self.records("trace", *args)
            self.assertEqual(header["version"], 2)
            self.assertEqual(header["slots"], 2 * size)
            measured_header, measured = self.records("benchmark", *args)
            self.assertEqual(measured_header, header)
            self.assertTrue(measured["sorted"])

            initial = start["array"]
            array = initial + [None] * size
            ranges = []
            counts = Counter()
            for event in events:
                kind = event["type"]
                counts[kind] += 1
                if kind == "range":
                    lo, hi = event["lo"], event["hi"]
                    ranges.append((lo, hi))
                    continue

                i = event["i"]
                in_insertion = hi - lo <= 32
                main_range = range(lo, hi)
                workspace_range = range(size + lo, size + hi)
                if kind == "compare":
                    j = event["j"]
                    if in_insertion:
                        self.assertIn(i, main_range)
                        self.assertIsNone(j)
                    else:
                        self.assertIn(i, workspace_range)
                        self.assertIn(j, workspace_range)
                        self.assertEqual(event["right"], array[j])
                    self.assertEqual(event["left"], array[i])
                elif kind == "write":
                    source = event["from"]
                    if in_insertion:
                        self.assertIn(i, main_range)
                        if source is not None:
                            self.assertEqual(source, i - 1)
                            self.assertIn(source, main_range)
                    elif i in workspace_range:
                        self.assertEqual(source, i - size)
                        self.assertIn(source, main_range)
                    else:
                        self.assertIn(i, main_range)
                        self.assertIn(source, workspace_range)
                    if source is not None:
                        self.assertEqual(event["value"], array[source])
                    array[i] = event["value"]
                else:
                    self.fail(f"unexpected hybrid event {kind}")
            self.assertEqual(ranges, expected_ranges)
            self.assertEqual(array[:size], sorted(initial))
            if size <= 32:
                self.assertEqual(array[size:], [None] * size)
            else:
                self.assertNotIn(None, array[size:])
            self.assertEqual(result, {
                "type": "result", "sorted": True,
                "comparisons": counts["compare"],
                "swaps": 0, "writes": counts["write"],
            })

    def test_intro_phases_and_trace_replay(self):
        cases = (
            (0, 0, set()),
            (1, 42, set()),
            (2, 24912, {"insertion"}),
            (32, 42, {"insertion"}),
            (33, 42, {"partition", "insertion"}),
            (512, 532, {"partition", "insertion", "heap"}),
        )
        for size, seed, expected_phases in cases:
            with self.subTest(size=size, seed=seed):
                args = ("intro", "--size", str(size), "--seed", str(seed))
                header, start, *events, result = self.records("trace", *args)
                self.assertEqual(header["version"], 2)
                self.assertEqual(header["slots"], size)
                measured_header, measured = self.records("benchmark", *args)
                self.assertEqual(measured_header, header)
                self.assertTrue(measured["sorted"])

                array = start["array"].copy()
                phases = set()
                counts = Counter()
                saw_offset_heap = False
                active = range(0)
                phase = None
                pivot = None
                for event in events:
                    kind = event["type"]
                    counts[kind] += 1
                    if kind == "range":
                        lo, hi = event["lo"], event["hi"]
                        self.assertTrue(0 <= lo < hi <= size)
                        active = range(lo, hi)
                        phase = event["phase"]
                        phases.add(phase)
                        if phase == "insertion":
                            self.assertLessEqual(len(active), 32)
                        if phase == "heap" and lo > 0 and len(active) > 32:
                            saw_offset_heap = True
                        continue
                    i = event["i"]
                    self.assertIn(i, active)
                    if kind == "pivot":
                        self.assertEqual(phase, "partition")
                        pivot = event["value"]
                        self.assertEqual(pivot, array[i])
                    elif kind == "compare":
                        self.assertEqual(event["left"], array[i])
                        j = event["j"]
                        if phase == "heap":
                            self.assertIn(j, active)
                            self.assertEqual(event["right"], array[j])
                        else:
                            self.assertIsNone(j)
                            if phase == "partition":
                                self.assertEqual(event["right"], pivot)
                    elif kind == "swap":
                        j = event["j"]
                        self.assertIn(j, active)
                        array[i], array[j] = array[j], array[i]
                    elif kind == "write":
                        self.assertEqual(phase, "insertion")
                        array[i] = event["value"]
                    else:
                        self.fail(f"unexpected intro event {kind}")
                self.assertEqual(phases, expected_phases)
                if "heap" in expected_phases:
                    self.assertTrue(saw_offset_heap)
                self.assertEqual(array, sorted(start["array"]))
                self.assertEqual(result, {
                    "type": "result", "sorted": True,
                    "comparisons": counts["compare"],
                    "swaps": counts["swap"], "writes": counts["write"],
                })

    def test_ordered_seeds(self):
        for algorithm in ("insertion", "intro"):
            for size in (0, 1, 64):
                with self.subTest(algorithm=algorithm, size=size):
                    args = (algorithm, "--size", str(size), "--seed")
                    base = self.records("trace", *args, "0")
                    self.assertEqual(base[0]["seed"], 0)
                    ascending = sorted(base[1]["array"])
                    for mode, expected in (
                        ("asc", ascending), ("desc", ascending[::-1])
                    ):
                        header, initial, *events, result = self.records(
                            "trace", *args, mode
                        )
                        self.assertEqual(header, {**base[0], "seed": mode})
                        self.assertEqual(initial["array"], expected)
                        array = expected.copy()
                        for event in events:
                            if event["type"] == "swap":
                                i, j = event["i"], event["j"]
                                array[i], array[j] = array[j], array[i]
                            elif event["type"] == "write":
                                array[event["i"]] = event["value"]
                        self.assertEqual(array, ascending)
                        self.assertTrue(result["sorted"])
                        benchmark_header, measured = self.records(
                            "benchmark", *args, mode
                        )
                        self.assertEqual(benchmark_header, header)
                        self.assertTrue(measured["sorted"])

    def test_input_set_and_order(self):
        for size in (0, 1, 40):
            args = ("intro", "--size", str(size), "--seed", "42")
            random_values = self.records("trace", *args)[1]["array"]
            for input_set, values in (
                ("rand", random_values), ("uniq", list(range(size))), ("equal", [0] * size)
            ):
                for order in ("generated", "asc", "desc"):
                    with self.subTest(size=size, input_set=input_set, order=order):
                        options = (*args, "--set", input_set, "--order", order)
                        header, initial, *events, result = self.records("trace", *options)
                        self.assertEqual(header["seed"], 42)
                        self.assertEqual(header["set"], input_set)
                        self.assertEqual(header["order"], order)
                        self.assertEqual(self.records("benchmark", *options)[0], header)
                        self.assertEqual(self.records("trace", *options)[1], initial)
                        if order == "generated" and input_set == "uniq":
                            self.assertEqual(sorted(initial["array"]), values)
                            if size > 1:
                                self.assertNotEqual(initial["array"], values)
                        elif order == "generated":
                            self.assertEqual(initial["array"], values)
                        else:
                            self.assertEqual(
                                initial["array"], sorted(values, reverse=order == "desc")
                            )
                        self.assertTrue(result["sorted"])

        for extra in (
            ("--set", "invalid"), ("--order", "invalid"),
            ("--set", "uniq", "--set", "rand"),
            ("--order", "asc", "--order", "desc"),
        ):
            self.assert_rejected("trace", "intro", "--size", "2", "--seed", "42", *extra)
        self.assert_rejected(
            "trace", "intro", "--size", "2", "--seed", "asc", "--order", "desc"
        )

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
                (), ("unknown", "--size", "1", "--seed", "42"), ("quick",), ("bubble", "--size", "5"),
                (*valid, "--size", "5"), (*valid, "--seed", "42"),
                (*valid, "--unknown", "1"), (*valid, "--size"),
                ("bubble", "--size", "1", "--seed", "ascending"),
                ("bubble", "--size", "1", "--seed", "asc", "--seed", "desc"),
                ("bubble", "--size", "-1", "--seed", "42"),
                ("bubble", "--size", "1", "--seed", "4294967296"),
                ("bubble", "--size", "1", "--seed", " 42"),
                ("bubble", "--size", "18446744073709551616", "--seed", "42"),
            ):
                with self.subTest(program=program, args=args):
                    self.assert_rejected(program, *args)
        self.assert_rejected("trace", *valid, "--repeat", "1")
        self.assert_rejected("trace", "hybrid", "--size", "-1", "--seed", "42")
        self.assert_rejected("benchmark", *valid, "--repeat", "0")
        self.assert_rejected("benchmark", *valid, "--repeat", "1", "--repeat", "2")

    def test_profile_checkpoints_match_trace(self):
        algorithms = ("bubble", "insertion", "heap", "quick", "merge", "merge-bottom-up",
                      "hybrid", "hybrid-bottom-up", "intro")
        for algorithm in algorithms:
            for size in (0, 1, 65):
                with self.subTest(algorithm=algorithm, size=size):
                    args = (algorithm, "--size", str(size), "--seed", "42")
                    trace_header, _, *events, _ = self.records("trace", *args)
                    header, *points, result = self.records(
                        "profile", *args, "--every", "10"
                    )
                    self.assertEqual(header, trace_header)
                    self.assertEqual(result["events"], len(events))
                    self.assertEqual(result["every"], 10)
                    self.assertTrue(result["sorted"])
                    self.assertEqual([point["event"] for point in points],
                                     list(range(10, len(events) + 1, 10)))
                    self.assertTrue(all(point["type"] == "checkpoint" for point in points))
                    times = [0, *(point["elapsed_ns"] for point in points), result["elapsed_ns"]]
                    self.assertEqual(times, sorted(times))

        args = ("bubble", "--size", "2", "--seed", "42")
        _, point, result = self.records("profile", *args, "--every", "2")
        self.assertEqual(point["event"], result["events"])
        self.assertLessEqual(point["elapsed_ns"], result["elapsed_ns"])
        self.assertEqual(self.records("profile", *args)[-1]["every"], 10000)
        for extra in (("--every", "0"), ("--every", "-1"), ("--every", "1", "--every", "2"),
                      ("--repeat", "1")):
            self.assert_rejected("profile", *args, *extra)
        for program in ("benchmark", "trace"):
            self.assert_rejected(program, *args, "--every", "1")

    def filter_trace(self, trace, *args):
        return subprocess.run(
            ["./trace-filter", *args], input=trace, capture_output=True, text=True
        )

    def test_filtered_trace(self):
        algorithms = ("bubble", "insertion", "heap", "quick", "merge", "merge-bottom-up",
                      "hybrid", "hybrid-bottom-up", "intro")
        for algorithm in algorithms:
            with self.subTest(algorithm=algorithm):
                trace = invoke("trace", algorithm, "--size", "65", "--seed", "42",
                               "--set", "rand")
                self.assertEqual(trace.returncode, 0, trace.stderr)
                records = [json.loads(line) for line in trace.stdout.splitlines()]
                process = self.filter_trace(trace.stdout, "--cells", "7")
                self.assertEqual(process.returncode, 0, process.stderr)
                header, *events, result = map(json.loads, process.stdout.splitlines())
                self.assertEqual(header["type"], "filtered-header")
                indices = [i * 64 // 6 for i in range(7)]
                initial = records[1]["array"]
                self.assertEqual(header["cells"], [[i, initial[i]] for i in indices])
                self.assertEqual(header["slots"], records[0].get("slots", 65))
                cells = dict(header["cells"])
                for event in events:
                    kind = event["type"]
                    if kind == "compare":
                        self.assertTrue(event["i"] in cells or event["j"] in cells)
                    elif kind == "swap":
                        self.assertEqual({i for i, _ in event["updates"]},
                                         {event["i"], event["j"]} & cells.keys())
                        cells.update(event["updates"])
                    elif kind == "write":
                        self.assertIn(event["i"], cells)
                        cells[event["i"]] = event["value"]
                self.assertEqual(list(cells.values()), [sorted(initial)[i] for i in indices])
                self.assertEqual(result, {**records[-1], "visible_events": len(events)})
                self.assertEqual(
                    [event for event in events if event["type"] in ("range", "pivot")],
                    [event for event in records if event["type"] in ("range", "pivot")],
                )

    def test_filter_edge_cases_and_invalid_input(self):
        for size, requested, expected in ((0, 64, []), (1, 64, [0]), (5, 1, [0]),
                                           (5, 64, list(range(5)))):
            trace = self.records("trace", "heap", "--size", str(size), "--seed", "desc")
            content = "".join(json.dumps(row, separators=(",", ":")) + "\n" for row in trace)
            process = self.filter_trace(content, "--cells", str(requested))
            self.assertEqual(process.returncode, 0, process.stderr)
            header = json.loads(process.stdout.splitlines()[0])
            self.assertEqual(header["seed"], "desc")
            self.assertEqual(header["order"], "desc")
            self.assertEqual([i for i, _ in header["cells"]], expected)

        trace = invoke("trace", "bubble", "--size", "2", "--seed", "42").stdout
        lines = trace.splitlines(keepends=True)
        for malformed in (
            "", "".join(lines[:-1]), trace[:-1], trace + lines[-1],
            "".join(lines[:2] + ['{"type":"swap","i":2,"j":0}\n'] + lines[2:]),
            "".join(lines[:2] + ['{"type":"swap","i":18446744073709551616,"j":0}\n']
                    + lines[2:]),
        ):
            process = self.filter_trace(malformed, "--cells", "1")
            self.assertNotEqual(process.returncode, 0)
            self.assertTrue(process.stderr)
            self.assertNotIn('"type":"result"', process.stdout)
        for args in ((), ("--cells", "0"), ("--cells", "-1"), ("--cells", "2x")):
            self.assertNotEqual(self.filter_trace(trace, *args).returncode, 0)

    def test_trace_exceeds_previous_event_limit(self):
        with subprocess.Popen(
            ["./trace", "bubble", "--size", "2000", "--seed", "42"],
            stdout=subprocess.PIPE,
        ) as trace:
            filtered = subprocess.Popen(["./trace-filter", "--cells", "1"],
                                        stdin=trace.stdout, stdout=subprocess.PIPE,
                                        stderr=subprocess.PIPE, text=True)
            trace.stdout.close()
            with filtered:
                output, stderr = filtered.communicate()
                self.assertEqual(filtered.returncode, 0, stderr)
            self.assertEqual(trace.wait(), 0)
        result = json.loads(output.splitlines()[-1])
        self.assertGreater(result["comparisons"] + result["swaps"], 1_000_000)
        self.assertTrue(result["sorted"])


if __name__ == "__main__":
    unittest.main()
