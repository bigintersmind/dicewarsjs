-- Anonymous game counts. Safe to apply again: the table is kept and the views are rebuilt.

-- One row per UTC day, event and mode. There is nothing here about who played.
CREATE TABLE IF NOT EXISTS game_counts (
  day   TEXT    NOT NULL,
  event TEXT    NOT NULL,
  mode  TEXT    NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, event, mode)
) WITHOUT ROWID;

DROP VIEW IF EXISTS by_day;
CREATE VIEW by_day AS
SELECT
  day,
  SUM(CASE WHEN event = 'started' THEN count ELSE 0 END) AS started,
  SUM(CASE WHEN event IN ('won', 'lost', 'drawn') THEN count ELSE 0 END) AS finished,
  SUM(CASE WHEN event = 'won' THEN count ELSE 0 END) AS won,
  SUM(CASE WHEN event = 'quit' THEN count ELSE 0 END) AS quit,
  SUM(CASE WHEN event = 'watched' THEN count ELSE 0 END) AS watched
FROM game_counts
GROUP BY day
ORDER BY day DESC;

DROP VIEW IF EXISTS by_mode;
CREATE VIEW by_mode AS
SELECT
  mode,
  started,
  finished,
  won,
  ROUND(100.0 * won / NULLIF(finished, 0)) AS won_percent,
  quit,
  watched
FROM (
  SELECT
    mode,
    SUM(CASE WHEN event = 'started' THEN count ELSE 0 END) AS started,
    SUM(CASE WHEN event IN ('won', 'lost', 'drawn') THEN count ELSE 0 END) AS finished,
    SUM(CASE WHEN event = 'won' THEN count ELSE 0 END) AS won,
    SUM(CASE WHEN event = 'quit' THEN count ELSE 0 END) AS quit,
    SUM(CASE WHEN event = 'watched' THEN count ELSE 0 END) AS watched
  FROM game_counts
  GROUP BY mode
)
ORDER BY started DESC;
