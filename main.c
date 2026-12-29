#include "sort.h"

#include <errno.h>
#include <inttypes.h>
#include <limits.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

typedef enum { SET_RAND, SET_UNIQ, SET_EQUAL } InputSet;
typedef enum { ORDER_GENERATED, ORDER_ASC, ORDER_DESC } InputOrder;

static const char *const set_names[] = { "rand", "uniq", "equal" };
static const char *const order_names[] = { "generated", "asc", "desc" };

typedef struct {
    Algorithm algorithm;
    const char *name;
    size_t size;
    uint32_t seed;
    const char *seed_order;
    InputSet set;
    InputOrder order;
    bool describe_input;
    size_t repeat;
#ifdef PROFILE_ENABLED
    uintmax_t every;
#endif /* #ifdef PROFILE_ENABLED */
} Options;

static void
fail(const char *message)
{
    fprintf(stderr, "%s\n", message);
    exit(EXIT_FAILURE);
}

static uintmax_t
decimal(const char *argument, uintmax_t maximum)
{
    uintmax_t number;

    if (*argument == '\0' || argument[strspn(argument, "0123456789")] != '\0') {
        fail("expected an unsigned decimal integer");
    }
    errno = 0;
    number = strtoumax(argument, NULL, 10);
    if (errno == ERANGE || number > maximum) {
        fail("integer out of range");
    }
    return number;
}

static size_t
slot_multiplier(Algorithm algorithm)
{
    return algorithm == MERGE || algorithm == MERGE_BOTTOM_UP ||
           algorithm == HYBRID || algorithm == HYBRID_BOTTOM_UP ? 2 : 1;
}

static Options
parse(int argc, char **argv)
{
    Options options = { .repeat = 1 };
    bool have_size;
    bool have_seed;
    bool have_set = false;
    bool have_order = false;
#ifdef PROFILE_ENABLED
    bool have_every = false;
#elif !defined(TRACE_ENABLED) /* #ifdef PROFILE_ENABLED */
    bool have_repeat;
#endif /* #ifdef PROFILE_ENABLED */
    int i;
    const char *flag;

    if (argc < 2) {
        fail("expected algorithm: bubble, insertion, heap, quick, merge, merge-bottom-up, hybrid, hybrid-bottom-up, or intro");
    }
    options.name = argv[1];
    if (strcmp(options.name, "bubble") == 0) {
        options.algorithm = BUBBLE;
    } else if (strcmp(options.name, "insertion") == 0) {
        options.algorithm = INSERTION;
    } else if (strcmp(options.name, "heap") == 0) {
        options.algorithm = HEAP;
    } else if (strcmp(options.name, "quick") == 0) {
        options.algorithm = QUICK;
    } else if (strcmp(options.name, "merge") == 0) {
        options.algorithm = MERGE;
    } else if (strcmp(options.name, "merge-bottom-up") == 0) {
        options.algorithm = MERGE_BOTTOM_UP;
    } else if (strcmp(options.name, "hybrid") == 0) {
        options.algorithm = HYBRID;
    } else if (strcmp(options.name, "hybrid-bottom-up") == 0) {
        options.algorithm = HYBRID_BOTTOM_UP;
    } else if (strcmp(options.name, "intro") == 0) {
        options.algorithm = INTRO;
    } else {
        fail("unknown algorithm");
    }

    have_size = false;
    have_seed = false;
#ifdef PROFILE_ENABLED
    options.every = 10000;
#elif !defined(TRACE_ENABLED) /* #ifdef PROFILE_ENABLED */
    have_repeat = false;
#endif /* #ifdef PROFILE_ENABLED */
    for (i = 2; i < argc; ++i) {
        flag = argv[i];
        if (++i == argc) {
            fail("option requires a value");
        }
        if (strcmp(flag, "--size") == 0 && !have_size) {
            options.size = decimal(argv[i], SIZE_MAX / sizeof(int) /
                                   slot_multiplier(options.algorithm));
            have_size = true;
        } else if (strcmp(flag, "--seed") == 0 && !have_seed) {
            if (strcmp(argv[i], "asc") == 0 || strcmp(argv[i], "desc") == 0) {
                options.seed_order = argv[i];
                options.order = strcmp(argv[i], "asc") == 0 ? ORDER_ASC : ORDER_DESC;
            } else {
                options.seed = decimal(argv[i], UINT32_MAX);
            }
            have_seed = true;
        } else if (strcmp(flag, "--set") == 0 && !have_set) {
            if (strcmp(argv[i], "rand") == 0) {
                options.set = SET_RAND;
            } else if (strcmp(argv[i], "uniq") == 0) {
                options.set = SET_UNIQ;
            } else if (strcmp(argv[i], "equal") == 0) {
                options.set = SET_EQUAL;
            } else {
                fail("--set must be rand, uniq, or equal");
            }
            have_set = true;
        } else if (strcmp(flag, "--order") == 0 && !have_order) {
            if (strcmp(argv[i], "generated") == 0) {
                options.order = ORDER_GENERATED;
            } else if (strcmp(argv[i], "asc") == 0) {
                options.order = ORDER_ASC;
            } else if (strcmp(argv[i], "desc") == 0) {
                options.order = ORDER_DESC;
            } else {
                fail("--order must be generated, asc, or desc");
            }
            have_order = true;
#ifdef PROFILE_ENABLED
        } else if (strcmp(flag, "--every") == 0 && !have_every) {
            options.every = decimal(argv[i], UINTMAX_MAX);
            if (options.every == 0) {
                fail("--every must be positive");
            }
            have_every = true;
#elif !defined(TRACE_ENABLED) /* #ifdef PROFILE_ENABLED */
        } else if (strcmp(flag, "--repeat") == 0 && !have_repeat) {
            options.repeat = decimal(argv[i], SIZE_MAX / sizeof(uint64_t));
            if (options.repeat == 0) {
                fail("--repeat must be positive");
            }
            have_repeat = true;
#endif /* #ifdef PROFILE_ENABLED */
        } else {
            fail("unknown or duplicate option");
        }
    }
    if (!have_size || !have_seed) {
        fail("--size and --seed are required");
    }
    options.describe_input = have_set || have_order;
    if (options.seed_order && options.describe_input) {
        fail("--set and --order require a numeric seed");
    }
    if (options.set == SET_UNIQ && options.size > 0 &&
        (options.size - 1 > (uintmax_t)INT_MAX || options.size > (uintmax_t)UINT32_MAX)) {
        fail("--size out of range for --set uniq");
    }
    return options;
}

