import { PendingPlan, type Section } from './PendingPlan';
import { Workflow } from './Workflow';
import { useState, useCallback, useEffect, useRef } from 'react';
import { Operation, Participant, User } from '../types';
import { OperationEditor } from './OperationEditor';
import { EventLog } from './EventLog';
import { Participants } from './Participants';
import { DreamArchitecture } from './DreamArchitecture';
import { Sedation } from './Sedation';
import { Scenarios } from './Scenarios';
import { LaunchOperation } from './LaunchOperation';
import { fetchPlanningState, type PlanningState } from '../api/planning';
import { beginLaunch } from '../api/launch';
import { ApiError, apiFetch } from '../api/client';
import {
  Box, Typography, AppBar, Toolbar, Tabs, Tab, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem,
  IconButton, Chip, Container, Button, Tooltip, Alert, Stack,
} from '@mui/material';
import { Archive, Undo, ArrowBack, PlayArrow, Lock, RocketLaunch, CheckCircle, Science } from '@mui/icons-material';

const ROLE_LABELS: Record<string, string> = {
  admin: 'Администратор', organizer: 'Организатор', customer: 'Заказчик', architect: 'Архитектор',
  chemist: 'Химик', impersonator: 'Имперсонатор', extractor: 'Извлекатель',
};

const STATUS_LABELS: Record<string, string> = {
  draft: 'Черновик', planning: 'Планирование', active: 'В работе',
  ready: 'Готова к запуску', launch: 'Запуск', paused:'Приостановлена', emergency:'Аварийно завершена', running: 'Выполнение', completed: 'Завершена', cancelled: 'Отменена',
};

const STATUS_COLORS: Record<string, 'default' | 'primary' | 'warning' | 'success' | 'error' | 'info'> = {
  draft: 'default', planning: 'primary', active: 'warning',
  ready: 'info', launch: 'warning', paused: 'warning', emergency: 'error', running: 'success', completed: 'success', cancelled: 'error',
};

interface OperationDetailProps {
  refresh:()=>Promise<void>;
  operation: Operation;
  participants: Participant[];
  currentUser: User;
  onClose: () => void;
  onSave: (operation: Operation) => void | Promise<void>;
  onStatusChange: (operationId: string, newStatus: Operation['status']) => Promise<void>;
  onOperationUpdate: (operation: Operation) => void;
  onParticipantsChange: (participants: Participant[]) => void;
  canManageParticipants: boolean;
  canStartPlanning: boolean;
  canFinalizeOperation: boolean;
  canLaunchOperation: boolean;
  canConfirmPasiv: boolean;
}

