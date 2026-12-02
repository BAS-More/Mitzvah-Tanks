CREATE TABLE field_wa_heartbeat (
  singleton INTEGER PRIMARY KEY NOT NULL CONSTRAINT field_wa_singleton CHECK(singleton=1),
  state TEXT NOT NULL CONSTRAINT field_wa_heartbeat_state CHECK(state IN ('paired','unpaired','unavailable')),
  engine TEXT CONSTRAINT field_wa_heartbeat_engine CHECK(engine IS NULL OR engine='GOWS'),
  seen_at INTEGER NOT NULL,
  CONSTRAINT field_wa_verified_pair CHECK(state<>'paired' OR (engine IS NOT NULL AND engine='GOWS'))
);