static void *
allocate(size_t bytes)
{
    void *memory = malloc(bytes ? bytes : 1);
    if (!memory) {
        fail("allocation failed");
    }
    return memory;
}

static uint32_t
next_random(uint32_t state)
{
    return state * UINT32_C(1664525) + UINT32_C(1013904223);
}

static void
generate(int *array, Options options)
{
    size_t i;
    size_t j;
    uint32_t state = options.seed;
    uint32_t bucket;
    int value;

    for (i = 0; i < options.size; ++i) {
        switch (options.set) {
        case SET_RAND:
            state = next_random(state);
            array[i] = (int)(state >> 17);
            break;
        case SET_UNIQ:
            array[i] = (int)i;
            break;
        case SET_EQUAL:
            array[i] = 0;
            break;
        }
    }

    if (options.set == SET_UNIQ && options.order == ORDER_GENERATED) {
        for (i = options.size; i > 1; --i) {
            bucket = UINT32_MAX / (uint32_t)i;
            do {
                state = next_random(state);
                j = state / bucket;
            } while (j >= i);
            value = array[i - 1];
            array[i - 1] = array[j];
            array[j] = value;
        }
    }
}

static int
compare_ints(const void *a, const void *b)
{
    int left = *(const int *)a;
    int right = *(const int *)b;
    return (left > right) - (left < right);
}

static void
verify(const int *array, const int *expected, size_t n)
{
    size_t i;

    for (i = 0; i < n; ++i) {
        if (array[i] != expected[i]) {
            fail("sort result differs from reference");
        }
    }
}

