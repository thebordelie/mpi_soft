package com.inception.api.controller;

import com.inception.core.exception.RequestException;
import java.math.BigDecimal;
import java.util.*;

public record TemplatePlan(String name, String description, String goal, String scope,
                           List<Slot> roles, List<Level> levels) {
    public record Slot(String id,String role) {}
    public record Level(String id,String name,String description,String goal,String parent,
                        List<String> participants,List<Event> events,List<Sedation> sedation,List<Scenario> scenarios) {}
    public record Event(String name,String description,List<String> participants) {}
    public record Sedation(String participant,String compound,BigDecimal dosage,BigDecimal durationHours,
                           String method,String notes) {}
    public record Scenario(String name,String description,String trigger,String expectedResult,List<String> participants) {}

    private static void check(boolean valid,String message) {
        if (!valid) throw new RequestException(message);
    }

    private static boolean filled(String... values) {
        return Arrays.stream(values).allMatch(s -> s!=null && !s.isBlank());
    }

    void validate(boolean publish) {
        check(roles!=null && levels!=null,"Ошибка структуры шаблона");
        Set<String> slots = new HashSet<>();
        for (Slot slot : roles) {
            check(slot!=null && filled(slot.id,slot.role) && slots.add(slot.id)
                    && Set.of("architect","chemist","impersonator","extractor").contains(slot.role),
                    "Ошибка роли команды");
        }
        Map<String,String> parents = new HashMap<>();
        for (Level l : levels) {
            check(l!=null && filled(l.id) && !parents.containsKey(l.id) && l.participants!=null
                    && l.events!=null && l.sedation!=null && l.scenarios!=null,"Ошибка структуры уровня");
            parents.put(l.id,l.parent);
        }
        if (!publish) return;
        check(filled(name),"Укажите название шаблона");
        check(!filled(goal) || Set.of("inception","extraction","research","training").contains(goal),
                "Неизвестный тип операции");
        for (Level l : levels) {
            Set<String> seen = new HashSet<>();
            for (String id=l.id; filled(id); id=parents.get(id))
                check(parents.containsKey(id) && seen.add(id),"Проверьте связи между уровнями сна");
            check(filled(l.name,l.goal) && !l.participants.isEmpty() && slots.containsAll(l.participants),
                    "Для каждого уровня укажите название, цель и роли");
            for (Event e : l.events)
                check(e!=null && filled(e.name) && e.participants!=null && l.participants.containsAll(e.participants),
                        "Проверьте ключевые события уровня");
            for (Sedation s : l.sedation)
                check(s!=null && filled(s.compound,s.method,s.participant) && l.participants.contains(s.participant)
                        && s.dosage!=null && s.dosage.signum()>0 && s.durationHours!=null && s.durationHours.signum()>0,
                        "Проверьте роль, состав, дозировку, длительность и способ введения");
            for (Scenario s : l.scenarios)
                check(s!=null && filled(s.name,s.trigger,s.expectedResult) && s.participants!=null
                        && !s.participants.isEmpty() && l.participants.containsAll(s.participants),
                        "Проверьте название, триггер, результат и роли сценария");
        }
    }
}
