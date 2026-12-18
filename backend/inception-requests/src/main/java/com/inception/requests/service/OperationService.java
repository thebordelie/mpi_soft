package com.inception.requests.service;

import com.inception.auth.entity.AppUser;
import com.inception.auth.repository.AppUserRepository;
import com.inception.auth.security.UserPrincipal;
import com.inception.core.dto.OperationResponse;
import com.inception.core.entity.InceptionOperation;
import com.inception.core.entity.NotificationType;
import com.inception.core.entity.OperationParticipant;
import com.inception.core.entity.OperationStatus;
import com.inception.core.entity.ParticipantRole;
import com.inception.core.exception.RequestException;
import com.inception.core.repository.InceptionOperationRepository;
import com.inception.core.repository.OperationParticipantRepository;
import com.inception.events.service.OperationEventService;
import com.inception.requests.dto.ApproveRequestPayload;
import com.inception.requests.dto.ApproveResponse;
import com.inception.requests.dto.ParticipantPayload;
import com.inception.core.dto.ParticipantResponse;
import com.inception.requests.dto.UpdateOperationPayload;
import com.inception.requests.dto.UpdateParticipantPayload;
import com.inception.requests.entity.OperationRequest;
import com.inception.requests.entity.RequestStatus;
import com.inception.requests.mapper.OperationMapper;
import com.inception.requests.mapper.RequestMapper;
import com.inception.requests.repository.OperationRequestRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Service
@RequiredArgsConstructor
public class OperationService {
    private final org.springframework.jdbc.core.JdbcTemplate db;

    private void checkTeamChange(Long participantId) {
        var links=db.queryForList("""
                SELECT 'Уровень: '||l.name FROM dream_level_participants p JOIN dream_levels l ON p.level_id=l.id WHERE p.participant_id=?
                UNION SELECT 'Событие: '||e.name FROM dream_key_event_participants p JOIN dream_key_events e ON p.key_event_id=e.id WHERE p.participant_id=?
                UNION SELECT 'Сценарий: '||s.name FROM scenario_participants p JOIN interaction_scenarios s ON p.scenario_id=s.id WHERE p.participant_id=?
                UNION SELECT 'Седация: '||compound FROM sedation_configs WHERE participant_id=?
                """,String.class,participantId,participantId,participantId,participantId);
        if (!links.isEmpty()) throw new RequestException("Сначала переназначьте зависимости. "+String.join(", ",links));
    }


    private static final Map<ParticipantRole, String> ROLE_LABELS = Map.of(
            ParticipantRole.architect, "Архитектор",
            ParticipantRole.chemist, "Химик",
            ParticipantRole.impersonator, "Имперсонатор",
            ParticipantRole.extractor, "Извлекатель"
    );

    private final InceptionOperationRepository operationRepository;
    private final OperationParticipantRepository participantRepository;
    private final OperationRequestRepository requestRepository;
    private final AppUserRepository appUserRepository;
    private final OperationEventService eventService;
    private final NotificationService notificationService;
    private final OperationPlanningService planningService;

    @Transactional(readOnly = true)
    public List<OperationResponse> list(UserPrincipal principal) {
        if (principal == null) {
            throw new RequestException("Требуется авторизация");
        }

        List<InceptionOperation> operations = new ArrayList<>();
        Set<Long> seen = new HashSet<>();

        if (hasPrivilege(principal, "INCEPTION_VIEW_OPERATIONS")) {
            for (InceptionOperation operation : operationRepository.findByCreatedByIdOrderByUpdatedAtDesc(principal.getId())) {
                if (seen.add(operation.getId())) {
                    operations.add(operation);
                }
            }
        }

        if (hasPrivilege(principal, "INCEPTION_VIEW_ASSIGNED_OPERATIONS")) {
            for (InceptionOperation operation : operationRepository.findByParticipantUserId(principal.getId())) {
                if (seen.add(operation.getId())) {
                    operations.add(operation);
                }
            }
        }

        if (operations.isEmpty() && !hasPrivilege(principal, "INCEPTION_VIEW_OPERATIONS")
                && !hasPrivilege(principal, "INCEPTION_VIEW_ASSIGNED_OPERATIONS")) {
            throw new RequestException("Недостаточно прав для просмотра операций");
        }

        return operations.stream()
                .filter(operation -> operation.getArchivedAt()==null)
                .map(operation -> OperationMapper.toResponse(
                        operation,
                        participantRepository.findByOperationId(operation.getId())
                ))
                .toList();
    }

