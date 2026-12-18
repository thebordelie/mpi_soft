package com.inception.api.controller;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.inception.auth.security.UserPrincipal;
import com.inception.core.exception.RequestException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/organizations/{org}/templates")
@Transactional(noRollbackFor = OrganizationController.Denied.class)
public class TemplateController {
    private final JdbcTemplate db;
    private final OrganizationController access;
    private final ObjectMapper json;

    public TemplateController(JdbcTemplate db,OrganizationController access,ObjectMapper json) {
        this.db=db;
        this.access=access;
        this.json=json;
    }

    @ExceptionHandler(OrganizationController.Denied.class)
    @ResponseStatus(org.springframework.http.HttpStatus.FORBIDDEN)
    public Map<String,String> denied() { return Map.of("message","Доступ запрещён"); }

    @GetMapping
    public List<Map<String,Object>> list(@PathVariable long org,@AuthenticationPrincipal UserPrincipal actor) {
        if (!"admin".equals(actor.getRoleCode())) {
            access.requireMember(org,actor);
            return db.queryForList("""
                    SELECT t.id,t.published,v.plan::text AS plan FROM operation_templates t
                    JOIN template_versions v ON v.template_id=t.id AND v.version=t.published
                    WHERE t.org_id=? ORDER BY t.id DESC
                    """,org);
        }
        access.requireOwner(org,actor);
        return db.queryForList("""
                SELECT t.id,t.published,t.archived,t.revision,t.draft IS NOT NULL AS editing,
                    coalesce(t.draft,(SELECT plan FROM template_versions WHERE template_id=t.id
                    ORDER BY version DESC LIMIT 1))::text AS plan
                FROM operation_templates t WHERE org_id=? ORDER BY t.id DESC
                """,org);
    }

    @GetMapping("/{id}/history")
    public List<Map<String,Object>> history(@PathVariable long org,@PathVariable long id,
                                            @AuthenticationPrincipal UserPrincipal actor) {
        access.requireOwner(org,actor);
        return db.queryForList("""
                SELECT v.version,v.published_at,v.plan::text AS plan FROM template_versions v
                JOIN operation_templates t ON t.id=v.template_id WHERE t.org_id=? AND t.id=?
                ORDER BY v.version DESC
                """,org,id);
    }

    @PostMapping
    public long create(@PathVariable long org,@RequestBody TemplatePlan plan,
                       @AuthenticationPrincipal UserPrincipal actor) throws JsonProcessingException {
        access.requireOwner(org,actor);
        plan.validate(false);
        Long id=db.queryForObject("INSERT INTO operation_templates(org_id,draft) VALUES (?,?::jsonb) RETURNING id",
                Long.class,org,json.writeValueAsString(plan));
        access.log(org,actor,"Создан черновик №" + id);
        return id;
    }

    @PostMapping("/{id}/{action}")
    public long change(@PathVariable long org,@PathVariable long id,@PathVariable String action,
                       @RequestParam int revision,@RequestBody(required=false) TemplatePlan plan,
                       @AuthenticationPrincipal UserPrincipal actor) throws JsonProcessingException {
        access.requireOwner(org,actor);
        var rows=db.queryForList("""
                SELECT draft::text AS draft,published FROM operation_templates
                WHERE org_id=? AND id=? AND revision=? AND NOT archived FOR UPDATE
                """,org,id,revision);
        if (rows.isEmpty()) throw new RequestException("Шаблон недоступен или изменён. Обновите список");
        var row=rows.get(0);
        String event;
        switch (action) {
            case "save" -> {
                if (plan==null) throw new RequestException("Нет данных шаблона");
                plan.validate(false);
                db.update("UPDATE operation_templates SET draft=?::jsonb WHERE id=?",json.writeValueAsString(plan),id);
                event="Изменён черновик";
            }
            case "publish" -> {
                String draft=(String)row.get("draft");
                if (draft==null) throw new RequestException("Сначала сохраните черновик");
                json.readValue(draft,TemplatePlan.class).validate(true);
                int version=db.queryForObject("""
                        INSERT INTO template_versions(template_id,version,plan)
                        SELECT ?,coalesce(max(version),0)+1,?::jsonb FROM template_versions
                        WHERE template_id=? RETURNING version
                        """,Integer.class,id,draft,id);
                db.update("UPDATE operation_templates SET published=?,draft=null WHERE id=?",version,id);
                event="Опубликована версия " + version;
            }
            case "unpublish" -> {
                if (row.get("published")==null) throw new RequestException("Нет опубликованной версии");
                db.update("""
                        UPDATE operation_templates t SET published=null,draft=coalesce(t.draft,v.plan)
                        FROM template_versions v WHERE t.id=? AND v.template_id=t.id AND v.version=t.published
                        """,id);
                event="Снята публикация";
            }
            case "archive" -> {
                db.update("UPDATE operation_templates SET published=null,archived=true WHERE id=?",id);
                event="Архивирован шаблон";
            }
            default -> throw new RequestException("Неизвестное действие");
        }
        db.update("UPDATE operation_templates SET revision=revision+1 WHERE id=?",id);
        access.log(org,actor,event + " · шаблон №" + id);
        return id;
    }
}
