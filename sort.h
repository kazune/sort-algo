#ifndef SORT_H
#define SORT_H

#include <stddef.h>

typedef enum { BUBBLE, INSERTION } Algorithm;

#ifdef TRACE_ENABLED
typedef enum { COMPARE, SWAP, WRITE } EventType;
#define DETACHED ((size_t)-1)
void
record(EventType type, size_t i, size_t j, int left, int right);
#define RECORD(...) record(__VA_ARGS__)
#else
#define RECORD(...) ((void)0)
#endif

void
sort(Algorithm algorithm, int *array, size_t n);

#endif