    @Transactional
    public OperationResponse update(Long operationId, UpdateOperationPayload payload, UserPrincipal principal) {
        InceptionOperation operation = loadOperationForEdit(operationId, principal);

        if (operation.getStatus()==OperationStatus.emergency || operation.getStatus()==OperationStatus.paused
                || operation.getStatus() == OperationStatus.running
                || operation.getStatus() == OperationStatus.completed
                || operation.getStatus() == OperationStatus.cancelled) {
            throw new RequestException("Редактирование недоступно после запуска операции");
        }

        operation.setName(payload.getName().trim());
        operation.setTargetFullName(payload.getTargetFullName().trim());
        operation.setTargetBirthDate(RequestMapper.parseDate(payload.getTargetBirthDate()));
        operation.setTargetDescription(payload.getTargetDescription().trim());
        operation.setPlannedDate(RequestMapper.parseDate(payload.getPlannedDate()));
        operation.setSuccessCriteria(payload.getSuccessCriteria().trim());

        InceptionOperation saved = operationRepository.save(operation);

        eventService.recordEvent(
                saved,
                principal.getUsername(),
                "Изменение операции",
                "Организатор @" + principal.getUsername()
                        + " обновил данные операции «" + saved.getName() + "»"
        );

        return OperationMapper.toResponse(
                saved,
                participantRepository.findByOperationId(saved.getId())
        );
    }

    @Transactional
    public ApproveResponse approveFromRequest(Long requestId, ApproveRequestPayload payload, UserPrincipal principal) {
        if (principal == null) {
            throw new RequestException("Требуется авторизация");
        }
        requirePrivilege(principal, "INCEPTION_CONFIRM_REQUEST");

        db.queryForList("SELECT id FROM operation_requests WHERE id=? FOR UPDATE",requestId);
        OperationRequest request = requestRepository.findDetailedById(requestId)
                .orElseThrow(() -> new RequestException("Заявка не найдена"));

        if (request.getOrganizer() == null || !request.getOrganizer().getId().equals(principal.getId())) {
            throw new RequestException("Заявка не назначена вам");
        }
        if(request.getStatus()==RequestStatus.approved){
            var existing=operationRepository.findByRequestId(requestId)
                    .orElseThrow(()->new RequestException("Операция по заявке не найдена"));
            if(existing.getArchivedAt()!=null) throw new RequestException("Операция уже в архиве");
            return ApproveResponse.builder().request(RequestMapper.toResponse(request))
                    .operation(OperationMapper.toResponse(existing,participantRepository.findByOperationId(existing.getId()))).build();
        }
        if (request.getStatus() != RequestStatus.pending) {
            throw new RequestException("Одобрить можно только заявку на рассмотрении");
        }
        if (payload.getRevision()==null || payload.getRevision()!=request.getRevision())
            throw new RequestException("Заявка была изменена. Обновите список перед одобрением");
        if (operationRepository.existsByRequestId(requestId)) {
            throw new RequestException("Операция по этой заявке уже создана");
        }

        AppUser organizer = appUserRepository.findById(principal.getId())
                .orElseThrow(() -> new RequestException("Пользователь не найден"));

        InceptionOperation operation = new InceptionOperation();
        operation.setRequestId(request.getId());
        operation.setName(request.getName());
        operation.setStatus(OperationStatus.active);
        operation.setTargetFullName(request.getTargetFullName());
        operation.setTargetBirthDate(request.getTargetBirthDate());
        operation.setTargetDescription(request.getTargetDescription());
        operation.setCustomerLogin(request.getCustomer().getLogin());
        operation.setCustomerCompany(request.getOrganization());
        operation.setPlannedDate(request.getPlannedDate());
        operation.setSuccessCriteria(request.getSuccessCriteria());
        operation.setCreatedBy(organizer);

        InceptionOperation savedOperation = operationRepository.save(operation);

        planningService.initPlanning(savedOperation);

        if (payload.getTemplateId()!=null) {
            var versions=db.queryForList("""
                    SELECT v.plan::text AS plan,v.plan->>'goal' AS goal
                    FROM operation_templates t JOIN template_versions v ON v.template_id=t.id AND v.version=t.published
                    JOIN organizations o ON o.id=t.org_id JOIN organization_members m ON m.org_id=o.id
                    WHERE m.user_id=? AND m.active AND o.active AND t.id=? AND t.published=? AND NOT t.archived FOR SHARE
                    """,principal.getId(),payload.getTemplateId(),payload.getVersion());
            if (versions.size()!=1) throw new RequestException("Версия шаблона недоступна. Выберите действующую публикацию.");
            String goal=(String)versions.get(0).get("goal");
            if (goal!=null && !goal.isBlank() && !goal.equals(request.getGoal().name()))
                throw new RequestException("Цель шаблона не совпадает с целью заявки");
            db.update("INSERT INTO operation_blueprints(operation_id,template_id,version,plan) VALUES(?,?,?,?::jsonb)",
                    savedOperation.getId(),payload.getTemplateId(),payload.getVersion(),versions.get(0).get("plan"));
            eventService.recordEvent(savedOperation,principal.getLogin(),"Применён шаблон",
                    "№"+payload.getTemplateId()+" v"+payload.getVersion());
        }
        request.setStatus(RequestStatus.approved);
        requestRepository.saveAndFlush(request);

        eventService.recordEvent(
                savedOperation,
                principal.getUsername(),
                "Создание операции",
                "Операция \"" + savedOperation.getName() + "\" создана по заявке"
        );


        notificationService.notifyUser(
                request.getCustomer(),
                NotificationType.request_approved,
                "Заявка одобрена",
                "Заявка «" + request.getName() + "» одобрена. Создана операция «"
                        + savedOperation.getName() + "».",
                "operation",
                savedOperation.getId()
        );


        return ApproveResponse.builder()
                .request(RequestMapper.toResponse(request))
                .operation(OperationMapper.toResponse(savedOperation, List.of()))
                .build();
    }

