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
sift_down(int *array, size_t root, size_t end)
{
    size_t child;

    while (root < end / 2) {
        child = 2 * root + 1;
        if (child + 1 < end) {
            RECORD(COMPARE, child, child + 1, array[child], array[child + 1]);
            if (array[child] < array[child + 1]) {
                ++child;
            }
        }
        RECORD(COMPARE, root, child, array[root], array[child]);
        if (array[root] >= array[child]) {
            break;
        }
        exchange(array, root, child);
        root = child;
    }
}

static void
heap(int *array, size_t n)
{
    size_t i;
    size_t end;

    RECORD(RANGE, 0, n, 0, 0);
    for (i = n / 2; i > 0; --i) {
        sift_down(array, i - 1, n);
    }
    for (end = n; end > 1; --end) {
        exchange(array, 0, end - 1);
        RECORD(RANGE, 0, end - 1, 0, 0);
        sift_down(array, 0, end - 1);
    }
}

static void
quick(int *array, size_t lo, size_t hi)
{
    size_t pivot_index;
    int pivot;
    size_t less;
    size_t scan;
    size_t greater;

    while (hi - lo > 1) {
        pivot_index = lo + (hi - lo) / 2;
        pivot = array[pivot_index];
        RECORD(RANGE, lo, hi, 0, 0);
        RECORD(PIVOT, pivot_index, 0, pivot, 0);

        less = lo;
        scan = lo;
        greater = hi;
        while (scan < greater) {
            RECORD(COMPARE, scan, DETACHED, array[scan], pivot);
            if (array[scan] < pivot) {
                exchange(array, less, scan);
                ++less;
                ++scan;
            } else if (array[scan] > pivot) {
                --greater;
                exchange(array, scan, greater);
            } else {
                ++scan;
            }
        }

        if (less - lo < hi - greater) {
            quick(array, lo, less);
            lo = greater;
        } else {
            quick(array, greater, hi);
            hi = less;
        }
    }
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

enum { HYBRID_THRESHOLD = 32 };

static void
hybrid(int *array, size_t n, size_t lo, size_t hi)
{
    size_t mid;

    if (hi - lo < 2) {
        return;
    }
    if (hi - lo <= HYBRID_THRESHOLD) {
        RECORD(RANGE, lo, hi, 0, 0);
        insertion(array, lo, hi);
        return;
    }
    mid = lo + (hi - lo) / 2;
    hybrid(array, n, lo, mid);
    hybrid(array, n, mid, hi);
    merge_ranges(array, n, lo, mid, hi);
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
        heap(array, n);
        break;
    case QUICK:
        quick(array, 0, n);
        break;
    case MERGE:
        merge(array, n, 0, n);
        break;
    case HYBRID:
        hybrid(array, n, 0, n);
        break;
    }
}
