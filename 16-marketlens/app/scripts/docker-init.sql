-- Runs once when the Docker database is first created.
CREATE ROLE marketlens_app LOGIN PASSWORD 'devapp' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE DATABASE marketlens_test OWNER marketlens;
GRANT CONNECT ON DATABASE marketlens, marketlens_test TO marketlens_app;