    @Transactional(readOnly = true)
    public List<ParticipantResponse> listParticipants(Long operationId, UserPrincipal principal) {
        InceptionOperation operation = loadOperationForView(operationId, principal);
        return participantRepository.findByOperationId(operation.getId()).stream()
                .map(OperationMapper::toParticipantResponse)
                .toList();
    }

    @Transactional
    public ParticipantResponse addParticipant(Long operationId, ParticipantPayload payload, UserPrincipal principal) {
        InceptionOperation operation = loadOperationForManage(operationId, principal);

        String login = payload.getLogin() == null ? "" : payload.getLogin().trim();
        if (login.isEmpty()) {
            throw new RequestException("Введите логин участника");
        }

        ParticipantRole role = parseParticipantRole(payload.getRole());

        AppUser user = appUserRepository.findByLoginIgnoreCase(login)
                .filter(AppUser::isEnabled)
                .orElseThrow(() -> new RequestException(
                        "Пользователь @" + login + " не зарегистрирован в системе"
                ));

        if (participantRepository.existsByOperationIdAndUserId(operation.getId(), user.getId())) {
            throw new RequestException("Участник @" + login + " уже добавлен в команду");
        }

        OperationParticipant participant = new OperationParticipant();
        participant.setOperation(operation);
        participant.setUser(user);
        participant.setRole(role);

        OperationParticipant saved = participantRepository.save(participant);
        eventService.recordEvent(
                operation,
                principal.getUsername(),
                "Добавление участника",
                "Участник @" + user.getLogin() + " добавлен с ролью " + roleLabel(role)
        );
        if (!user.getId().equals(principal.getId())) {
            notificationService.notifyUser(
                    user,
                    NotificationType.operation_participant_added,
                    "Назначение на операцию",
                    "Вы назначены на операцию «" + operation.getName()
                            + "» с ролью " + roleLabel(role),
                    "operation",
                    operation.getId()
            );
        }

        return OperationMapper.toParticipantResponse(saved);
    }

    @Transactional
    public ParticipantResponse updateParticipantRole(
            Long operationId,
            Long participantId,
            UpdateParticipantPayload payload,
            UserPrincipal principal
    ) {
        loadOperationForManage(operationId, principal);

        OperationParticipant participant = participantRepository.findByIdAndOperationId(participantId, operationId)
                .orElseThrow(() -> new RequestException("Участник не найден"));

        ParticipantRole newRole = parseParticipantRole(payload.getRole());
        if (participant.getRole()!=newRole) checkTeamChange(participantId);
        participant.setRole(newRole);
        notificationService.notifyUser(participant.getUser(), NotificationType.workflow,
                "Изменение роли",participant.getOperation().getName()+" · "+roleLabel(newRole),"operation",operationId);

        OperationParticipant saved = participantRepository.save(participant);
        eventService.recordEvent(
                saved.getOperation(),
                principal.getUsername(),
                "Изменение роли участника",
                "Роль участника @" + saved.getUser().getLogin() + " изменена на " + roleLabel(newRole)
        );

        return OperationMapper.toParticipantResponse(saved);
    }

