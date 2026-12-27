#include "sort.h"

#include <stdbool.h>

static void
bubble(int *array, size_t n)
{
    size_t end;
    size_t i;
    size_t j;
    bool swapped;
    int left;

    for (end = n; end > 1; --end) {
        swapped = false;
        for (j = 1; j < end; ++j) {
            i = j - 1;
            RECORD(COMPARE, i, j, array[i], array[j]);
            if (array[i] > array[j]) {
                left = array[i];
                array[i] = array[j];
                array[j] = left;
                RECORD(SWAP, i, j, 0, 0);
                swapped = true;
            }
        }
        if (!swapped) {
            break;
        }
    }
}

static void
insertion(int *array, size_t lo, size_t hi)
{
    size_t i;
    size_t j;
    int key;

    for (i = lo + 1; i < hi; ++i) {
        key = array[i];
        j = i;
        while (j > lo) {
            RECORD(COMPARE, j - 1, DETACHED, array[j - 1], key);
            if (array[j - 1] <= key) {
                break;
            }
            array[j] = array[j - 1];
            RECORD(WRITE, j, j - 1, array[j], 0);
            --j;
        }
        array[j] = key;
        RECORD(WRITE, j, DETACHED, key, 0);
    }
}

static void
exchange(int *array, size_t i, size_t j)
{
    int value;

    if (i != j) {
        value = array[i];
        array[i] = array[j];
        array[j] = value;
        RECORD(SWAP, i, j, 0, 0);
    }
}

static void
sift_down(int *array, size_t lo, size_t root, size_t n)
{
    size_t child;
    size_t parent;

    while (root < n / 2) {
        child = lo + 2 * root + 1;
        if (child + 1 < lo + n) {
            RECORD(COMPARE, child, child + 1, array[child], array[child + 1]);
            if (array[child] < array[child + 1]) {
                ++child;
            }
        }
        parent = lo + root;
        RECORD(COMPARE, parent, child, array[parent], array[child]);
        if (array[parent] >= array[child]) {
            break;
        }
        exchange(array, parent, child);
        root = child - lo;
    }
}

static void
heap(int *array, size_t lo, size_t hi)
{
    size_t i;
    size_t end;

    RECORD(RANGE, lo, hi, PHASE_HEAP, 0);
    for (i = (hi - lo) / 2; i > 0; --i) {
        sift_down(array, lo, i - 1, hi - lo);
    }
    for (end = hi; end - lo > 1; --end) {
        exchange(array, lo, end - 1);
        RECORD(RANGE, lo, end - 1, PHASE_HEAP, 0);
        sift_down(array, lo, 0, end - 1 - lo);
    }
}

typedef struct {
    size_t less;
    size_t greater;
} Partition;

static Partition
partition(int *array, size_t lo, size_t hi)
{
    size_t pivot_index = lo + (hi - lo) / 2;
    int pivot = array[pivot_index];
    Partition split = { lo, hi };
    size_t scan = lo;

    RECORD(RANGE, lo, hi, PHASE_PARTITION, 0);
    RECORD(PIVOT, pivot_index, 0, pivot, 0);
    while (scan < split.greater) {
        RECORD(COMPARE, scan, DETACHED, array[scan], pivot);
        if (array[scan] < pivot) {
            exchange(array, split.less, scan);
            ++split.less;
            ++scan;
        } else if (array[scan] > pivot) {
            --split.greater;
            exchange(array, scan, split.greater);
        } else {
            ++scan;
        }
    }
    return split;
}

static void
quick(int *array, size_t lo, size_t hi)
{
    Partition split;

    while (hi - lo > 1) {
        split = partition(array, lo, hi);
        if (split.less - lo < hi - split.greater) {
            quick(array, lo, split.less);
            lo = split.greater;
        } else {
            quick(array, split.greater, hi);
            hi = split.less;
        }
    }
}

enum { INSERTION_THRESHOLD = 32 };

