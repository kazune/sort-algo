CFLAGS ?= -Wall -Wextra -Wpedantic

.PHONY: all test clean samples samples-64 samples-10000
all: benchmark trace trace-filter profile

benchmark: main.c sort.c sort.h Makefile
	$(CC) $(CPPFLAGS) -O0 $(CFLAGS) -std=c11 -D_POSIX_C_SOURCE=200809L $(LDFLAGS) main.c sort.c $(LDLIBS) -o $@

trace: main.c sort.c sort.h Makefile
	$(CC) $(CPPFLAGS) -O2 $(CFLAGS) -std=c11 -DTRACE_ENABLED $(LDFLAGS) main.c sort.c $(LDLIBS) -o $@

profile: main.c sort.c sort.h Makefile
	$(CC) $(CPPFLAGS) -O0 $(CFLAGS) -std=c11 -D_POSIX_C_SOURCE=200809L -DTRACE_ENABLED -DPROFILE_ENABLED $(LDFLAGS) main.c sort.c $(LDLIBS) -o $@

trace-filter: trace_filter.c Makefile
	$(CC) $(CPPFLAGS) -O2 $(CFLAGS) -std=c11 -D_POSIX_C_SOURCE=200809L $(LDFLAGS) trace_filter.c $(LDLIBS) -o $@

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