static void
header(Options options)
{
    int version = options.algorithm == BUBBLE || options.algorithm == INSERTION ? 1 : 2;

    printf("{\"type\":\"header\",\"version\":%d,\"algorithm\":\"%s\","
           "\"n\":%zu,\"seed\":", version, options.name, options.size);
    if (options.seed_order) {
        printf("\"%s\"", options.seed_order);
    } else {
        printf("%" PRIu32, options.seed);
    }
    if (options.set == SET_UNIQ) {
        printf(",\"generator\":\"lcg32-fisher-yates-v1\"");
    } else if (options.set == SET_EQUAL) {
        printf(",\"generator\":\"constant-zero-v1\"");
    } else {
        printf(",\"generator\":\"lcg32-high15-v1\"");
    }
    if (options.describe_input) {
        printf(",\"set\":\"%s\",\"order\":\"%s\"",
               set_names[options.set], order_names[options.order]);
    }
    if (version == 2) {
        printf(",\"slots\":%zu", options.size * slot_multiplier(options.algorithm));
    }
    puts("}");
}

#if !defined(TRACE_ENABLED) || defined(PROFILE_ENABLED)
static uint64_t
timestamp(void)
{
    struct timespec now;
    if (clock_gettime(CLOCK_MONOTONIC, &now) != 0) {
        fail("monotonic clock failed");
    }
    return (uint64_t)now.tv_sec * UINT64_C(1000000000) + (uint64_t)now.tv_nsec;
}

#endif /* !defined(TRACE_ENABLED) || defined(PROFILE_ENABLED) */

#if defined(PROFILE_ENABLED)
static uintmax_t event_count;
static uintmax_t next_checkpoint;
static uintmax_t checkpoint_interval;
static size_t checkpoint_count;
static size_t checkpoint_capacity;
static uint64_t profile_start;
static uint64_t *checkpoints;

void
record(EventType type, size_t i, size_t j, int left, int right)
{
    (void)type;
    (void)i;
    (void)j;
    (void)left;
    (void)right;
    ++event_count;
    if (checkpoints && event_count == next_checkpoint) {
        if (checkpoint_count == checkpoint_capacity) {
            fail("profile produced more checkpoints than expected");
        }
        checkpoints[checkpoint_count++] = timestamp() - profile_start;
        if (UINTMAX_MAX - next_checkpoint >= checkpoint_interval) {
            next_checkpoint += checkpoint_interval;
        }
    }
}

static void
run(Options options, const int *initial, int *array, const int *expected)
{
    size_t bytes = options.size * sizeof(*array);
    uintmax_t expected_events;
    uintmax_t capacity;
    uint64_t elapsed;
    size_t i;

    /* Count events first so no checkpoint allocation is needed during timing. */
    memcpy(array, initial, bytes);
    sort(options.algorithm, array, options.size);
    expected_events = event_count;
    capacity = expected_events / options.every;
    if (capacity > SIZE_MAX / sizeof(*checkpoints)) {
        fail("too many profile checkpoints");
    }
    checkpoint_capacity = (size_t)capacity;
    checkpoints = allocate(checkpoint_capacity * sizeof(*checkpoints));

    memcpy(array, initial, bytes);
    event_count = 0;
    next_checkpoint = options.every;
    checkpoint_interval = options.every;
    profile_start = timestamp();
    sort(options.algorithm, array, options.size);
    elapsed = timestamp() - profile_start;

    verify(array, expected, options.size);
    if (event_count != expected_events || checkpoint_count != checkpoint_capacity) {
        fail("profile event count changed between runs");
    }
    header(options);
    for (i = 0; i < checkpoint_count; ++i) {
        printf("{\"type\":\"checkpoint\",\"event\":%" PRIuMAX ",\"elapsed_ns\":%" PRIu64 "}\n",
               ((uintmax_t)i + 1) * options.every, checkpoints[i]);
    }
    printf("{\"type\":\"result\",\"events\":%" PRIuMAX ",\"elapsed_ns\":%" PRIu64
           ",\"every\":%" PRIuMAX ",\"sorted\":true}\n", event_count, elapsed, options.every);
    free(checkpoints);
}
#elif defined(TRACE_ENABLED) /* #if defined(PROFILE_ENABLED) */
static const char *const phase_names[] = {
    [PHASE_PARTITION] = "partition",
    [PHASE_INSERTION] = "insertion",
    [PHASE_HEAP] = "heap",
};

static bool trace_copy_source;
static bool trace_phase;
static uintmax_t comparisons;
static uintmax_t swaps;
static uintmax_t writes;

