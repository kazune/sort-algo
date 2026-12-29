CFLAGS ?= -O0 -Wall -Wextra -Wpedantic

.PHONY: all test clean
all: benchmark trace trace-filter profile

benchmark: main.c sort.c sort.h
	$(CC) $(CPPFLAGS) $(CFLAGS) -std=c11 -D_POSIX_C_SOURCE=200809L $(LDFLAGS) main.c sort.c $(LDLIBS) -o $@

trace: main.c sort.c sort.h
	$(CC) $(CPPFLAGS) $(CFLAGS) -std=c11 -DTRACE_ENABLED $(LDFLAGS) main.c sort.c $(LDLIBS) -o $@

profile: main.c sort.c sort.h
	$(CC) $(CPPFLAGS) $(CFLAGS) -std=c11 -D_POSIX_C_SOURCE=200809L -DTRACE_ENABLED -DPROFILE_ENABLED $(LDFLAGS) main.c sort.c $(LDLIBS) -o $@

trace-filter: trace_filter.c
	$(CC) $(CPPFLAGS) $(CFLAGS) -std=c11 -D_POSIX_C_SOURCE=200809L $(LDFLAGS) trace_filter.c $(LDLIBS) -o $@

test: all
	python3 test_sort.py

clean:
	rm -f benchmark trace trace-filter profile
