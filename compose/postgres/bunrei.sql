-- Bunrei's role and database on the development stack's PostgreSQL, created once on an empty data
-- directory, beside Mikoshi's app.
-- See docs/stack.md
CREATE ROLE bunrei LOGIN PASSWORD 'bunrei';
CREATE DATABASE bunrei OWNER bunrei;
