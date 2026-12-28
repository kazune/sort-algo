#include <inttypes.h>
#include <limits.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    int value;
    bool initialized;
    bool tracked;
} Cell;

typedef struct {
    char algorithm[32];
    char set[16];
    char order[16];
    char seed[16];
    size_t n;
    size_t slots;
    bool phased;
} Header;

typedef struct {
    uintmax_t comparisons;
    uintmax_t swaps;
    uintmax_t writes;
    uintmax_t visible;
} Counts;

static size_t line_number;

static void
fail(const char *message)
{
    if (line_number) {
        fprintf(stderr, "trace-filter: line %zu: %s\n", line_number, message);
    } else {
        fprintf(stderr, "trace-filter: %s\n", message);
    }
    exit(EXIT_FAILURE);
}

static bool
accept(const char **cursor, const char *token)
{
    size_t length = strlen(token);

    if (strncmp(*cursor, token, length) != 0) {
        return false;
    }
    *cursor += length;
    return true;
}

static void
expect(const char **cursor, const char *token)
{
    if (!accept(cursor, token)) {
        fail("unexpected record format");
    }
}

static uintmax_t
number(const char **cursor, uintmax_t maximum)
{
    uintmax_t result = 0;
    unsigned digit;

    if (**cursor < '0' || **cursor > '9' ||
        (**cursor == '0' && (*cursor)[1] >= '0' && (*cursor)[1] <= '9')) {
        fail("expected a decimal integer");
    }
    do {
        digit = (unsigned)(**cursor - '0');
        if (result > maximum / 10 || (result == maximum / 10 && digit > maximum % 10)) {
            fail("integer out of range");
        }
        result = result * 10 + digit;
        ++*cursor;
    } while (**cursor >= '0' && **cursor <= '9');
    return result;
}

static void
word(const char **cursor, char *value, size_t capacity)
{
    size_t length;

    expect(cursor, "\"");
    length = strspn(*cursor, "abcdefghijklmnopqrstuvwxyz0123456789-");
    if (length == 0 || length >= capacity) {
        fail("invalid string field");
    }
    memcpy(value, *cursor, length);
    value[length] = '\0';
    *cursor += length;
    expect(cursor, "\"");
}

static void
end_record(const char **cursor)
{
    expect(cursor, "}\n");
    if (**cursor) {
        fail("unexpected data after record");
    }
}

static bool
read_record(char **line, size_t *capacity)
{
    ssize_t length = getline(line, capacity, stdin);

    if (length < 0) {
        if (!feof(stdin) || ferror(stdin)) {
            fail("could not read input");
        }
        return false;
    }
    ++line_number;
    if ((*line)[length - 1] != '\n' || memchr(*line, '\0', (size_t)length)) {
        fail("incomplete or invalid record");
    }
    return true;
}

static Header
parse_header(const char *cursor)
{
    Header header = { .set = "rand", .order = "generated" };
    char generator[32];
    unsigned version;
    size_t multiplier;
    bool legacy;

    expect(&cursor, "{\"type\":\"header\",\"version\":");
    version = (unsigned)number(&cursor, 2);
    expect(&cursor, ",\"algorithm\":");
    word(&cursor, header.algorithm, sizeof(header.algorithm));
    legacy = strcmp(header.algorithm, "bubble") == 0 || strcmp(header.algorithm, "insertion") == 0;
    header.phased = strcmp(header.algorithm, "intro") == 0;
    multiplier = 1;
    if (strcmp(header.algorithm, "merge") == 0 || strcmp(header.algorithm, "merge-bottom-up") == 0 ||
        strcmp(header.algorithm, "hybrid") == 0 || strcmp(header.algorithm, "hybrid-bottom-up") == 0) {
        multiplier = 2;
    } else if (!legacy && !header.phased && strcmp(header.algorithm, "heap") != 0 &&
               strcmp(header.algorithm, "quick") != 0) {
        fail("unknown algorithm");
    }
    if (version != (legacy ? 1U : 2U)) {
        fail("unsupported trace version");
    }

    expect(&cursor, ",\"n\":");
    header.n = (size_t)number(&cursor, SIZE_MAX / sizeof(Cell) / multiplier);
    header.slots = header.n * multiplier;
    expect(&cursor, ",\"seed\":");
    if (accept(&cursor, "\"asc\"")) {
        strcpy(header.seed, "\"asc\"");
        strcpy(header.order, "asc");
    } else if (accept(&cursor, "\"desc\"")) {
        strcpy(header.seed, "\"desc\"");
        strcpy(header.order, "desc");
    } else {
        snprintf(header.seed, sizeof(header.seed), "%" PRIuMAX, number(&cursor, UINT32_MAX));
    }
    expect(&cursor, ",\"generator\":");
    word(&cursor, generator, sizeof(generator));
    if (accept(&cursor, ",\"set\":")) {
        if (header.seed[0] == '"') {
            fail("set and order require a numeric seed");
        }
        word(&cursor, header.set, sizeof(header.set));
        expect(&cursor, ",\"order\":");
        word(&cursor, header.order, sizeof(header.order));
    }
    if ((strcmp(header.set, "rand") == 0 && strcmp(generator, "lcg32-high15-v1") != 0) ||
        (strcmp(header.set, "equal") == 0 && strcmp(generator, "constant-zero-v1") != 0) ||
        (strcmp(header.set, "uniq") == 0 && strcmp(generator, "lcg32-fisher-yates-v1") != 0) ||
        (strcmp(header.set, "rand") != 0 && strcmp(header.set, "equal") != 0 &&
         strcmp(header.set, "uniq") != 0) ||
        (strcmp(header.order, "generated") != 0 && strcmp(header.order, "asc") != 0 &&
         strcmp(header.order, "desc") != 0)) {
        fail("invalid input metadata");
    }
    if (!legacy) {
        expect(&cursor, ",\"slots\":");
        if (number(&cursor, SIZE_MAX) != header.slots) {
            fail("invalid slot count");
        }
    }
    end_record(&cursor);
    return header;
}

