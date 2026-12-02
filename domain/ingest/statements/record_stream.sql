--| tier: standard
-- Records, on one content's ingest record, the creation time of Bunrei's
-- job stream its follow reads, the stream its cursor's sequences belong
-- to. A record that holds one keeps it.
UPDATE ingest SET follow_created = {{created:timestamp with time zone}}, updated_at = CURRENT_TIMESTAMP
WHERE sha256 = {{sha256}} AND profile = {{profile}} AND follow_created IS NULL
