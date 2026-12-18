package com.inception.api.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.inception.auth.security.UserPrincipal;
import com.inception.core.exception.RequestException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.*;

@RestController
@RequestMapping("/api/workflow")
@Transactional(rollbackFor=Exception.class,noRollbackFor=WorkflowController.Forbidden.class)
public class WorkflowController {
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final BlueprintImporter importer;
    private final Simulation simulation;
    public WorkflowController(JdbcTemplate db,ObjectMapper json,BlueprintImporter importer,Simulation simulation) {
        this.db=db; this.json=json; this.importer=importer; this.simulation=simulation;
    }
    static class Forbidden extends RuntimeException {}
    @ExceptionHandler(Forbidden.class)
    @ResponseStatus(org.springframework.http.HttpStatus.FORBIDDEN)
    public Map<String,String> denied(){return Map.of("message","Доступ запрещён");}

    private record Access(long id,boolean owner,String role,String status,boolean archive,boolean locked) {
        boolean specialist(){return List.of("architect","chemist").contains(role);}
        boolean done(){return List.of("completed","emergency").contains(status);}
        boolean live(){return List.of("running","paused").contains(status);}
    }
    private Access access(long id,UserPrincipal actor,String action) {
        var rows=db.query("""
                SELECT o.created_by,coalesce(p.role,''),o.status,o.archived_at IS NOT NULL,o.retention_lock
                FROM operations o LEFT JOIN operation_participants p ON p.operation_id=o.id AND p.user_id=?
                WHERE o.id=? AND (o.created_by=? OR p.id IS NOT NULL) FOR UPDATE OF o
                """,(rs,n)->new Access(id,rs.getLong(1)==actor.getId(),rs.getString(2),rs.getString(3),
                        rs.getBoolean(4),rs.getBoolean(5)),actor.getId(),id,actor.getId());
        if(rows.isEmpty()) deny(id,actor,action);
        return rows.get(0);
    }
    private void deny(long id,UserPrincipal actor,String action) {
        db.update("INSERT INTO workflow_denials(operation_id,actor,action) VALUES(?,?,?)",id,actor.getId(),action);
        throw new Forbidden();
    }
    static void check(boolean ok,String message){if(!ok) throw new RequestException(message);}
    private static String required(String value) {
        check(value!=null && !value.isBlank(),"Заполните обязательные поля");
        return value.strip();
    }
    private void log(long id,UserPrincipal actor,String action,String details) {
        db.update("INSERT INTO operation_events(operation_id,actor_login,action,details) VALUES(?,?,?,?)",
                id,actor.getLogin(),action,details);
    }
    private void notify(long id,String title,boolean customer,boolean team) {
        db.update("""
                INSERT INTO notifications(user_id,type,title,message,reference_type,reference_id)
                SELECT u.id,'workflow',?,o.name,'operation',o.id FROM operations o
                LEFT JOIN operation_requests r ON r.id=o.request_id
                JOIN users u ON u.id=o.created_by OR (? AND u.id=r.customer_id)
                    OR (? AND EXISTS(SELECT FROM operation_participants p WHERE p.operation_id=o.id AND p.user_id=u.id))
                WHERE o.id=?
                """,title,customer,team,id);
    }