static void
parse_initial(const char *cursor, Cell *cells, size_t n)
{
    size_t i;

    expect(&cursor, "{\"type\":\"initial\",\"array\":[");
    for (i = 0; i < n; ++i) {
        if (i) {
            expect(&cursor, ",");
        }
        cells[i].value = (int)number(&cursor, INT_MAX);
        cells[i].initialized = true;
    }
    expect(&cursor, "]");
    end_record(&cursor);
}

static void
emit_header(Header header, Cell *cells, size_t selected)
{
    size_t i;
    size_t index = 0;
    size_t carry = 0;
    size_t denominator = selected > 1 ? selected - 1 : 1;
    size_t span = header.n ? header.n - 1 : 0;
    size_t step = span / denominator;
    size_t remainder = span % denominator;

    printf("{\"type\":\"filtered-header\",\"version\":1,\"algorithm\":\"%s\","
           "\"n\":%zu,\"slots\":%zu,\"seed\":%s,\"set\":\"%s\",\"order\":\"%s\",\"cells\":[",
           header.algorithm, header.n, header.slots, header.seed, header.set, header.order);
    for (i = 0; i < selected; ++i) {
        cells[index].tracked = true;
        printf("%s[%zu,%d]", i ? "," : "", index, cells[index].value);
        index += step;
        carry += remainder;
        if (carry >= denominator) {
            ++index;
            carry -= denominator;
        }
    }
    puts("]}");
}

static size_t
index_field(const char **cursor, size_t slots)
{
    size_t index = (size_t)number(cursor, SIZE_MAX);

    if (index >= slots) {
        fail("array index out of bounds");
    }
    return index;
}

static void
check_value(Cell cell, int value)
{
    if (!cell.initialized || cell.value != value) {
        fail("operation does not match replayed cell value");
    }
}

