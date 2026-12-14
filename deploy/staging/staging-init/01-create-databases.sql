-- Chi chay MOT LAN khi volume postgres_data con trong (lan khoi dong dau tien).
-- Tao 7 database cho 7 service trong cung mot container Postgres.
-- Staging DA CHAY tu truoc (volume da co du lieu) se KHONG chay lai file nay:
-- tao tay database moi, xem cac muc "Them ... vao staging" trong README.md.
CREATE DATABASE auth_db;
CREATE DATABASE account_db;
CREATE DATABASE category_db;
CREATE DATABASE department_db;
CREATE DATABASE organization_db;
CREATE DATABASE document_db;
CREATE DATABASE file_service_db;
