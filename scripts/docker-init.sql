-- Runs once when the Docker database is first created.
CREATE ROLE opspilot_app LOGIN PASSWORD 'devapp' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE DATABASE opspilot_test OWNER opspilot;
GRANT CONNECT ON DATABASE opspilot, opspilot_test TO opspilot_app;
