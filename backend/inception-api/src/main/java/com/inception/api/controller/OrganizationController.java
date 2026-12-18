package com.inception.api.controller;

import com.inception.auth.security.UserPrincipal;
import com.inception.core.exception.RequestException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/organizations")
@Transactional(noRollbackFor = OrganizationController.Denied.class)
public class OrganizationController {
    private final JdbcTemplate db;

    public OrganizationController(JdbcTemplate db) { this.db = db; }

    static class Denied extends RuntimeException {}

    @ExceptionHandler(Denied.class)
    @ResponseStatus(HttpStatus.FORBIDDEN)
    public Map<String,String> denied() { return Map.of("message","Доступ запрещён"); }

    @ExceptionHandler(DuplicateKeyException.class)
    @ResponseStatus(HttpStatus.CONFLICT)
    public Map<String,String> duplicate() {
        return Map.of("message","Название или идентификатор уже используется");
    }

    void log(Long org, UserPrincipal actor, String action) {
        db.update("INSERT INTO organization_events(org_id,actor_id,action) VALUES (?,?,?)",
                org,actor.getId(),action);
    }

    void requireOwner(Long id, UserPrincipal actor) {
        boolean admin = actor.getPrivileges().contains("INCEPTION_MANAGE_ORGANIZATIONS")
                && !db.queryForList("""
                SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id
                WHERE u.id=? AND u.enabled AND r.code='admin' FOR UPDATE OF u
                """,actor.getId()).isEmpty();
        if (admin && (id == null || !db.queryForList(
                "SELECT id FROM organizations WHERE id=? AND owner_id=? FOR UPDATE",id,actor.getId()).isEmpty())) return;
        log(null,actor,id == null ? "Отказ в создании организации" : "Отказ в доступе к организации " + id);
        throw new Denied();
    }

    void requireMember(long id, UserPrincipal actor) {
        if (!"organizer".equals(actor.getRoleCode()) || db.queryForList("""
                SELECT o.id FROM organizations o JOIN organization_members m ON o.id=m.org_id
                WHERE o.id=? AND m.user_id=? AND m.active AND o.active FOR SHARE
                """,id,actor.getId()).isEmpty()) throw new Denied();
    }

    @GetMapping
    public List<Map<String,Object>> list(@AuthenticationPrincipal UserPrincipal actor) {
        if ("admin".equals(actor.getRoleCode())) {
            return db.queryForList("SELECT * FROM organizations WHERE owner_id=? ORDER BY name",actor.getId());
        }
        if (!"organizer".equals(actor.getRoleCode())) throw new Denied();
        return db.queryForList("""
                SELECT o.id,o.name FROM organizations o JOIN organization_members m ON m.org_id=o.id
                WHERE m.user_id=? AND m.active AND o.active ORDER BY o.name
                """,actor.getId());
    }

    record Form(@NotBlank @Size(max=150) String name,
                @NotBlank @Pattern(regexp="[a-zA-Z0-9_-]{1,50}") String code,
                @NotNull @Size(max=4000) String description,
                @NotBlank @Size(max=200) String contact,
                @Email @NotBlank @Size(max=254) String email, boolean active) {}

    @PostMapping
    public long create(@Valid @RequestBody Form f, @AuthenticationPrincipal UserPrincipal actor) {
        requireOwner(null,actor);
        Long id = db.queryForObject("""
                INSERT INTO organizations(name,code,description,contact,email,active,owner_id)
                VALUES (?,?,?,?,?,?,?) RETURNING id
                """,Long.class,f.name.strip(),f.code,f.description,f.contact,f.email,f.active,actor.getId());
        log(id,actor,"Создана организация " + f.code);
        return id;
    }

    @PutMapping("/{id}")
    public long edit(@PathVariable long id,@Valid @RequestBody Form f,@AuthenticationPrincipal UserPrincipal actor) {
        requireOwner(id,actor);
        db.update("UPDATE organizations SET name=?,code=?,description=?,contact=?,email=?,active=? WHERE id=?",
                f.name.strip(),f.code,f.description,f.contact,f.email,f.active,id);
        log(id,actor,"Изменены настройки " + f.code);
        return id;
    }

    @GetMapping("/{id}/members")
    public List<Map<String,Object>> members(@PathVariable long id,@AuthenticationPrincipal UserPrincipal actor) {
        requireOwner(id,actor);
        return db.queryForList("""
                SELECT u.login,u.full_name,m.active FROM organization_members m
                JOIN users u ON u.id=m.user_id WHERE m.org_id=? ORDER BY u.login
                """,id);
    }

    @GetMapping("/{id}/events")
    public List<Map<String,Object>> history(@PathVariable long id,@AuthenticationPrincipal UserPrincipal actor) {
        requireOwner(id,actor);
        return db.queryForList("""
                SELECT e.id,u.login,e.action,e.created_at FROM organization_events e
                JOIN users u ON u.id=e.actor_id WHERE e.org_id=? ORDER BY e.id DESC
                """,id);
    }

    record Membership(@NotBlank String login, @NotNull Boolean active) {}

    @PutMapping("/{id}/members")
    public long membership(@PathVariable long id,@Valid @RequestBody Membership form,
                           @AuthenticationPrincipal UserPrincipal actor) {
        requireOwner(id,actor);
        var users = db.queryForList("""
                SELECT u.id,r.code FROM users u JOIN roles r ON u.role_id=r.id
                WHERE lower(u.login)=lower(?) AND u.enabled FOR UPDATE OF u
                """,form.login.strip());
        if (users.size()!=1) throw new RequestException("Активный пользователь не найден или логин неоднозначен");
        long user = (Long)users.get(0).get("id");
        if (form.active) {
            if ("admin".equals(users.get(0).get("code")))
                throw new RequestException("Нельзя менять роль администратора через назначение организатора");
            if (db.update("""
                    INSERT INTO organization_members(org_id,user_id,active) VALUES (?,?,true)
                    ON CONFLICT(org_id,user_id) DO UPDATE SET active=true WHERE NOT organization_members.active
                    """,id,user)==0) throw new RequestException("Организатор уже состоит в организации");
            db.update("UPDATE users SET role_id=(SELECT id FROM roles WHERE code='organizer') WHERE id=?",user);
        } else if (db.update("UPDATE organization_members SET active=false WHERE org_id=? AND user_id=? AND active",
                id,user)==0) throw new RequestException("Нет действующего членства");
        String action = form.active ? "Назначен организатор" : "Отозвано членство";
        log(id,actor,action + ": " + form.login.strip());
        db.update("""
                INSERT INTO notifications(user_id,type,title,message)
                SELECT ?,'organization_membership',?,name FROM organizations WHERE id=?
                """,user,action,id);
        return id;
    }
}