static void
intro(int *array, size_t lo, size_t hi, size_t depth)
{
    Partition split;

    while (hi - lo > INSERTION_THRESHOLD) {
        if (depth == 0) {
            heap(array, lo, hi);
            return;
        }
        --depth;
        split = partition(array, lo, hi);
        if (split.less - lo < hi - split.greater) {
            intro(array, lo, split.less, depth);
            lo = split.greater;
        } else {
            intro(array, split.greater, hi, depth);
            hi = split.less;
        }
    }
    if (hi - lo > 1) {
        RECORD(RANGE, lo, hi, PHASE_INSERTION, 0);
        insertion(array, lo, hi);
    }
}

static size_t
depth_limit(size_t n)
{
    size_t depth = 0;

    while (n > 1) {
        n /= 2;
        depth += 2;
    }
    return depth;
}

static void
merge_ranges(int *array, size_t n, size_t lo, size_t mid, size_t hi)
{
    size_t i;
    size_t left;
    size_t right;
    size_t source;

    RECORD(RANGE, lo, hi, 0, 0);
    for (i = lo; i < hi; ++i) {
        array[n + i] = array[i];
        RECORD(WRITE, n + i, i, array[n + i], 0);
    }
    left = n + lo;
    right = n + mid;
    for (i = lo; i < hi; ++i) {
        if (left == n + mid) {
            source = right++;
        } else if (right == n + hi) {
            source = left++;
        } else {
            RECORD(COMPARE, left, right, array[left], array[right]);
            if (array[left] <= array[right]) {
                source = left++;
            } else {
                source = right++;
            }
        }
        array[i] = array[source];
        RECORD(WRITE, i, source, array[i], 0);
    }
}

static void
merge(int *array, size_t n, size_t lo, size_t hi)
{
    size_t mid;

    if (hi - lo < 2) {
        return;
    }
    mid = lo + (hi - lo) / 2;
    merge(array, n, lo, mid);
    merge(array, n, mid, hi);
    merge_ranges(array, n, lo, mid, hi);
}

static void
merge_passes(int *array, size_t n, size_t width)
{
    size_t lo;
    size_t mid;
    size_t hi;

    for (; width < n; width *= 2) {
        lo = 0;
        while (n - lo > width) {
            mid = lo + width;
            hi = n - mid < width ? n : mid + width;
            merge_ranges(array, n, lo, mid, hi);
            lo = hi;
        }
    }
}

static void
hybrid(int *array, size_t n, size_t lo, size_t hi)
{
    size_t mid;

    if (hi - lo < 2) {
        return;
    }
    if (hi - lo <= INSERTION_THRESHOLD) {
        RECORD(RANGE, lo, hi, 0, 0);
        insertion(array, lo, hi);
        return;
    }
    mid = lo + (hi - lo) / 2;
    hybrid(array, n, lo, mid);
    hybrid(array, n, mid, hi);
    merge_ranges(array, n, lo, mid, hi);
}

static void
hybrid_bottom_up(int *array, size_t n)
{
    size_t lo;
    size_t hi;

    for (lo = 0; n - lo > 1; lo = hi) {
        hi = n - lo < INSERTION_THRESHOLD ? n : lo + INSERTION_THRESHOLD;
        RECORD(RANGE, lo, hi, 0, 0);
        insertion(array, lo, hi);
    }
    merge_passes(array, n, INSERTION_THRESHOLD);
}

void
sort(Algorithm algorithm, int *array, size_t n)
{
    switch (algorithm) {
    case BUBBLE:
        bubble(array, n);
        break;
    case INSERTION:
        insertion(array, 0, n);
        break;
    case HEAP:
        heap(array, 0, n);
        break;
    case QUICK:
        quick(array, 0, n);
        break;
    case MERGE:
        merge(array, n, 0, n);
        break;
    case MERGE_BOTTOM_UP:
        merge_passes(array, n, 1);
        break;
    case HYBRID:
        hybrid(array, n, 0, n);
        break;
    case HYBRID_BOTTOM_UP:
        hybrid_bottom_up(array, n);
        break;
    case INTRO:
        intro(array, 0, n, depth_limit(n));
        break;
    }
}
