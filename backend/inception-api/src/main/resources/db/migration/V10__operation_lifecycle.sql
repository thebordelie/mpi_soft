ALTER TABLE operations DROP CONSTRAINT chk_operation_status,
 ADD CONSTRAINT chk_operation_status CHECK(status IN ('draft','active','planning','ready','launch','running','paused','completed','emergency','cancelled')),
 ADD COLUMN finished_at timestamptz, ADD COLUMN outcome text,
 ADD COLUMN procedures_by bigint REFERENCES users, ADD COLUMN procedures_at timestamptz,
 ADD COLUMN archived_at timestamptz, ADD COLUMN archived_by bigint REFERENCES users,
 ADD COLUMN retention_lock boolean NOT NULL DEFAULT false,
 ADD COLUMN paused_at timestamptz, ADD COLUMN paused_seconds double precision DEFAULT 0 NOT NULL;
UPDATE operations SET finished_at=updated_at WHERE status='completed';
CREATE OR REPLACE FUNCTION guard_role_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.role_id<>OLD.role_id AND (EXISTS(SELECT FROM organizations WHERE owner_id=OLD.id)
 OR EXISTS(SELECT FROM operations WHERE created_by=OLD.id AND status NOT IN ('completed','cancelled','emergency'))) THEN
 RAISE EXCEPTION 'Смена роли владельца организации или незавершённой операции запрещена';
 END IF;
 RETURN NEW;
END $$;

CREATE TABLE plan_revisions (
 id bigserial PRIMARY KEY, operation_id bigint NOT NULL REFERENCES operations,
 reason text NOT NULL, section text NOT NULL, author bigint NOT NULL REFERENCES users,
 created_at timestamptz NOT NULL DEFAULT now(), snapshot jsonb NOT NULL
);
CREATE TABLE incidents (
 id bigserial PRIMARY KEY, operation_id bigint NOT NULL REFERENCES operations,
 source text NOT NULL, severity text NOT NULL, state text NOT NULL DEFAULT 'open',
 opened_at timestamptz NOT NULL DEFAULT now(), last_at timestamptz NOT NULL DEFAULT now(),
 responsible bigint REFERENCES users, measurements jsonb NOT NULL DEFAULT '[]'
);
CREATE INDEX incident_lookup ON incidents(operation_id,state,source);
CREATE TABLE final_reports (
 operation_id bigint REFERENCES operations, version integer, author bigint NOT NULL REFERENCES users,
 approved_at timestamptz NOT NULL DEFAULT now(), summary jsonb NOT NULL, internal jsonb NOT NULL,
 PRIMARY KEY(operation_id,version)
);
CREATE TABLE operation_blueprints (
 operation_id bigint PRIMARY KEY REFERENCES operations, template_id bigint NOT NULL, version integer NOT NULL,
 plan jsonb NOT NULL, mapping jsonb, FOREIGN KEY(template_id,version) REFERENCES template_versions(template_id,version)
);