static bool
replay(const char *line, Header header, Cell *cells, Counts *counts)
{
    const char *cursor = line;
    size_t i;
    size_t j;
    int value;
    int right;
    bool visible;
    bool detached;
    char phase[16];

    expect(&cursor, "{\"type\":");
    if (accept(&cursor, "\"compare\",\"i\":")) {
        i = index_field(&cursor, header.slots);
        expect(&cursor, ",\"j\":");
        detached = accept(&cursor, "null");
        j = detached ? i : index_field(&cursor, header.slots);
        expect(&cursor, ",\"left\":");
        value = (int)number(&cursor, INT_MAX);
        expect(&cursor, ",\"right\":");
        right = (int)number(&cursor, INT_MAX);
        end_record(&cursor);
        check_value(cells[i], value);
        if (!detached) {
            check_value(cells[j], right);
        }
        ++counts->comparisons;
        visible = cells[i].tracked || cells[j].tracked;
    } else if (accept(&cursor, "\"swap\",\"i\":")) {
        i = index_field(&cursor, header.slots);
        expect(&cursor, ",\"j\":");
        j = index_field(&cursor, header.slots);
        end_record(&cursor);
        if (!cells[i].initialized || !cells[j].initialized) {
            fail("swap uses an uninitialized cell");
        }
        value = cells[i].value;
        cells[i].value = cells[j].value;
        cells[j].value = value;
        ++counts->swaps;
        if (cells[i].tracked || cells[j].tracked) {
            printf("{\"type\":\"swap\",\"i\":%zu,\"j\":%zu,\"updates\":[", i, j);
            if (cells[i].tracked) {
                printf("[%zu,%d]", i, cells[i].value);
            }
            if (cells[j].tracked) {
                printf("%s[%zu,%d]", cells[i].tracked ? "," : "", j, cells[j].value);
            }
            puts("]}");
            ++counts->visible;
        }
        return true;
    } else if (accept(&cursor, "\"write\",\"i\":")) {
        i = index_field(&cursor, header.slots);
        expect(&cursor, ",\"value\":");
        value = (int)number(&cursor, INT_MAX);
        if (header.slots > header.n) {
            expect(&cursor, ",\"from\":");
            if (!accept(&cursor, "null")) {
                j = index_field(&cursor, header.slots);
                check_value(cells[j], value);
            }
        }
        end_record(&cursor);
        cells[i].value = value;
        cells[i].initialized = true;
        ++counts->writes;
        visible = cells[i].tracked;
    } else if (accept(&cursor, "\"range\",\"lo\":")) {
        i = (size_t)number(&cursor, header.n);
        expect(&cursor, ",\"hi\":");
        j = (size_t)number(&cursor, header.n);
        if (i > j) {
            fail("invalid processing range");
        }
        if (header.phased) {
            expect(&cursor, ",\"phase\":");
            word(&cursor, phase, sizeof(phase));
            if (strcmp(phase, "partition") != 0 && strcmp(phase, "insertion") != 0 &&
                strcmp(phase, "heap") != 0) {
                fail("invalid processing phase");
            }
        }
        end_record(&cursor);
        visible = true;
    } else if (accept(&cursor, "\"pivot\",\"i\":")) {
        i = index_field(&cursor, header.n);
        expect(&cursor, ",\"value\":");
        value = (int)number(&cursor, INT_MAX);
        end_record(&cursor);
        check_value(cells[i], value);
        visible = true;
    } else if (accept(&cursor, "\"result\",\"comparisons\":")) {
        if (number(&cursor, UINTMAX_MAX) != counts->comparisons) {
            fail("comparison count does not match");
        }
        expect(&cursor, ",\"swaps\":");
        if (number(&cursor, UINTMAX_MAX) != counts->swaps) {
            fail("swap count does not match");
        }
        expect(&cursor, ",\"writes\":");
        if (number(&cursor, UINTMAX_MAX) != counts->writes) {
            fail("write count does not match");
        }
        expect(&cursor, ",\"sorted\":true");
        end_record(&cursor);
        for (i = 1; i < header.n; ++i) {
            if (cells[i - 1].value > cells[i].value) {
                fail("replayed array is not sorted");
            }
        }
        return false;
    } else {
        fail("unknown event type");
        return false;
    }
    if (visible) {
        fputs(line, stdout);
        ++counts->visible;
    }
    return true;
}

int
main(int argc, char **argv)
{
    const char *argument;
    size_t selected;
    char *line = NULL;
    size_t capacity = 0;
    Counts counts = { 0 };
    Header header;
    Cell *cells;
    bool complete = false;

    if (argc != 3 || strcmp(argv[1], "--cells") != 0) {
        fail("usage: trace-filter --cells N");
    }
    argument = argv[2];
    while (*argument == '0' && argument[1] >= '0' && argument[1] <= '9') {
        ++argument;
    }
    selected = (size_t)number(&argument, SIZE_MAX);
    if (selected == 0 || *argument) {
        fail("--cells must be a positive decimal integer");
    }
    if (!read_record(&line, &capacity)) {
        fail("missing header");
    }
    header = parse_header(line);
    if (!read_record(&line, &capacity)) {
        fail("missing initial array");
    }
    cells = calloc(header.slots ? header.slots : 1, sizeof(*cells));
    if (!cells) {
        fail("allocation failed");
    }
    parse_initial(line, cells, header.n);
    emit_header(header, cells, selected < header.n ? selected : header.n);
    while (read_record(&line, &capacity)) {
        if (complete) {
            fail("unexpected record after result");
        }
        complete = !replay(line, header, cells, &counts);
        if (ferror(stdout)) {
            fail("output failed");
        }
    }
    if (!complete) {
        fail("trace ended without result");
    }

    printf("{\"type\":\"result\",\"comparisons\":%" PRIuMAX ",\"swaps\":%" PRIuMAX
           ",\"writes\":%" PRIuMAX ",\"visible_events\":%" PRIuMAX ",\"sorted\":true}\n",
           counts.comparisons, counts.swaps, counts.writes, counts.visible);
    free(cells);
    free(line);
    if (fflush(stdout) == EOF || ferror(stdout)) {
        fail("output failed");
    }
    return EXIT_SUCCESS;
}