    @Transactional
    public void deleteParticipant(Long operationId, Long participantId, UserPrincipal principal) {
        loadOperationForManage(operationId, principal);

        OperationParticipant participant = participantRepository.findByIdAndOperationId(participantId, operationId)
                .orElseThrow(() -> new RequestException("Участник не найден"));

        InceptionOperation operation = participant.getOperation();
        String login = participant.getUser().getLogin();
        checkTeamChange(participantId);
        notificationService.notifyUser(participant.getUser(), NotificationType.workflow,
                "Исключение из команды",operation.getName(),"operation",operationId);
        participantRepository.delete(participant);

        eventService.recordEvent(
                operation,
                principal.getUsername(),
                "Удаление участника",
                "Участник @" + login + " удалён из операции"
        );
    }

    private InceptionOperation loadOperationForView(Long operationId, UserPrincipal principal) {
        if (principal == null) {
            throw new RequestException("Требуется авторизация");
        }

        InceptionOperation operation = operationRepository.findDetailedById(operationId)
                .orElseThrow(() -> new RequestException("Операция не найдена"));

        boolean isOrganizer = operation.getCreatedBy().getId().equals(principal.getId())
                && hasPrivilege(principal, "INCEPTION_VIEW_OPERATIONS");
        boolean isParticipant = participantRepository.existsByOperationIdAndUserId(operationId, principal.getId())
                && hasPrivilege(principal, "INCEPTION_VIEW_ASSIGNED_OPERATIONS");

        if (!isOrganizer && !isParticipant) {
            throw new RequestException("Недостаточно прав для просмотра участников");
        }

        return operation;
    }

    private InceptionOperation loadOperationForEdit(Long operationId, UserPrincipal principal) {
        if (principal == null) {
            throw new RequestException("Требуется авторизация");
        }
        requirePrivilege(principal, "INCEPTION_EDIT_OPERATION");

        InceptionOperation operation = operationRepository.findDetailedById(operationId)
                .orElseThrow(() -> new RequestException("Операция не найдена"));

        if (!operation.getCreatedBy().getId().equals(principal.getId())) {
            throw new RequestException("Недостаточно прав для редактирования операции");
        }

        return operation;
    }

    private InceptionOperation loadOperationForManage(Long operationId, UserPrincipal principal) {
        if (principal == null) {
            throw new RequestException("Требуется авторизация");
        }
        requirePrivilege(principal, "INCEPTION_MANAGE_PARTICIPANTS");
        db.queryForList("SELECT id FROM operations WHERE id=? FOR UPDATE",operationId);

        InceptionOperation operation = operationRepository.findDetailedById(operationId)
                .orElseThrow(() -> new RequestException("Операция не найдена"));

        if (!operation.getCreatedBy().getId().equals(principal.getId())) {
            throw new RequestException("Недостаточно прав для управления участниками");
        }

        if (!List.of(OperationStatus.active,OperationStatus.planning).contains(operation.getStatus()))
            throw new RequestException("Изменить команду можно до фиксации плана. При необходимости верните его на доработку.");
        return operation;
    }

    private ParticipantRole parseParticipantRole(String role) {
        if (role == null || role.isBlank()) {
            throw new RequestException("Выберите роль участника");
        }
        try {
            return ParticipantRole.valueOf(role.trim().toLowerCase());
        } catch (IllegalArgumentException ex) {
            throw new RequestException("Указана недопустимая роль участника");
        }
    }

    private String roleLabel(ParticipantRole role) {
        return ROLE_LABELS.getOrDefault(role, role.name());
    }

    private boolean hasPrivilege(UserPrincipal principal, String privilege) {
        return principal.getPrivileges().contains(privilege);
    }

    private void requirePrivilege(UserPrincipal principal, String privilege) {
        if (!hasPrivilege(principal, privilege)) {
            throw new RequestException("Недостаточно прав");
        }
    }
}
