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
insertion(int *array, size_t n)
{
    size_t i;
    size_t j;
    int key;

    for (i = 1; i < n; ++i) {
        key = array[i];
        j = i;
        while (j > 0) {
            RECORD(COMPARE, j - 1, DETACHED, array[j - 1], key);
            if (array[j - 1] <= key) {
                break;
            }
            array[j] = array[j - 1];
            RECORD(WRITE, j, 0, array[j], 0);
            --j;
        }
        array[j] = key;
        RECORD(WRITE, j, 0, key, 0);
    }
}

void
sort(Algorithm algorithm, int *array, size_t n)
{
    if (algorithm == BUBBLE) {
        bubble(array, n);
    } else {
        insertion(array, n);
    }
}
