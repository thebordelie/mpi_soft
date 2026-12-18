ALTER TABLE operations ADD COLUMN pasiv_online boolean NOT NULL DEFAULT true,
 ADD COLUMN delay_seconds integer NOT NULL DEFAULT 0, ADD COLUMN last_signal timestamptz;
CREATE TABLE kick_log(operation_id bigint REFERENCES operations,level_id bigint REFERENCES dream_levels,
 occurred_at timestamptz DEFAULT now(), PRIMARY KEY(operation_id,level_id));
