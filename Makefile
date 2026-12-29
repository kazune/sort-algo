CFLAGS ?= -Wall -Wextra -Wpedantic

C_DIR := src/c
SORT_SOURCES := $(C_DIR)/main.c $(C_DIR)/sort.c
SORT_DEPS := $(SORT_SOURCES) $(C_DIR)/sort.h Makefile
FILTER_SOURCE := $(C_DIR)/trace_filter.c
VIEWER_DIR := src/viewer
VIEWER_MODULES := $(wildcard $(VIEWER_DIR)/*.mjs)
VIEWER_OUTPUTS := dist/index.html dist/viewer/style.css $(VIEWER_MODULES:$(VIEWER_DIR)/%=dist/viewer/%)

SAMPLE_CACHE := .sample-cache
SAMPLE_64_STAMP := $(SAMPLE_CACHE)/samples-64
SAMPLE_10000_STAMP := $(SAMPLE_CACHE)/samples-10000
SAMPLE_64_DIR := dist/samples/rand-64-seed-42
SAMPLE_10000_DIR := dist/samples/rand-10000-seed-42
ALGORITHMS := bubble insertion heap quick merge merge-bottom-up hybrid hybrid-bottom-up intro
FULL_TRACE_ALGORITHMS := $(filter-out bubble insertion,$(ALGORITHMS))
SAMPLE_64_FILES := $(addprefix $(SAMPLE_64_DIR)/,$(ALGORITHMS:%=%.benchmark.jsonl) $(ALGORITHMS:%=%.trace.jsonl))
SAMPLE_10000_FILES := $(addprefix $(SAMPLE_10000_DIR)/,$(ALGORITHMS:%=%.benchmark.jsonl) \
	$(ALGORITHMS:%=%.trace.filtered.jsonl.zst) $(FULL_TRACE_ALGORITHMS:%=%.trace.full.jsonl.zst) \
	$(FULL_TRACE_ALGORITHMS:%=%.profile.jsonl))

.PHONY: all build test clean samples samples-64 samples-10000 force-samples
all: benchmark trace trace-filter profile

build: $(SAMPLE_64_STAMP) $(SAMPLE_10000_STAMP) $(VIEWER_OUTPUTS)

dist dist/viewer:
	mkdir -p $@

dist/index.html: $(VIEWER_DIR)/index.html | dist
	cp $< $@

dist/viewer/%: $(VIEWER_DIR)/% | dist/viewer
	cp $< $@

benchmark: $(SORT_DEPS)
	$(CC) $(CPPFLAGS) -O0 $(CFLAGS) -std=c11 -D_POSIX_C_SOURCE=200809L $(LDFLAGS) $(SORT_SOURCES) $(LDLIBS) -o $@

trace: $(SORT_DEPS)
	$(CC) $(CPPFLAGS) -O2 $(CFLAGS) -std=c11 -DTRACE_ENABLED $(LDFLAGS) $(SORT_SOURCES) $(LDLIBS) -o $@

profile: $(SORT_DEPS)
	$(CC) $(CPPFLAGS) -O0 $(CFLAGS) -std=c11 -D_POSIX_C_SOURCE=200809L -DTRACE_ENABLED -DPROFILE_ENABLED $(LDFLAGS) $(SORT_SOURCES) $(LDLIBS) -o $@

trace-filter: $(FILTER_SOURCE) Makefile
	$(CC) $(CPPFLAGS) -O2 $(CFLAGS) -std=c11 -D_POSIX_C_SOURCE=200809L $(LDFLAGS) $(FILTER_SOURCE) $(LDLIBS) -o $@

samples: samples-64 samples-10000

samples-64: $(SAMPLE_64_STAMP)

samples-10000: $(SAMPLE_10000_STAMP)

# An explicit sample target remeasures even when its files and stamp are current.
$(SAMPLE_64_STAMP): benchmark trace
$(SAMPLE_10000_STAMP): benchmark trace trace-filter profile

ifneq ($(strip $(filter samples samples-64,$(MAKECMDGOALS)) $(filter-out $(wildcard $(SAMPLE_64_FILES)),$(SAMPLE_64_FILES))),)
$(SAMPLE_64_STAMP): force-samples
endif

ifneq ($(strip $(filter samples samples-10000,$(MAKECMDGOALS)) $(filter-out $(wildcard $(SAMPLE_10000_FILES)),$(SAMPLE_10000_FILES))),)
$(SAMPLE_10000_STAMP): force-samples
endif

$(SAMPLE_64_STAMP) $(SAMPLE_10000_STAMP): $(SAMPLE_CACHE)/samples-%: generate_samples.py | $(SAMPLE_CACHE)
	python3 generate_samples.py $*
	touch $@

$(SAMPLE_CACHE):
	mkdir -p $@

test: all
	python3 test_sort.py

clean:
	rm -f benchmark trace trace-filter profile
	rm -rf dist $(SAMPLE_CACHE)
