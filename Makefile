CFLAGS ?= -Wall -Wextra -Wpedantic

C_DIR := src/c
SORT_SOURCES := $(C_DIR)/main.c $(C_DIR)/sort.c
SORT_DEPS := $(SORT_SOURCES) $(C_DIR)/sort.h Makefile
FILTER_SOURCE := $(C_DIR)/trace_filter.c
VIEWER_DIR := src/viewer
VIEWER_MODULES := $(wildcard $(VIEWER_DIR)/*.mjs)
VIEWER_OUTPUTS := dist/index.html dist/viewer/style.css $(VIEWER_MODULES:$(VIEWER_DIR)/%=dist/viewer/%)

.PHONY: all build test clean samples samples-64 samples-10000
all: benchmark trace trace-filter profile

build: samples $(VIEWER_OUTPUTS)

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

samples: all
	python3 generate_samples.py 64 10000

samples-64: benchmark trace
	python3 generate_samples.py 64

samples-10000: all
	python3 generate_samples.py 10000

test: all
	python3 test_sort.py

clean:
	rm -f benchmark trace trace-filter profile
	rm -rf dist
