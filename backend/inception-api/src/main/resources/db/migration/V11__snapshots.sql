CREATE FUNCTION operation_snapshot(op bigint) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object(
 'team',(SELECT jsonb_agg(jsonb_build_object('id',p.id,'role',p.role,'login',u.login,'name',u.full_name) ORDER BY p.id)
          FROM operation_participants p JOIN users u ON u.id=p.user_id WHERE operation_id=op),
 'levels',(SELECT jsonb_agg(to_jsonb(l)||jsonb_build_object('participants',
          (SELECT jsonb_agg(participant_id ORDER BY participant_id) FROM dream_level_participants WHERE level_id=l.id),
          'events',(SELECT jsonb_agg(to_jsonb(e)||jsonb_build_object('participants',
          (SELECT jsonb_agg(participant_id ORDER BY participant_id) FROM dream_key_event_participants WHERE key_event_id=e.id))
          ORDER BY e.id) FROM dream_key_events e WHERE e.level_id=l.id)) ORDER BY l.sort_order,l.id)
          FROM dream_levels l WHERE operation_id=op),
 'sedation',(SELECT jsonb_agg(s ORDER BY id) FROM sedation_configs s WHERE operation_id=op),
 'scenarios',(SELECT jsonb_agg(to_jsonb(s)||jsonb_build_object('participants',
          (SELECT jsonb_agg(participant_id ORDER BY participant_id) FROM scenario_participants WHERE scenario_id=s.id))
          ORDER BY id) FROM interaction_scenarios s WHERE operation_id=op)
 )
$$;
CREATE TABLE report_notes(
 operation_id bigint REFERENCES operations, author bigint REFERENCES users, note text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(operation_id,author)
);
CREATE TABLE workflow_denials (
 operation_id bigint, actor bigint, action text, attempted_at timestamptz DEFAULT now()
);
