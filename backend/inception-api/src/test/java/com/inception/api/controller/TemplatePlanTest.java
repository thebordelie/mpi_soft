package com.inception.api.controller;

import com.inception.core.exception.RequestException;
import org.junit.jupiter.api.Test;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

class TemplatePlanTest {
    private TemplatePlan plan(TemplatePlan.Level... levels) {
        return new TemplatePlan("Шаблон","","","",List.of(new TemplatePlan.Slot("a","architect")),List.of(levels));
    }
    private TemplatePlan.Level level(String id,String parent) {
        return new TemplatePlan.Level(id,"Название","","Цель",parent,List.of("a"),List.of(),List.of(),List.of());
    }
    @Test void emptyPlanIsPublishable() {
        assertDoesNotThrow(()->plan().validate(true));
    }
    @Test void treeIsPublishable() {
        assertDoesNotThrow(()->plan(level("1",""),level("2","1")).validate(true));
    }
    @Test void cycleIsDraftOnly() {
        TemplatePlan invalid=plan(level("1","2"),level("2","1"));
        assertDoesNotThrow(()->invalid.validate(false));
        assertThrows(RequestException.class,()->invalid.validate(true));
    }
    @Test void missingParentIsRejected() {
        assertThrows(RequestException.class,()->plan(level("1","2")).validate(true));
    }
    @Test void unknownScenarioParticipantIsRejected() {
        var scenario=new TemplatePlan.Scenario("Сценарий","","Триггер","Цель",List.of("b"));
        var level=new TemplatePlan.Level("1","Имя","","Цель","",List.of("a"),List.of(),List.of(),List.of(scenario));
        assertThrows(RequestException.class,()->plan(level).validate(true));
    }
}
