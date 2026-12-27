#include "sort.h"

#include <stdbool.h>

static void
bubble(int *array, size_t n)
{
    for (size_t end = n; end > 1; --end) {
        bool swapped = false;
        for (size_t j = 1; j < end; ++j) {
            size_t i = j - 1;
            RECORD(COMPARE, i, j, array[i], array[j]);
            if (array[i] > array[j]) {
                int left = array[i];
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
    for (size_t i = 1; i < n; ++i) {
        int key = array[i];
        size_t j = i;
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
