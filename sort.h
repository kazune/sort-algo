#ifndef SORT_H
#define SORT_H

#include <stddef.h>

typedef enum { BUBBLE, INSERTION, HEAP, QUICK, MERGE, MERGE_BOTTOM_UP, HYBRID, HYBRID_BOTTOM_UP, INTRO } Algorithm;

#ifdef TRACE_ENABLED
typedef enum { COMPARE, SWAP, WRITE, RANGE, PIVOT } EventType;
typedef enum { PHASE_PARTITION, PHASE_INSERTION, PHASE_HEAP } TracePhase;
#define DETACHED ((size_t)-1)
void
record(EventType type, size_t i, size_t j, int left, int right);
#define RECORD(...) record(__VA_ARGS__)
#else /* #ifdef TRACE_ENABLED */
#define RECORD(...) ((void)0)
#endif /* #ifdef TRACE_ENABLED */

/* Both merge variants and both hybrid variants use array[n..2*n) as workspace. */
void
sort(Algorithm algorithm, int *array, size_t n);

#endif /* #ifndef SORT_H */