export function OperationDetail({
  operation, participants,
  currentUser, onClose, onSave, onStatusChange, refresh,
  onOperationUpdate,
  onParticipantsChange,
  canManageParticipants,
  canStartPlanning,
  canFinalizeOperation,
  canLaunchOperation,
  canConfirmPasiv,
}: OperationDetailProps) {
  const [activeTab, setActiveTab] = useState<number|string>(operation.status==='active'&&operation.createdBy===currentUser.login?1:'flow');
  const [eventRefreshKey, setEventRefreshKey] = useState(0);
  const [planningState, setPlanningState] = useState<PlanningState | null>(null);
  const [statusError, setStatusError] = useState('');

  const [planningError, setPlanningError] = useState('');
  const requestId = useRef(0);
  const refreshCard = useRef(refresh);
  useEffect(() => { refreshCard.current = refresh; }, [refresh]);

  const reloadPlanning = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const next = await fetchPlanningState(operation.id);
      if (id !== requestId.current) return;
      setPlanningState(next);
      setPlanningError('');
      // Another user can start planning or return the plan for revision.
      if ((operation.status === 'active' || operation.status === 'ready') &&
          (next.canEditArchitecture || next.canEditSedation || next.canEditScenarios || next.canFinalize)) {
        await refreshCard.current();
      }
    } catch (err) {
      if (id !== requestId.current) return;
      setPlanningError(err instanceof ApiError ? err.message : 'Не удалось обновить состояние плана');
    }
  }, [operation.id, operation.status]);

  useEffect(() => {
    reloadPlanning();
    if (!['active', 'planning', 'ready'].includes(operation.status)) return;
    const sync = () => { if (!document.hidden) reloadPlanning(); };
    const timer = window.setInterval(sync, 5000);
    document.addEventListener('visibilitychange', sync);
    return () => {
      ++requestId.current;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [reloadPlanning, operation.status, activeTab]);

  const handleParticipantsChange = (updated: Participant[]) => {
    onParticipantsChange(updated);
    setEventRefreshKey(key => key + 1);
  };

  const [launchOpen, setLaunchOpen] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [launchError, setLaunchError] = useState('');
  const [preparingLaunch, setPreparingLaunch] = useState(false);
  const isOrganizer = !['running','paused','completed','emergency','cancelled'].includes(operation.status) && currentUser.role === 'organizer' && operation.createdBy === currentUser.login;
  const status = operation.status;
  const [archiving, setArchiving] = useState(false);
  const canArchive = operation.createdBy === currentUser.login && (status === 'completed' || status === 'emergency');

  const archiveOperation = async () => {
    if (!canArchive || archiving || !window.confirm('Архивировать операцию? Она будет доступна только для чтения.')) return;
    setArchiving(true);
    setStatusError('');
    try {
      await apiFetch('/api/workflow/' + operation.id + '/archive', { method: 'POST', body: '{}' });
      onClose();
    } catch (err) {
      setStatusError(err instanceof ApiError ? err.message : 'Не удалось архивировать операцию');
      setArchiving(false);
    }
  };

  const [revisionCount, setRevisionCount] = useState(0);
  const [revisionOpen, setRevisionOpen] = useState(false);
  const [section, setSection] = useState('');
  const [reason, setReason] = useState('');
  const [returning, setReturning] = useState(false);
  const [revisionError, setRevisionError] = useState('');
  const sections = [
    {id: 'architecture', label: 'Архитектура сна', fixed: planningState?.architectureFixed},
    {id: 'sedation', label: 'Седация', fixed: planningState?.sedationFixed},
    {id: 'scenarios', label: 'Сценарии', fixed: planningState?.scenariosFixed},
  ].filter(item => status === 'ready' || item.fixed);
  const canRevise = isOrganizer && (status === 'ready' || (status === 'planning' && sections.length > 0));

  const openRevision = () => {
    setSection(sections.length === 1 ? sections[0].id : '');
    setReason('');
    setRevisionError('');
    setRevisionOpen(true);
  };

  const returnPlan = async () => {
    if (!canRevise || returning || !reason.trim() || !sections.some(item => item.id === section)) return;
    setReturning(true);
    setRevisionError('');
    try {
      await apiFetch('/api/workflow/' + operation.id + '/revise', {
        method: 'POST', body: JSON.stringify({section, comment: reason.trim()}),
      });
      setRevisionOpen(false);
      setRevisionCount(n => n + 1);
      setStatusError('');
      setLaunchError('');
      setEventRefreshKey(key => key + 1);
      setActiveTab('flow');
      try {
        await refresh();
        await reloadPlanning();
      } catch {
        setStatusError('План возвращён на доработку. Обновите карточку, чтобы увидеть изменения.');
      }
    } catch (err) {
      setRevisionError(err instanceof ApiError ? err.message : 'Не удалось вернуть план на доработку');
    } finally {
      setReturning(false);
    }
  };

  const changeStatus = async (newStatus: Operation['status']) => {
    setStatusError('');
    try {
      await onStatusChange(operation.id, newStatus);
      setEventRefreshKey(key => key + 1);
    } catch (err) {
      setStatusError(err instanceof ApiError ? err.message : 'Не удалось изменить статус');
    }
  };

  const handlePrepareLaunch = async () => {
    setLaunchError('');
    setPreparingLaunch(true);
    try {
      const updated = await beginLaunch(operation.id);
      onOperationUpdate(updated);
      setEventRefreshKey(key => key + 1);
      setLaunchOpen(true);
    } catch (err) {
      setLaunchError(err instanceof ApiError ? err.message : 'Не удалось начать подготовку к запуску');
    } finally {
      setPreparingLaunch(false);
    }
  };

  if (launchOpen) {
    return (
      <LaunchOperation
        operation={operation}
        canLaunchOperation={canLaunchOperation}
        canConfirmPasiv={canConfirmPasiv}
        onOperationUpdate={(op) => {
          onOperationUpdate(op);
          setEventRefreshKey(key => key + 1);
        }}
        onCancel={() => {setLaunchOpen(false);setActiveTab("flow");refresh();}}
      />
    );
  }

  const planningProgress = planningState
    ? [planningState.architectureFixed, planningState.sedationFixed, planningState.scenariosFixed].filter(Boolean).length
    : 0;

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>
      <AppBar position="static" elevation={1}>
        <Toolbar sx={{flexWrap: 'wrap', rowGap: 1, py: 1}}>
          <IconButton edge="start" color="inherit" onClick={onClose} sx={{ mr: 2 }}>
            <ArrowBack />
          </IconButton>
          <Typography variant="h6" component="div" sx={{ flexGrow: 1 }}>
            {operation.name || 'Без названия'}
          </Typography>

          {canArchive && (
            <Button color="inherit" variant="outlined" size="small" startIcon={<Archive />}
              sx={{mr: 2, borderColor: 'rgba(255,255,255,0.5)'}}
              disabled={archiving} onClick={archiveOperation}>
              Архивировать
            </Button>
          )}
          {canStartPlanning && isOrganizer && status === 'active' && (
            <Tooltip title="Перевести операцию в режим планирования">
              <Button
                color="inherit" variant="outlined" size="small"
                startIcon={<PlayArrow />} sx={{ mr: 2, borderColor: 'rgba(255,255,255,0.5)' }}
                onClick={() => changeStatus('planning')}
              >
                Начать планирование
              </Button>
            </Tooltip>
          )}
          {canFinalizeOperation && isOrganizer && status === 'planning' && (
            <Tooltip title={
              planningState?.canFinalize
                ? 'Зафиксировать операцию и перевести в «Готова к запуску»'
                : 'Зафиксируйте архитектуру, седацию и сценарии'
            }>
              <span>
                <Button
                  color="inherit" variant="outlined" size="small"
                  startIcon={<Lock />} sx={{ mr: 2, borderColor: 'rgba(255,255,255,0.5)' }}
                  onClick={() => changeStatus('ready')}
                  disabled={!planningState?.canFinalize || returning}
                >
                  Зафиксировать операцию
                </Button>
              </span>
            </Tooltip>
          )}
          {canRevise && (
            <Button color="inherit" variant="outlined" size="small" startIcon={<Undo />}
              sx={{mr: 2, borderColor: 'rgba(255,255,255,0.5)'}}
              disabled={preparingLaunch || returning} onClick={openRevision}>
              Вернуть на доработку
            </Button>
          )}
          {canLaunchOperation && status === 'ready' && (
            <Tooltip title="Начать подготовку к запуску операции">
              <span>
                <Button
                  color="inherit" variant="outlined" size="small"
                  startIcon={<RocketLaunch />} sx={{ mr: 2, borderColor: 'rgba(255,255,255,0.5)' }}
                  onClick={handlePrepareLaunch}
                  disabled={preparingLaunch || returning}
                >
                  {preparingLaunch ? 'Подготовка…' : 'Подготовить к запуску'}
                </Button>
              </span>
            </Tooltip>
          )}
          {canLaunchOperation && isOrganizer && status === 'launch' && (
            <Tooltip title="Открыть интерфейс запуска операции">
              <Button
                color="inherit" variant="outlined" size="small"
                startIcon={<RocketLaunch />} sx={{ mr: 2, borderColor: 'rgba(255,255,255,0.5)' }}
                onClick={() => setLaunchOpen(true)}
              >
                Процесс запуска
              </Button>
            </Tooltip>
          )}
          {canConfirmPasiv && status === 'launch' && (
            <Tooltip title="Подключить участников к PASIV и подтвердить готовность к седации">
              <Button
                color="inherit" variant="outlined" size="small"
                startIcon={<Science />} sx={{ mr: 2, borderColor: 'rgba(255,255,255,0.5)' }}
                onClick={() => setLaunchOpen(true)}
              >
                Подключение PASIV
              </Button>
            </Tooltip>
          )}


          <Chip
            label={STATUS_LABELS[status] ?? status}
            color={STATUS_COLORS[status] ?? 'default'}
            sx={{ bgcolor: 'rgba(255, 255, 255, 0.1)', mr: 2 }}
          />
          <Chip
            label={`${currentUser.login}: ${ROLE_LABELS[currentUser.role]}`}
            color="primary" variant="outlined"
            sx={{ bgcolor: 'rgba(255, 255, 255, 0.1)', color: 'white', borderColor: 'rgba(255,255,255,0.5)' }}
          />
        </Toolbar>
      </AppBar>

      <Dialog fullWidth maxWidth="sm" open={revisionOpen && canRevise}
        onClose={() => !returning && setRevisionOpen(false)} aria-labelledby="revision-title">
        <DialogTitle id="revision-title">Вернуть план на доработку</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{pt: 1}}>
            <Typography>{operation.name}</Typography>
            <TextField select required label="Раздел плана" value={section} disabled={returning}
              onChange={e => setSection(e.target.value)}>
              {sections.map(item => <MenuItem key={item.id} value={item.id}>{item.label}</MenuItem>)}
            </TextField>
            <Alert severity="info">
              Система сохранит текущую версию плана и уведомит команду.
              {section === 'architecture' && ' Повторно подтвердить потребуется архитектуру, седацию и сценарии.'}
              {(section === 'sedation' || section === 'scenarios') && ' Повторное подтверждение потребуется только для выбранного раздела.'}
            </Alert>
            <TextField label="Причина возврата" required multiline minRows={3} value={reason}
              disabled={returning} onChange={e => setReason(e.target.value)}/>
            {revisionError && <Alert severity="error">{revisionError}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{px: 3, pb: 2}}>
          <Button disabled={returning} onClick={() => setRevisionOpen(false)}>Отмена</Button>
          <Button variant="contained" disabled={returning || !reason.trim() || !sections.some(item => item.id === section)}
            onClick={returnPlan}>Подтвердить возврат</Button>
        </DialogActions>
      </Dialog>

      <Container maxWidth="xl" sx={{ mt: 4, mb: 4 }}>
        {planningError && <Alert severity="warning" sx={{ mb: 2 }}
          action={<Button onClick={() => reloadPlanning()}>Повторить</Button>}>{planningError}</Alert>}
        {statusError && <Alert severity="error" sx={{ mb: 2 }}>{statusError}</Alert>}
        {launchError && <Alert severity="error" sx={{ mb: 2 }}>{launchError}</Alert>}
        {saveError && <Alert severity="error" sx={{ mb: 2 }}>{saveError}</Alert>}

        {status === 'planning' && planningState && (
          <Alert severity="info" sx={{ mb: 2 }} icon={<CheckCircle />}>
            <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
              <span>Прогресс планирования: {planningProgress}/3</span>
              <Chip size="small" label="Архитектура" color={planningState.architectureFixed ? 'success' : 'default'} />
              <Chip size="small" label="Седация" color={planningState.sedationFixed ? 'success' : 'default'} />
              <Chip size="small" label="Сценарии" color={planningState.scenariosFixed ? 'success' : 'default'} />
            </Stack>
          </Alert>
        )}

        <Tabs variant="scrollable" value={activeTab} onChange={(_, v) => setActiveTab(v)} sx={{ mb: 3 }}>
          {isOrganizer && <Tab label="Редактирование" />}
          <Tab label="Участники" />
          <Tab label="Архитектура сна" />
          <Tab label="Седация" />
          <Tab label="Сценарии" />
          <Tab label="Журнал событий" />
          <Tab value="flow" label={['running','paused'].includes(status)?'Мониторинг':['completed','emergency'].includes(status)?'Итоги и отчёты':'Управление планом'} />
        </Tabs>

        {(() => {
          const offset = isOrganizer ? 0 : -1;
          const tab = activeTab;
          const renderSection = (section: Section, content: import('react').ReactElement) => status === 'active'
            ? <PendingPlan key={operation.id} id={operation.id} section={section}>{content}</PendingPlan>
            : content;
          if(tab==='flow') return <Workflow key={operation.id+status+revisionCount} onRevise={canRevise ? openRevision : undefined} id={operation.id} user={currentUser.login}
            refresh={()=>{refresh().then(reloadPlanning).catch(e=>setStatusError(e.message));setEventRefreshKey(k=>k+1);}}/>;

          if (isOrganizer && tab === 0) return (
            <OperationEditor
              operation={operation}
              onSave={async (op) => {
                setSaveError('');
                setSaving(true);
                try {
                  await onSave(op);
                } catch (err) {
                  setSaveError(err instanceof ApiError ? err.message : 'Не удалось сохранить операцию');
                } finally {
                  setSaving(false);
                }
              }}
              onCancel={onClose}
              hideTitle
              saving={saving}
            />
          );
          if (tab === 1 + offset) return (
            <Participants
              operationId={operation.id}
              participants={participants}
              onParticipantsChange={handleParticipantsChange}
              canManage={canManageParticipants && ['active','planning'].includes(status)}
            />
          );
          if (tab === 2 + offset) return renderSection('architecture',
            <DreamArchitecture
              operationId={operation.id}
              operationStatus={status}
              participants={participants}
              canEdit={!planningError && !!planningState?.canEditArchitecture}
              architectureFixed={planningState?.architectureFixed ?? false}
              isOrganizer={isOrganizer}
              onPlanningChange={reloadPlanning}
            />
          );
          if (tab === 3 + offset) return renderSection('sedation',
            <Sedation
              operationId={operation.id}
              operationStatus={status}
              participants={participants}
              canEdit={!planningError && !!planningState?.canEditSedation}
              sedationFixed={planningState?.sedationFixed ?? false}
              architectureFixed={planningState?.architectureFixed ?? false}
              isOrganizer={isOrganizer}
              onPlanningChange={reloadPlanning}
            />
          );
          if (tab === 4 + offset) return renderSection('scenarios',
            <Scenarios
              operationId={operation.id}
              operationStatus={status}
              participants={participants}
              canEdit={!planningError && !!planningState?.canEditScenarios}
              scenariosFixed={planningState?.scenariosFixed ?? false}
              architectureFixed={planningState?.architectureFixed ?? false}
              isOrganizer={isOrganizer}
              onPlanningChange={reloadPlanning}
            />
          );
          if (tab === 5 + offset) return (
            <EventLog operationId={operation.id} refreshKey={eventRefreshKey} />
          );
          return null;
        })()}
      </Container>
    </Box>
  );
}
