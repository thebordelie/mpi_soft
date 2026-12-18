INSERT INTO roles(code,name) VALUES ('admin','Администратор организации');
INSERT INTO privileges(code,description) VALUES ('INCEPTION_MANAGE_ORGANIZATIONS','Управление своими организациями');
INSERT INTO role_privileges(role_id,privilege_id)
SELECT r.id,p.id FROM roles r CROSS JOIN privileges p
WHERE r.code='admin' AND p.code='INCEPTION_MANAGE_ORGANIZATIONS';

CREATE TABLE organizations (
 id BIGSERIAL PRIMARY KEY,
 owner_id BIGINT NOT NULL REFERENCES users(id),
 name VARCHAR(150) NOT NULL,
 code VARCHAR(50) NOT NULL,
 description TEXT NOT NULL,
 contact VARCHAR(200) NOT NULL,
 email VARCHAR(254) NOT NULL,
 active BOOLEAN NOT NULL
);
CREATE UNIQUE INDEX org_code ON organizations(lower(code));
CREATE UNIQUE INDEX org_name ON organizations(lower(name));
CREATE INDEX org_owner ON organizations(owner_id);

CREATE TABLE organization_members (
 org_id BIGINT REFERENCES organizations(id),
 user_id BIGINT REFERENCES users(id),
 active BOOLEAN NOT NULL,
 PRIMARY KEY(org_id,user_id)
);
CREATE INDEX member_orgs ON organization_members(user_id) WHERE active;

CREATE TABLE organization_events (
 id BIGSERIAL PRIMARY KEY,
 org_id BIGINT REFERENCES organizations(id),
 actor_id BIGINT NOT NULL REFERENCES users(id),
 action TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX org_history ON organization_events(org_id,id DESC);
CREATE FUNCTION guard_role_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.role_id <> OLD.role_id AND (
   EXISTS(SELECT 1 FROM organizations WHERE owner_id=OLD.id)
   OR EXISTS(SELECT 1 FROM operations WHERE created_by=OLD.id AND status NOT IN ('completed','cancelled'))
 ) THEN
   RAISE EXCEPTION 'Смена роли владельца организации или незавершённой операции запрещена';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER protect_owners BEFORE UPDATE OF role_id ON users
FOR EACH ROW EXECUTE FUNCTION guard_role_change();

CREATE TABLE operation_templates (
 id BIGSERIAL PRIMARY KEY,
 org_id BIGINT NOT NULL REFERENCES organizations(id),
 draft JSONB,
 revision INT NOT NULL DEFAULT 0,
 published INT,
 archived BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX org_templates ON operation_templates(org_id);
CREATE TABLE template_versions (
 template_id BIGINT REFERENCES operation_templates(id),
 version INT NOT NULL,
 plan JSONB NOT NULL,
 published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(template_id,version)
);
ALTER TABLE operation_templates ADD FOREIGN KEY (id,published) REFERENCES template_versions(template_id,version);