void
record(EventType type, size_t i, size_t j, int left, int right)
{
    switch (type) {
    case COMPARE:
        ++comparisons;
        printf("{\"type\":\"compare\",\"i\":%zu,\"j\":", i);
        if (j == DETACHED) {
            printf("null");
        } else {
            printf("%zu", j);
        }
        printf(",\"left\":%d,\"right\":%d}\n", left, right);
        break;
    case SWAP:
        ++swaps;
        printf("{\"type\":\"swap\",\"i\":%zu,\"j\":%zu}\n", i, j);
        break;
    case WRITE:
        ++writes;
        printf("{\"type\":\"write\",\"i\":%zu,\"value\":%d", i, left);
        if (trace_copy_source) {
            if (j == DETACHED) {
                printf(",\"from\":null");
            } else {
                printf(",\"from\":%zu", j);
            }
        }
        puts("}");
        break;
    case RANGE:
        printf("{\"type\":\"range\",\"lo\":%zu,\"hi\":%zu", i, j);
        if (trace_phase) {
            printf(",\"phase\":\"%s\"", phase_names[left]);
        }
        puts("}");
        break;
    case PIVOT:
        printf("{\"type\":\"pivot\",\"i\":%zu,\"value\":%d}\n", i, left);
        break;
    }
    if (ferror(stdout)) {
        fail("trace output failed");
    }
}

static void
run(Options options, const int *initial, int *array, const int *expected)
{
    size_t i;

    trace_copy_source = slot_multiplier(options.algorithm) == 2;
    trace_phase = options.algorithm == INTRO;
    header(options);
    printf("{\"type\":\"initial\",\"array\":[");
    for (i = 0; i < options.size; ++i) {
        printf("%s%d", i ? "," : "", initial[i]);
    }
    puts("]}");

    memcpy(array, initial, options.size * sizeof(*array));
    sort(options.algorithm, array, options.size);
    verify(array, expected, options.size);

    printf("{\"type\":\"result\",\"comparisons\":%" PRIuMAX ",\"swaps\":%" PRIuMAX
           ",\"writes\":%" PRIuMAX ",\"sorted\":true}\n", comparisons, swaps, writes);
}
#else /* #if defined(PROFILE_ENABLED) */
static int
compare_times(const void *a, const void *b)
{
    uint64_t left = *(const uint64_t *)a;
    uint64_t right = *(const uint64_t *)b;
    return (left > right) - (left < right);
}

static void
run(Options options, const int *initial, int *array, const int *expected)
{
    uint64_t *times = allocate(options.repeat * sizeof(*times));
    size_t i;
    uint64_t start;
    uint64_t median;
    uint64_t lower;

    for (i = 0; i < options.repeat; ++i) {
        memcpy(array, initial, options.size * sizeof(*array));
        start = timestamp();
        sort(options.algorithm, array, options.size);
        times[i] = timestamp() - start;
        verify(array, expected, options.size);
    }
    qsort(times, options.repeat, sizeof(*times), compare_times);
    median = times[options.repeat / 2];
    if (options.repeat % 2 == 0) {
        lower = times[options.repeat / 2 - 1];
        median = lower + (median - lower) / 2;
    }

    header(options);
    printf("{\"type\":\"result\",\"elapsed_ns\":%" PRIu64 ",\"repeat\":%zu,"
           "\"sorted\":true}\n", median, options.repeat);
    free(times);
}
#endif /* #if defined(PROFILE_ENABLED) */

int
main(int argc, char **argv)
{
    Options options = parse(argc, argv);
    size_t bytes = options.size * sizeof(int);
    int *initial = allocate(bytes);
    int *array = allocate(bytes * slot_multiplier(options.algorithm));
    int *expected = allocate(bytes);
    size_t i;

    generate(initial, options);
    memcpy(expected, initial, bytes);
    qsort(expected, options.size, sizeof(*expected), compare_ints);

    if (options.order == ORDER_ASC) {
        memcpy(initial, expected, bytes);
    } else if (options.order == ORDER_DESC) {
        for (i = 0; i < options.size; ++i) {
            initial[i] = expected[options.size - 1 - i];
        }
    }

    run(options, initial, array, expected);

    free(expected);
    free(array);
    free(initial);
    if (fflush(stdout) == EOF || ferror(stdout)) {
        fail("output failed");
    }
    return EXIT_SUCCESS;
}
