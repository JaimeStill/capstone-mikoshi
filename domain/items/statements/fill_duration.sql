--| tier: standard
-- Fills the duration, in seconds, of every item over the content its
-- SHA-256 names.
UPDATE item SET duration = {{duration:double precision}} WHERE sha256 = {{sha256}}
