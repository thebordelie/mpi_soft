-- The existing operation queries additionally require ownership or explicit participation.
INSERT INTO role_privileges (role_id,privilege_id)
SELECT r.id,p.id FROM roles r CROSS JOIN privileges p
WHERE r.code IN ('admin','organizer','customer')
AND p.code IN ('INCEPTION_VIEW_ASSIGNED_OPERATIONS','INCEPTION_VIEW_EVENT_LOG')
ON CONFLICT DO NOTHING;
