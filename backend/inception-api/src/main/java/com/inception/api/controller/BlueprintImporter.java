package com.inception.api.controller;

import com.inception.core.exception.RequestException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import java.util.*;

@Service
public class BlueprintImporter {
    private final JdbcTemplate db;
    public BlueprintImporter(JdbcTemplate db) { this.db=db; }

    // The operation lock and the transaction are held by the caller.
    void assign(long op,TemplatePlan plan,Map<String,Long> slots) {
        plan.validate(true);
        var used=new HashSet<Long>();
        for (var role:plan.roles()) {
            Long id=slots.get(role.id());
            if (id==null || !used.add(id) || db.queryForList(
                    "SELECT id FROM operation_participants WHERE operation_id=? AND id=? AND role=? FOR UPDATE",
                    op,id,role.role()).isEmpty())
                throw new RequestException("Каждой роли нужен отдельный участник этой операции с соответствующей ролью");
        }
        var levels=new HashMap<String,Long>();
        for (var l:plan.levels()) {
            var id=db.queryForObject("""
                    INSERT INTO dream_levels(operation_id,name,description,goal,sort_order)
                    VALUES(?,?,?,?,?) RETURNING id
                    """,Long.class,op,l.name(),empty(l.description()),l.goal(),levels.size());
            levels.put(l.id(),id);
        }
        for (var l:plan.levels()) {
            long id=levels.get(l.id());
            if (levels.containsKey(l.parent()))
                db.update("UPDATE dream_levels SET parent_level_id=? WHERE id=?",levels.get(l.parent()),id);
            for(String role:new HashSet<>(l.participants()))
                db.update("INSERT INTO dream_level_participants VALUES(?,?)",id,slots.get(role));
            for(var e:l.events()) {
                var event=db.queryForObject("INSERT INTO dream_key_events(level_id,name,description) VALUES(?,?,?) RETURNING id",
                        Long.class,id,e.name(),empty(e.description()));
                for(String r:new HashSet<>(e.participants()))
                    db.update("INSERT INTO dream_key_event_participants VALUES(?,?)",event,slots.get(r));
            }
            for(var s:l.sedation())
                db.update("""
                        INSERT INTO sedation_configs(operation_id,level_id,participant_id,compound,dosage,duration_hours,method,notes)
                        VALUES(?,?,?,?,?,?,?,?)
                        """,op,id,slots.get(s.participant()),s.compound(),s.dosage(),s.durationHours(),s.method(),empty(s.notes()));
            for(var s:l.scenarios()) {
                var scenario=db.queryForObject("""
                        INSERT INTO interaction_scenarios(operation_id,level_id,name,description,trigger_text,expected_result)
                        VALUES(?,?,?,?,?,?) RETURNING id
                        """,Long.class,op,id,s.name(),empty(s.description()),s.trigger(),s.expectedResult());
                for(String r:new HashSet<>(s.participants()))
                    db.update("INSERT INTO scenario_participants VALUES(?,?)",scenario,slots.get(r));
            }
        }
    }

    private String empty(String value) { return value==null?"":value; }
}
