"""Benchmark: the same Q&A set on Claude native and on the project's tailorkit toolkit (spec/benchmark.md)."""


class BenchError(ValueError):
    """Bad input or an unusable environment; the CLI maps it to exit code 2."""
