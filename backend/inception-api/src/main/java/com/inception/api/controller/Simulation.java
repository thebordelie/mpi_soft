package com.inception.api.controller;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;
import static com.inception.api.controller.WorkflowController.check;

@Service
@EnableScheduling
public class Simulation {
    static final String PASIV_LOSS = "Потеря связи PASIV";
    private final JdbcTemplate db;
    @Value("${ios.demo.factor:2}") double factor;
    @Value("${ios.demo.reserve:30}") int reserve;
    @Value("${ios.demo.tolerance:5}") int tolerance;
    public Simulation(JdbcTemplate db){this.db=db;}

    List<Map<String,Object>> incidents(long id) {
        return db.queryForList("""
                SELECT i.id,source,source=? AS pasiv_loss,severity,state,opened_at,last_at,u.login AS responsible,
                measurements::text AS measurements FROM incidents i LEFT JOIN users u ON i.responsible=u.id
                WHERE operation_id=? ORDER BY i.id DESC
                """,PASIV_LOSS,id);
    }

    boolean blocked(long id){
        return db.queryForObject("SELECT EXISTS(SELECT FROM incidents WHERE operation_id=? AND state<>'closed' AND severity='critical')",Boolean.class,id);
    }
    void requireClear(long id){
        check(db.queryForObject("""
                WITH RECURSIVE tree AS (
                    SELECT id,1 AS depth FROM dream_levels WHERE operation_id=? AND parent_level_id IS NULL
                    UNION ALL SELECT d.id,t.depth+1 FROM dream_levels d JOIN tree t ON t.id=d.parent_level_id
                ) SELECT delay_seconds*coalesce((SELECT max(depth) FROM tree),1)<=? FROM operations WHERE id=?
                """,Boolean.class,id,tolerance,id),"Устраните отклонение киков");
        check(!blocked(id),"Остались открытые критические события");
        check(db.queryForObject("""
                SELECT pasiv_online AND delay_seconds<=? AND NOT EXISTS(
                  SELECT FROM operation_participants p LEFT JOIN pasiv_connections c ON c.participant_id=p.id
                  WHERE p.operation_id=o.id AND c.connection_status IS DISTINCT FROM 'connected')
                FROM operations o WHERE id=?
                """,Boolean.class,tolerance,id),"Проверьте связь PASIV и задержку синхронизации");
    }
    Map<String,Object> state(long id) {
        var result=db.queryForMap("""
                SELECT o.status,o.pasiv_online,o.delay_seconds,o.last_signal,o.procedures_at,
                greatest(0,extract(epoch FROM coalesce(o.paused_at,now())-l.launched_at)-o.paused_seconds) AS elapsed
                FROM operations o LEFT JOIN operation_launch l ON o.id=l.operation_id WHERE o.id=?
                """,id);
        double elapsed=((Number)result.get("elapsed")).doubleValue();
        int delay=(int)result.get("delay_seconds");
        var levels=db.queryForList("""
                WITH RECURSIVE tree AS (
                    SELECT id,name,1 AS depth FROM dream_levels WHERE operation_id=? AND parent_level_id IS NULL
                    UNION ALL SELECT d.id,d.name,t.depth+1 FROM dream_levels d JOIN tree t ON t.id=d.parent_level_id
                )
                SELECT t.*,min(s.duration_hours)*3600 AS duration,max(s.duration_hours)*3600 AS longest,
                (SELECT string_agg(u.login,', ') FROM dream_level_participants dl JOIN operation_participants p
                 ON p.id=dl.participant_id JOIN users u ON u.id=p.user_id WHERE dl.level_id=t.id) AS team
                FROM tree t LEFT JOIN sedation_configs s ON s.level_id=t.id GROUP BY t.id,t.name,t.depth ORDER BY t.depth,t.id
                """,id);
        double end=levels.stream().map(m->(Number)m.get("duration")).filter(Objects::nonNull)
                .mapToDouble(Number::doubleValue).min().orElse(0);
        result.put("duration",end);
        result.put("reserve",reserve);
        result.put("tolerance",tolerance);
        for(var level:levels){
            int depth=(int)level.get("depth");
            double rate=Math.pow(factor,depth);
            level.put("clock",elapsed*rate);
            level.put("kick",Math.max(0,end-reserve)+delay*depth);
            level.put("localKick",((Number)level.get("kick")).doubleValue()*rate);
            level.put("offset",delay*depth);
        }
        result.put("levels",levels);
        result.put("connections",db.queryForList("""
                SELECT u.login,p.role,c.connection_status,c.channel_status,c.sedation_active,l.name,
                s.duration_hours*3600 AS duration FROM operation_participants p JOIN users u ON p.user_id=u.id
                LEFT JOIN pasiv_connections c ON p.id=c.participant_id
                LEFT JOIN sedation_configs s ON s.participant_id=p.id LEFT JOIN dream_levels l ON l.id=s.level_id
                WHERE p.operation_id=? ORDER BY p.id,l.id
                """,id));
        result.put("incidents",incidents(id));
        return result;
    }