    @GetMapping("/archive")
    public List<Map<String,Object>> archive(@AuthenticationPrincipal UserPrincipal actor) {
        return db.queryForList("""
                SELECT o.id,o.name,o.status,o.finished_at,o.archived_at,o.customer_login,o.created_by=? AS owner,
                (SELECT string_agg(u.login||' '||u.full_name,', ') FROM operation_participants p
                 JOIN users u ON u.id=p.user_id WHERE p.operation_id=o.id) AS team
                FROM operations o WHERE o.archived_at IS NOT NULL AND (o.created_by=? OR
                EXISTS(SELECT FROM operation_participants WHERE operation_id=o.id AND user_id=?))
                ORDER BY archived_at DESC
                """,actor.getId(),actor.getId(),actor.getId());
    }
    @GetMapping("/reports")
    public List<Map<String,Object>> reports(@AuthenticationPrincipal UserPrincipal actor) {
        return db.queryForList("""
                SELECT o.id,o.name,o.status,o.archived_at,f.version,f.approved_at,f.summary::text AS summary
                FROM final_reports f JOIN operations o ON f.operation_id=o.id
                JOIN operation_requests r ON r.id=o.request_id WHERE r.customer_id=? ORDER BY f.approved_at DESC
                """,actor.getId());
    }
    private Map<String,Object> details(long id) {
        var data=db.queryForMap("""
                SELECT o.name,o.status,o.outcome,o.finished_at,o.planned_date,o.success_criteria,o.customer_login,
                r.goal,r.desired_result,l.launched_at,o.procedures_at,o.archived_at,operation_snapshot(o.id)::text AS plan
                FROM operations o LEFT JOIN operation_requests r ON r.id=o.request_id
                LEFT JOIN operation_launch l ON l.operation_id=o.id WHERE o.id=?
                """,id);
        data.put("events",db.queryForList("SELECT actor_login,action,details,created_at FROM operation_events WHERE operation_id=? ORDER BY id",id));
        data.put("notes",db.queryForList("SELECT u.login,n.note FROM report_notes n JOIN users u ON n.author=u.id WHERE operation_id=?",id));
        data.put("risks",simulation.incidents(id));
        data.put("versions",db.queryForList("""
                SELECT v.id,v.reason,v.section,v.created_at,u.login,v.snapshot::text AS snapshot
                FROM plan_revisions v JOIN users u ON u.id=v.author WHERE operation_id=? ORDER BY v.id DESC
                """,id));
        return data;
    }

    @GetMapping("/{id}")
    public Map<String,Object> view(@PathVariable long id,@AuthenticationPrincipal UserPrincipal actor) {
        var a=access(id,actor,"view");
        var data=details(id);
        data.put("ownerId",db.queryForObject("SELECT created_by FROM operations WHERE id=?",Long.class,id));
        data.put("responders",db.queryForList("""
                SELECT u.id,u.login FROM users u JOIN operations o ON o.id=?
                WHERE u.id=o.created_by OR EXISTS(SELECT FROM operation_participants p WHERE p.operation_id=o.id
                AND p.user_id=u.id AND p.role IN ('chemist','architect'))
                """,id));
        data.put("owner",a.owner); data.put("role",a.role);
        data.put("blueprint",db.queryForList("SELECT template_id,version,plan::text AS plan,mapping IS NOT NULL AS applied FROM operation_blueprints WHERE operation_id=?",id));
        data.put("reports",db.queryForList("""
                SELECT version,approved_at,login,summary::text AS summary,internal::text AS internal
                FROM final_reports f JOIN users u ON f.author=u.id WHERE operation_id=? ORDER BY version DESC
                """,id));
        return data;
    }
    @GetMapping("/{id}/monitor")
    public Map<String,Object> monitor(@PathVariable long id,@AuthenticationPrincipal UserPrincipal actor) {
        var a=access(id,actor,"monitor");
        if(!a.owner && !a.specialist()) deny(id,actor,"monitor");
        check(a.live() || a.status.equals("launch") || a.status.equals("planning") || a.status.equals("ready"),"Мониторинг недоступен");
        return simulation.state(id);
    }
    record Command(String comment,String section,Long incident,Long responsible,String decision,
                   Map<String,Long> slots,String conclusion,String assessment,Integer delay,Boolean online) {}

