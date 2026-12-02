--| tier: standard
-- The content the given SHA-256 names, when an item Mikoshi holds is
-- over it; no row for content Mikoshi does not hold.
SELECT sha256 FROM item WHERE sha256 = {{sha256}} FETCH FIRST 1 ROWS ONLY
