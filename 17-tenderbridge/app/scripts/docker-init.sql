-- Runs once when the Docker database is first created.
CREATE ROLE tenderbridge_app LOGIN PASSWORD 'devapp' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE DATABASE tenderbridge_test OWNER tenderbridge;
GRANT CONNECT ON DATABASE tenderbridge, tenderbridge_test TO tenderbridge_app;
