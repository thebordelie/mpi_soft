ALTER TABLE operation_requests DROP CONSTRAINT chk_request_status,
 ADD CONSTRAINT chk_request_status CHECK(status IN ('draft','pending','withdrawn','approved','rejected')),
 ADD COLUMN revision bigint NOT NULL DEFAULT 0;
CREATE TABLE request_history (
 request_id bigint REFERENCES operation_requests(id) ON DELETE CASCADE,
 revision bigint NOT NULL, changed_at timestamptz NOT NULL DEFAULT now(),
 snapshot jsonb NOT NULL, PRIMARY KEY(request_id,revision)
);
INSERT INTO request_history SELECT id,revision,updated_at,to_jsonb(r) FROM operation_requests r;
CREATE FUNCTION record_request_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO request_history(request_id,revision,snapshot) VALUES(NEW.id,NEW.revision,to_jsonb(NEW));
 RETURN NEW;
END $$;
CREATE TRIGGER request_revision AFTER INSERT OR UPDATE ON operation_requests
 FOR EACH ROW EXECUTE FUNCTION record_request_revision();
