# Feature Usage benchmark

Which way of counting is right for a page that tells full administrators how many members use a feature? This folder measures three ways and a mixed one on
the application's real database, made from `supabase/migrations`, filled with made-up members. **It is a tool for a decision and not part of the application:**
nothing here is a migration, nothing is imported by the application, and nothing counts what real members do.

```sh
node scripts/perf/feature-usage/run.mjs                      # 1x, 10x and 100x, about 25 minutes; writes .local/feature-usage/results.json
node scripts/perf/feature-usage/run.mjs --quick --scales 1   # one minute, to see that everything works; its times mean nothing
node scripts/perf/feature-usage/report.mjs <results.json>    # the results as Markdown tables
node scripts/perf/feature-usage/correct.mjs [scale]          # only right or wrong, on the PostgreSQL of the application's own packages; ten seconds
```

`run.mjs` needs PostgreSQL 16 or newer with `initdb`, `pg_ctl`, `psql` and `pgbench` (`PG_BIN` names their folder where it is not found). It starts a server of
its own in a temporary folder and removes both at the end. It takes no address and hands no environment variable of a hosted project on, so it cannot
reach one. Nothing else should run on the computer meanwhile.

| File | What it is |
| --- | --- |
| `sources.mjs` | **The one list of figures**, and every way made from it: counting now, the kept answer, the kept totals in three forms, the hybrid |
| `seed.sql` | The made-up records. 1x is the application in December 2026: 10 members, 267 shows, about 700 answers |
| `check.mjs` | The independent count in JavaScript, the scenarios, and who may read an answer |
| `run.mjs`, `cluster.mjs`, `stats.mjs` | The measurement, the throwaway server, medians and intervals |

A further figure is one entry in `SOURCES`. Every way, the independent count and all scenarios then include it.

## The ways

- **On demand:** one function counts every table once when the page opens.
- **Cached:** the same answer, kept in one row for as long as the page asks.
- **Kept totals:** triggers on every counted table. `totals` changes one row for each figure and month; `split` only adds small rows that are summed when read;
  `members` keeps a number for each member and figure. **The last one is a use profile of every member, which the owner has ruled out.** It is measured, on made-up
  members only, to show what ruling it out costs.
- **Hybrid:** on demand for what records tell, and one small table without a member for what they cannot.

## Reading the figures

- Rows, pages, log bytes, storage, the number of requests, and right or wrong carry over to a hosted database. **Milliseconds do not:** there a statement waits for a
  small shared instance and the network. Compare ways with each other, not with a clock.
- The ways are measured in turn, round after round. "Nothing kept, measured again" is the same thing twice: a difference no larger than its own is none.
- A save is measured as the database's part of a request: opening the transaction, taking the session, the statement, the commit.
- Three known drifts of the kept totals are expected results. A fourth, after an account is deleted, shows only where that member had a record of a show in the
  recycling bin; the made-up members have one at 10x. The run ends with an error if anything else is wrong, and also if a known drift is gone.