    @Scheduled(fixedRate=1000)
    @Transactional
    public void tick(){
        for(long id:db.queryForList("SELECT id FROM operations WHERE status IN ('running','paused') FOR UPDATE SKIP LOCKED",Long.class))
            checkSignals(id);
    }
    @SuppressWarnings("unchecked")
    void checkSignals(long id){
        var s=state(id);
        if(Boolean.FALSE.equals(s.get("pasiv_online"))){
            signal(id,PASIV_LOSS,"critical","Канал недоступен");
            return;
        }
        db.update("UPDATE operations SET last_signal=now() WHERE id=?",id);

        double elapsed=((Number)s.get("elapsed")).doubleValue();
        for(var level:(List<Map<String,Object>>)s.get("levels")){
            String name=level.get("name")+" · "+level.get("team");
            int offset=(int)level.get("offset");
            if(offset>tolerance) signal(id,"Рассинхронизация · "+name,"critical",offset+" с");
            if(!"running".equals(s.get("status")))continue;
            if(level.get("duration")!=null && elapsed>=((Number)level.get("duration")).doubleValue())
                signal(id,"Пробуждение · "+name,"critical","Время истекло");
            if(elapsed>=((Number)level.get("kick")).doubleValue()){
                int inserted=db.update("INSERT INTO kick_log(operation_id,level_id) VALUES(?,?) ON CONFLICT DO NOTHING",id,level.get("id"));
                if(inserted>0) db.update("INSERT INTO operation_events(operation_id,actor_login,action,details) VALUES(?,'PASIV','Плановый кик',?)",id,name);
            }
        }
    }
    private void signal(long id,String source,String severity,String reading){
        var existing=db.queryForList("SELECT id FROM incidents WHERE operation_id=? AND source=? AND state<>'closed' ORDER BY id DESC LIMIT 1",Long.class,id,source);
        long key;
        if(existing.isEmpty()){
            key=db.queryForObject("INSERT INTO incidents(operation_id,source,severity) VALUES(?,?,?) RETURNING id",Long.class,id,source,severity);
            db.update("INSERT INTO operation_events(operation_id,actor_login,action,details) VALUES(?,'PASIV','Критическое событие',?)",id,source);
            db.update("""
                    INSERT INTO notifications(user_id,type,title,message,reference_type,reference_id)
                    SELECT u.id,'workflow','Критическое событие',?,'operation',o.id FROM operations o
                    JOIN users u ON u.id=o.created_by OR EXISTS(SELECT FROM operation_participants p
                    WHERE p.operation_id=o.id AND p.user_id=u.id AND p.role IN ('chemist','architect')) WHERE o.id=?
                    """,source,id);
        } else key=existing.get(0);
        db.update("""
                UPDATE incidents SET last_at=now(),measurements=CASE WHEN measurements->-1->>'value' IS DISTINCT FROM ?
                THEN measurements||jsonb_build_object('time',now(),'value',?::text) ELSE measurements END WHERE id=?
                """,reading,reading,key);
    }
}