    @PostMapping("/{id}/{action}")
    public Map<String,String> change(@PathVariable long id,@PathVariable String action,
            @RequestBody Command cmd,@AuthenticationPrincipal UserPrincipal actor) throws Exception {
        var a=access(id,actor,action);
        if(!a.owner && !Set.of("decision","confirm","note","signal").contains(action)) deny(id,actor,action);
        check(!a.archive || action.equals("restore"),"Архив доступен только для чтения");
        String note=Objects.toString(cmd.comment,"").strip();
        String event;
        switch(action) {
            case "assign" -> {
                check(a.status.equals("active") && cmd.slots!=null,"Назначьте роли до начала планирования");
                var rows=db.queryForList("SELECT plan::text FROM operation_blueprints WHERE operation_id=? AND mapping IS NULL",String.class,id);
                check(rows.size()==1,"Нет шаблона для назначения");
                importer.assign(id,json.readValue(rows.get(0),TemplatePlan.class),cmd.slots);
                db.update("UPDATE operation_blueprints SET mapping=?::jsonb WHERE operation_id=?",json.writeValueAsString(cmd.slots),id);
                event="Роли шаблона сопоставлены с командой";
            }
            case "revise" -> {
                required(note);
                check(Set.of("planning","ready").contains(a.status),"Изменения доступны только до запуска");
                String section=required(cmd.section);
                check(Set.of("architecture","sedation","scenarios").contains(section),"Неизвестный раздел");
                db.update("INSERT INTO plan_revisions(operation_id,reason,section,author,snapshot) VALUES(?,?,?,?,operation_snapshot(?))",
                        id,note,section,actor.getId(),id);
                if(section.equals("architecture"))
                    db.update("UPDATE operation_planning SET architecture_fixed_at=null,architecture_fixed_by=null,sedation_fixed_at=null,sedation_fixed_by=null,scenarios_fixed_at=null,scenarios_fixed_by=null WHERE operation_id=?",id);
                else db.update("UPDATE operation_planning SET "+section+"_fixed_at=null,"+section+"_fixed_by=null WHERE operation_id=?",id);
                db.update("DELETE FROM pasiv_connections WHERE operation_id=?",id);
                db.update("DELETE FROM operation_launch WHERE operation_id=?",id);
                db.update("UPDATE operations SET status='planning' WHERE id=?",id);
                event="Возврат плана на доработку · "+section;
                notify(id,event,false,true);
            }
            case "cancel-launch" -> {
                check(a.status.equals("launch"),"Подготовка не начата");
                db.update("UPDATE operations SET status='ready' WHERE id=?",id);
                event="Запуск отменён";
            }
            case "signal" -> {
                if(!a.owner && !a.role.equals("chemist")) deny(id,actor,action);
                check(a.live() || a.status.equals("launch"),"Эмулятор недоступен");
                check(cmd.online!=null && cmd.delay!=null && cmd.delay>=0,"Укажите состояние и задержку");
                db.update("""
                        UPDATE operations SET pasiv_online=?,delay_seconds=?,procedures_at=null,procedures_by=null,
                        last_signal=CASE WHEN ? THEN now() ELSE last_signal END WHERE id=?
                        """,cmd.online,cmd.delay,cmd.online,id);
                event="Эмулятор PASIV · "+(cmd.online?"на связи":"нет связи")+" · задержка "+cmd.delay+" с";
                if(a.live()) simulation.checkSignals(id);
            }
            case "pause","resume" -> {
                required(note);
                if(action.equals("pause")) {
                    check(a.status.equals("running"),"Операция не выполняется");
                    db.update("UPDATE operations SET status='paused',paused_at=now() WHERE id=?",id);
                    event="Операция приостановлена";
                } else {
                    check(a.status.equals("paused"),"Операция не приостановлена");
                    simulation.requireClear(id);
                    db.update("UPDATE operations SET status='running',paused_seconds=paused_seconds+extract(epoch FROM now()-paused_at),paused_at=null WHERE id=?",id);
                    event="Операция возобновлена";
                }
                notify(id,event,false,true);
            }
            case "assign-risk" -> {
                check(a.live()||a.done(),"Риски недоступны");
                check(cmd.responsible!=null && db.update("""
                        UPDATE incidents i SET responsible=?, state='assigned' FROM operations o
                        WHERE i.id=? AND i.operation_id=? AND o.id=i.operation_id AND i.state<>'closed'
                        AND (o.created_by=? OR EXISTS(SELECT FROM operation_participants p WHERE p.operation_id=o.id
                            AND p.user_id=? AND p.role IN ('chemist','architect')))
                        """,cmd.responsible,cmd.incident,id,cmd.responsible,cmd.responsible)==1,"Проверьте событие и ответственного");
                db.update("INSERT INTO notifications(user_id,type,title,message,reference_type,reference_id) VALUES(?,'workflow','Назначен риск',?,'operation',?)",
                        cmd.responsible,"Событие №"+cmd.incident,id);
                event="Событие №"+cmd.incident+" · ответственный №"+cmd.responsible;
            }
            case "decision" -> {
                required(note);
                check(List.of("closed","persists").contains(required(cmd.decision)),"Укажите результат");
                if(a.live() && "closed".equals(cmd.decision)) {
                    check(!db.queryForObject("""
                            SELECT EXISTS(SELECT FROM incidents i JOIN operations o ON o.id=i.operation_id
                            WHERE i.operation_id=? AND i.id=? AND i.responsible=? AND i.state<>'closed'
                            AND i.source=? AND NOT o.pasiv_online)
                            """,Boolean.class,id,cmd.incident,actor.getId(),Simulation.PASIV_LOSS),
                            "Сначала восстановите связь с PASIV");
                }
                check(db.update("""
                        UPDATE incidents SET state=? WHERE operation_id=? AND id=? AND responsible=? AND state<>'closed'
                        """,cmd.decision,id,cmd.incident,actor.getId())==1,"Требуется назначение ответственным");
                event="Событие №"+cmd.incident+(cmd.decision.equals("closed")?" · устранено":" · риск сохраняется");
            }
            case "confirm" -> {
                if(!a.role.equals("chemist")) deny(id,actor,action);
                check(a.status.equals("running"),"Операция не выполняется");
                simulation.requireClear(id);
                db.update("UPDATE operations SET procedures_at=now(),procedures_by=? WHERE id=?",actor.getId(),id);
                event="Химик подтвердил завершение процедур PASIV";
                notify(id,event,false,false);
            }
            case "finish","emergency" -> {
                if(a.done()) return Map.of("message","Операция уже завершена");
                required(note);
                boolean urgent=action.equals("emergency");
                check(a.live() && (urgent || a.status.equals("running")),"Недопустимый статус");
                if(!urgent) {
                    simulation.requireClear(id);
                    check(db.queryForObject("SELECT procedures_at IS NOT NULL FROM operations WHERE id=?",Boolean.class,id),
                            "Необходимо подтверждение химика");
                } else if(!db.queryForObject("SELECT pasiv_online FROM operations WHERE id=?",Boolean.class,id)) {
                    log(id,actor,"PASIV не подтвердил остановку",note);
                    return Map.of("message","Нет подтверждения PASIV. Операция не завершена. Требуется внешняя процедура.");
                }
                db.update("UPDATE operations SET status=?,outcome=?,finished_at=now(),updated_at=now() WHERE id=?",
                        urgent?"emergency":"completed",note,id);
                db.update("UPDATE pasiv_connections SET sedation_active=false,connection_status='disconnected',channel_status='offline' WHERE operation_id=?",id);
                event=urgent?"Аварийное завершение · PASIV подтвердил остановку":"Операция завершена";
                notify(id,event,true,true);
            }
            case "note" -> {
                check(a.done(),"Операция не завершена");
                db.update("""
                        INSERT INTO report_notes(operation_id,author,note) VALUES(?,?,?)
                        ON CONFLICT(operation_id,author) DO UPDATE SET note=excluded.note,created_at=now()
                        """,id,actor.getId(),required(note));
                event="Комментарий к отчёту";
            }
            case "report" -> {
                check(a.done(),"Операция не завершена");
                var data=details(id);
                var summary=new LinkedHashMap<String,Object>();
                for(String key:List.of("name","status","goal","finished_at","success_criteria"))
                    summary.put(key,data.get(key));
                summary.put("conclusion",required(cmd.conclusion));
                summary.put("assessment",required(cmd.assessment));
                var version=db.queryForObject("""
                        INSERT INTO final_reports(operation_id,version,author,summary,internal)
                        SELECT ?,coalesce(max(version),0)+1,?,?::jsonb,?::jsonb FROM final_reports WHERE operation_id=?
                        RETURNING version
                        """,Integer.class,id,actor.getId(),json.writeValueAsString(summary),json.writeValueAsString(data),id);
                event="Утверждён отчёт v"+version;
                notify(id,event,true,false);
            }
            case "archive" -> {
                check(a.done(),"Операция не завершена");
                var blocks=new ArrayList<String>();
                if(db.queryForList("SELECT version FROM final_reports WHERE operation_id=?",id).isEmpty()) blocks.add("Утвердите отчёт");
                if(simulation.blocked(id)) blocks.add("Закройте критические события");
                check(blocks.isEmpty(),String.join(". ",blocks));
                db.update("UPDATE operations SET archived_at=now(),archived_by=? WHERE id=?",actor.getId(),id);
                event="Операция архивирована";
                notify(id,event,false,false);
            }
            case "restore" -> {
                check(a.archive && a.done(),"Операция вне архива");
                check(!a.locked,"Восстановление запрещено правилами хранения");
                db.update("UPDATE operations SET archived_at=null,archived_by=null WHERE id=?",id);
                event="Операция восстановлена из архива";
            }
            default -> throw new RequestException("Неизвестная команда");
        }
        log(id,actor,event,note);
        return Map.of("message",event);
    }
}
