import { apiFetch } from '../api/client';
import { useState, useEffect, useCallback } from 'react';
import {
  Box, Typography, Button, Card, CardContent, Chip, Stack,
  Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, FormControl, InputLabel, Select, MenuItem,
  Alert, Divider, Grid, IconButton, Collapse, Paper, List,
  ListItem, ListItemText, ListItemSecondaryAction, Badge, CircularProgress,
} from '@mui/material';
import {
  Add, ExpandMore, ExpandLess, CheckCircle, Cancel,
  HourglassEmpty, Description, Edit, Delete, Visibility,
  Group, ArrowForward,
} from '@mui/icons-material';
import { OperationRequest, RequestGoal, RequestStatus, User, Participant, ParticipantRole } from '../types';
import {
  createRequest, updateRequest, submitRequest, rejectRequest, deleteRequest,
  fetchRequests, formToPayload, toOperationRequest,
} from '../api/requests';
import { approveRequest } from '../api/operations';
import { fetchOrganizers, lookupUser } from '../api/users';
import { ApiError } from '../api/client';

const GOALS: { value: RequestGoal; label: string }[] = [
  { value: 'inception', label: 'Внедрение идеи' },
  { value: 'extraction', label: 'Извлечение информации' },
  { value: 'research', label: 'Исследовательская' },
  { value: 'training', label: 'Тренировочная операция' },
];



const STATUS_LABELS: Record<RequestStatus, string> = {
  withdrawn: 'Отозвана', draft: 'Черновик', pending: 'На рассмотрении',
  approved: 'Одобрена', rejected: 'Отклонена',
};

const STATUS_COLORS: Record<RequestStatus, 'default' | 'warning' | 'success' | 'error'> = {
  withdrawn: 'default', draft: 'default', pending: 'warning', approved: 'success', rejected: 'error',
};

const STATUS_ICONS: Record<RequestStatus, React.ReactNode> = {
  draft: <Edit sx={{ fontSize: 16 }} />,
  withdrawn: <Cancel/>,
  pending: <HourglassEmpty sx={{ fontSize: 16 }} />,
  approved: <CheckCircle sx={{ fontSize: 16 }} />,
  rejected: <Cancel sx={{ fontSize: 16 }} />,
};

const emptyForm = (): Omit<OperationRequest, 'id' | 'createdBy' | 'createdAt' | 'updatedAt' | 'status'> => ({
  name: '', description: '', plannedDate: '',
  targetFullName: '', targetBirthDate: '', targetDescription: '', targetBehavior: '',
  goal: '', desiredResult: '', successCriteria: '', organization: '', organizerLogin: '',
});

interface ReviewStep { type: 'review' | 'participants' }

interface RequestsTabProps {
  currentUser: User;
  onOperationApproved: (id:string) => void;
}

export function RequestsTab({
  currentUser, onOperationApproved,
}: RequestsTabProps) {
  const isCustomer = currentUser.role === 'customer';
  const isOrganizer = currentUser.role === 'organizer';

  const [requests, setRequests] = useState<OperationRequest[]>([]);
  const [organizers, setOrganizers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editingRequest, setEditingRequest] = useState<OperationRequest | null>(null);
  const [form, setForm] = useState(emptyForm());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [reviewRequest, setReviewRequest] = useState<OperationRequest | null>(null);
  const [reviewStep, setReviewStep] = useState<ReviewStep['type']>('review');

  const [choices,setChoices]=useState<{id:number,published:number,label:string,plan:any}[]>([]);
  const [chosen,choose]=useState(0);
  const [participantError, setParticipantError] = useState('');

  const [confirming, setConfirming] = useState(false);

  const [rejectDialogId, setRejectDialogId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [rejectError, setRejectError] = useState('');

  const reloadRequests = useCallback(async () => {
    const data = await fetchRequests();
    setRequests(data);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError('');
      try {
        const [reqs, orgs] = await Promise.all([
          fetchRequests(),
          isCustomer ? fetchOrganizers() : Promise.resolve([]),
        ]);
        if (!cancelled) {
          setRequests(reqs);
          setOrganizers(orgs.map(o => ({ login: o.login, fullName: o.fullName, role: 'organizer' })));
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof ApiError ? err.message : 'Не удалось загрузить заявки');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [isCustomer]);

  const visibleRequests = requests;

  const openCreate = () => {
    setEditingRequest(null); setForm(emptyForm()); setErrors({}); setFormOpen(true);
  };
  const openEdit = (req: OperationRequest) => {
    setEditingRequest(req);
    setForm({ name: req.name, description: req.description, plannedDate: req.plannedDate,
      targetFullName: req.targetFullName, targetBirthDate: req.targetBirthDate,
      targetDescription: req.targetDescription, targetBehavior: req.targetBehavior,
      goal: req.goal, desiredResult: req.desiredResult,
      successCriteria: req.successCriteria, organization: req.organization, organizerLogin: req.organizerLogin });
    setErrors({}); setFormOpen(true);
  };

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = 'Введите название операции';
    if (!form.description.trim()) e.description = 'Введите краткое описание';
    if (!form.plannedDate) e.plannedDate = 'Укажите предполагаемую дату';
    const today=new Date().toLocaleDateString('sv-SE');
    if(form.plannedDate && form.plannedDate<today)e.plannedDate='Дата уже прошла';
    if(form.targetBirthDate>today)e.targetBirthDate='Дата рождения не может быть в будущем';
    if (!form.targetFullName.trim()) e.targetFullName = 'Введите ФИО объекта';
    if (!form.targetBirthDate) e.targetBirthDate = 'Укажите дату рождения объекта';
    if (!form.targetDescription.trim()) e.targetDescription = 'Введите краткую характеристику объекта';
    if (!form.goal) e.goal = 'Выберите цель операции';
    if (!form.desiredResult.trim()) e.desiredResult = 'Опишите желаемый результат';
    if (!form.successCriteria.trim()) e.successCriteria = 'Укажите критерии успеха';
    if (!form.organization.trim()) e.organization = 'Укажите организацию';
    if (!form.organizerLogin.trim()) e.organizerLogin = 'Укажите логин организатора';
    else if (!organizers.find(o => o.login.toLowerCase() === form.organizerLogin.trim().toLowerCase()))
      e.organizerLogin = 'Организатор с таким логином не найден в системе';
    setErrors(e); return Object.keys(e).length === 0;
  };

  const handleSubmit = async (asDraft = false) => {
    const payload = {...formToPayload(form),revision:editingRequest?.revision};

    if (asDraft) {
      setSaving(true);
      try {
        if (editingRequest) {
          await updateRequest(editingRequest.id, payload);
        } else {
          const created = await createRequest(payload, false);
          setEditingRequest(created);
        }
        await reloadRequests();
        setFormOpen(false);
      } catch (err) {
        setErrors({ _form: err instanceof ApiError ? err.message : 'Ошибка сохранения' });
      } finally {
        setSaving(false);
      }
      return;
    }

    const valid = validate();
    if (!valid) return;

    setSaving(true);
    try {
      if (editingRequest) {
        await updateRequest(editingRequest.id, payload);
        if (editingRequest.status==='draft') await submitRequest(editingRequest.id);
      } else {
        await createRequest(payload, true);
      }
      await reloadRequests();
      setFormOpen(false);
    } catch (err) {
      setErrors({ _form: err instanceof ApiError ? err.message : 'Ошибка отправки заявки' });
    } finally {
      setSaving(false);
    }
  };

  const f = (field: string, val: string) => {
    setForm(prev => ({ ...prev, [field]: val }));
    if (errors[field] || errors._form) setErrors(er => { const u = { ...er }; delete u[field]; delete u._form; return u; });
  };

  const openReview = (req: OperationRequest) => {
    setReviewRequest(req);
    setReviewStep('review');
    setParticipantError(''); choose(0); setChoices([]);
    apiFetch<{id:number,name:string}[]>('/api/organizations').then(async orgs=>{
      const items=await Promise.all(orgs.map(async org=>
        (await apiFetch<any[]>('/api/organizations/'+org.id+'/templates')).map(t=>{
          const plan=JSON.parse(t.plan);
          return {...t,plan,label:org.name+' · '+plan.name+' v'+t.published};
        })));
      setChoices(items.flat());
    }).catch(e=>setParticipantError(e.message));
  };

  const handleConfirm = async () => {
    if (!reviewRequest) return;
    setConfirming(true);
    setParticipantError('');
    try {
      const selected=choices.find(t=>t.id===chosen);
      const result=await approveRequest(reviewRequest.id, reviewRequest.revision!, selected?.id, selected?.published);
      await reloadRequests();
      setReviewRequest(null);
      onOperationApproved(result.operation.id);
    } catch (err) {
      setParticipantError(err instanceof ApiError ? err.message : 'Не удалось создать операцию');
    } finally {
      setConfirming(false);
    }
  };

  const openRejectFromReview = () => {
    if (!reviewRequest) return;
    setRejectDialogId(reviewRequest.id);
    setRejectionReason('');
    setRejectError('');
    setReviewRequest(null);
  };

  const handleReject = async () => {
    if (!rejectionReason.trim()) { setRejectError('Укажите причину отклонения'); return; }
    if (!rejectDialogId) return;
    try {
      const updated = await rejectRequest(rejectDialogId, rejectionReason.trim());
      setRequests(prev => prev.map(r => r.id === rejectDialogId ? updated : r));
      setRejectDialogId(null);
      setRejectionReason('');
      setRejectError('');
    } catch (err) {
      setRejectError(err instanceof ApiError ? err.message : 'Ошибка отклонения заявки');
    }
  };

  const hasErrors = Object.keys(errors).length > 0;

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box>
      {loadError && <Alert severity="error" sx={{ mb: 2 }}>{loadError}</Alert>}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3 }}>
        <Typography variant="h5">Заявки на операцию</Typography>
        {isCustomer && (
          <Button variant="contained" startIcon={<Add />} onClick={openCreate}>Создать заявку</Button>
        )}
      </Box>

      {isOrganizer && visibleRequests.filter(r => r.status === 'pending').length > 0 && (
        <Alert severity="info" sx={{ mb: 3 }}>
          У вас <strong>{visibleRequests.filter(r => r.status === 'pending').length}</strong> новых заявок на рассмотрении
        </Alert>
      )}

      {visibleRequests.length === 0 ? (
        <Card>
          <CardContent sx={{ textAlign: 'center', py: 6 }}>
            <Description sx={{ fontSize: 48, color: 'text.disabled', mb: 1 }} />
            <Typography color="text.secondary">
              {isCustomer ? 'У вас нет заявок. Нажмите «Создать заявку» для начала.' : 'Входящих заявок нет.'}
            </Typography>
          </CardContent>
        </Card>
      ) : (
        <Stack spacing={2}>
          {visibleRequests.map(req => (
            <Card key={req.id} variant="outlined"
              sx={{ borderColor: req.status === 'rejected' ? 'error.light' : req.status === 'approved' ? 'success.light' : 'divider' }}>
              <CardContent>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <Box sx={{ flex: 1 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 0.5 }}>
                      <Typography variant="h6">{req.name}</Typography>
                      <Chip icon={STATUS_ICONS[req.status] as any} label={STATUS_LABELS[req.status]}
                        color={STATUS_COLORS[req.status]} size="small" />
                    </Box>
                    <Typography variant="body2" color="text.secondary">
                      {isOrganizer ? `Заказчик: @${req.createdBy}` : `Организатор: @${req.organizerLogin}`}
                      {' · '}{new Date(req.createdAt).toLocaleDateString('ru-RU')}
                    </Typography>
                  </Box>

                  <Box sx={{ display: 'flex', gap: 0.5, ml: 1, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {isOrganizer && req.status==='approved' && <Button onClick={async()=>{
                      try {const result=await approveRequest(req.id,req.revision!);onOperationApproved(result.operation.id);}
                      catch(e){alert((e as Error).message);}
                    }}>Открыть операцию</Button>}
                    {isOrganizer && req.status === 'pending' && (
                      <Button size="small" variant="contained" startIcon={<Visibility />}
                        onClick={() => openReview(req)}>
                        Просмотр заявки
                      </Button>
                    )}
                    {isCustomer && (req.status === 'draft' || req.status === 'pending') && (
                      <Button size="small" startIcon={<Edit />} onClick={() => openEdit(req)}>
                        Редактировать
                      </Button>
                    )}
                    {isCustomer && req.status==='pending' && <Button color="error" onClick={async()=>{
                      if(!confirm('Отозвать заявку? Организатор больше не сможет её одобрить.')) return;
                      try { await apiFetch('/api/requests/'+req.id+'/withdraw?revision='+req.revision,{method:'POST'}); }
                      catch(e){alert((e as Error).message);}
                      await reloadRequests();
                    }}>Отозвать</Button>}
                    {isCustomer && req.status==='draft' && (
                      <Button size="small" color="error" startIcon={<Delete />}
                        onClick={async () => {
                          if (!confirm('Удалить заявку?')) return;
                          try {
                            await deleteRequest(req.id);
                            setRequests(prev => prev.filter(r => r.id !== req.id));
                          } catch (err) {
                            alert(err instanceof ApiError ? err.message : 'Ошибка удаления');
                          }
                        }}>
                        Удалить
                      </Button>
                    )}
                    <IconButton size="small" onClick={() => setExpandedId(expandedId === req.id ? null : req.id)}>
                      {expandedId === req.id ? <ExpandLess /> : <ExpandMore />}
                    </IconButton>
                  </Box>
                </Box>

                {req.status === 'rejected' && req.rejectionReason && (
                  <Alert severity="error" sx={{ mt: 1.5 }}>
                    <strong>Причина отклонения:</strong> {req.rejectionReason}
                  </Alert>
                )}

                <Collapse in={expandedId === req.id}>
                  <Divider sx={{ my: 2 }} />
                  <Grid container spacing={2}>
                    <Grid item xs={12} md={6}>
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>Описание</Typography>
                      <Typography variant="body2" sx={{ mb: 1.5 }}>{req.description || '-'}</Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>Цель</Typography>
                      <Typography variant="body2" sx={{ mb: 1.5 }}>{GOALS.find(g => g.value === req.goal)?.label || '-'}</Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>Планируемая дата</Typography>
                      <Typography variant="body2">{req.plannedDate ? new Date(req.plannedDate).toLocaleDateString('ru-RU') : '-'}</Typography>
                    </Grid>
                    <Grid item xs={12} md={6}>
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>Объект воздействия</Typography>
                      <Typography variant="body2">{req.targetFullName || '-'}</Typography>
                      {req.targetBirthDate && <Typography variant="caption" color="text.secondary">{new Date(req.targetBirthDate).toLocaleDateString('ru-RU')}</Typography>}
                      <Typography variant="body2" sx={{ mt: 0.5, mb: 1.5 }}>{req.targetDescription}</Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>Желаемый результат</Typography>
                      <Typography variant="body2" sx={{ mb: 1.5 }}>{req.desiredResult || '-'}</Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>Критерии успеха</Typography>
                      <Typography variant="body2">{req.successCriteria || '-'}</Typography>
                    </Grid>
                  </Grid>
                </Collapse>
              </CardContent>
            </Card>
          ))}
        </Stack>
      )}

      <Dialog open={!!reviewRequest} onClose={() => setReviewRequest(null)} maxWidth="md" fullWidth scroll="paper">
        {reviewRequest && (
          <>
            <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Box>
                {reviewStep === 'review' ? 'Просмотр заявки' : 'Выбор плана'}
                <Chip label={STATUS_LABELS[reviewRequest.status]} color={STATUS_COLORS[reviewRequest.status]}
                  size="small" sx={{ ml: 1.5 }} />
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Chip label="1. Заявка" size="small" color={reviewStep === 'review' ? 'primary' : 'default'} />
                <ArrowForward sx={{ fontSize: 14, color: 'text.disabled' }} />
                <Chip label="2. План" size="small" color={reviewStep === 'participants' ? 'primary' : 'default'} />
              </Box>
            </DialogTitle>

            <DialogContent dividers>
              {reviewStep === 'review' ? (
                <Stack spacing={2.5}>
                  <Paper variant="outlined" sx={{ p: 2 }}>
                    <Typography variant="subtitle2" color="text.secondary" gutterBottom>Общие сведения</Typography>
                    <Typography variant="h6" gutterBottom>{reviewRequest.name}</Typography>
                    <Typography variant="body2" sx={{ mb: 1 }}>{reviewRequest.description}</Typography>
                    <Box sx={{ display: 'flex', gap: 3 }}>
                      <Box>
                        <Typography variant="caption" color="text.secondary">Цель</Typography>
                        <Typography variant="body2">{GOALS.find(g => g.value === reviewRequest.goal)?.label || '-'}</Typography>
                      </Box>
                      <Box>
                        <Typography variant="caption" color="text.secondary">Планируемая дата</Typography>
                        <Typography variant="body2">{reviewRequest.plannedDate ? new Date(reviewRequest.plannedDate).toLocaleDateString('ru-RU') : '-'}</Typography>
                      </Box>
                      <Box>
                        <Typography variant="caption" color="text.secondary">Заказчик</Typography>
                        <Typography variant="body2">@{reviewRequest.createdBy}</Typography>
                      </Box>
                      <Box>
                        <Typography variant="caption" color="text.secondary">Организация</Typography>
                        <Typography variant="body2">{reviewRequest.organization || '-'}</Typography>
                      </Box>
                    </Box>
                  </Paper>

                  <Paper variant="outlined" sx={{ p: 2 }}>
                    <Typography variant="subtitle2" color="text.secondary" gutterBottom>Объект воздействия</Typography>
                    <Typography variant="body1" sx={{ fontWeight: 500 }}>{reviewRequest.targetFullName}</Typography>
                    {reviewRequest.targetBirthDate && (
                      <Typography variant="caption" color="text.secondary">
                        {new Date(reviewRequest.targetBirthDate).toLocaleDateString('ru-RU')}
                      </Typography>
                    )}
                    <Typography variant="body2" sx={{ mt: 1, mb: reviewRequest.targetBehavior ? 1 : 0 }}>
                      {reviewRequest.targetDescription}
                    </Typography>
                    {reviewRequest.targetBehavior && (
                      <>
                        <Typography variant="caption" color="text.secondary">Особенности поведения</Typography>
                        <Typography variant="body2">{reviewRequest.targetBehavior}</Typography>
                      </>
                    )}
                  </Paper>

                  <Paper variant="outlined" sx={{ p: 2 }}>
                    <Typography variant="subtitle2" color="text.secondary" gutterBottom>Ожидаемый результат</Typography>
                    <Typography variant="body2" sx={{ mb: 1.5 }}>{reviewRequest.desiredResult}</Typography>
                    <Typography variant="subtitle2" color="text.secondary" gutterBottom>Критерии успеха</Typography>
                    <Typography variant="body2">{reviewRequest.successCriteria}</Typography>
                  </Paper>
                </Stack>
              ) : (
                <Box>
                  {participantError && <Alert severity="error">{participantError}</Alert>}
                  <TextField select fullWidth label="Начальный план" value={chosen} sx={{mt:2}}
                    onChange={e=>choose(Number(e.target.value))}>
                    <MenuItem value={0}>Пустой план</MenuItem>
                    {choices.map(t=><MenuItem key={t.id} value={t.id}
                      disabled={!!t.plan.goal && t.plan.goal!==reviewRequest.goal}>{t.label} · {t.plan.goal||'Любая цель'}</MenuItem>)}
                  </TextField>
                  {choices.filter(t=>t.id===chosen).map(({plan:p,id})=><Box key={id} sx={{mt:2}}>
                    <Typography>{p.description} · {p.scope}</Typography>
                    <Typography>Ролей - {p.roles.length}. Уровней - {p.levels.length}.</Typography>
                    {p.levels.map((l:any)=><Typography key={l.id}>{l.name} · {l.goal} · Сценариев {l.scenarios.length} · Седаций {l.sedation.length}</Typography>)}
                  </Box>)}
                  <Alert severity="info" sx={{mt:2}}>Команда назначается после создания операции. Шаблоны с другой целью недоступны.</Alert>
                </Box>
              )}
            </DialogContent>

            <DialogActions sx={{ px: 3, py: 2, justifyContent: 'space-between' }}>
              <Button color="error" startIcon={<Cancel />} onClick={openRejectFromReview}>
                Отклонить заявку
              </Button>
              <Box sx={{ display: 'flex', gap: 1 }}>
                {reviewStep === 'participants' && (
                  <Button onClick={() => setReviewStep('review')}>Назад</Button>
                )}
                {reviewStep === 'review' ? (
                  <Button variant="contained" startIcon={<Group />}
                    onClick={() => setReviewStep('participants')}>
                    Выбрать план
                  </Button>
                ) : (
                  <Button variant="contained" color="success" startIcon={<CheckCircle />}
                    disabled={confirming}
                    onClick={handleConfirm}>
                    {confirming ? 'Создание…' : 'Создать операцию'}
                  </Button>
                )}
              </Box>
            </DialogActions>
          </>
        )}
      </Dialog>

      <Dialog open={!!rejectDialogId} onClose={() => setRejectDialogId(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Отклонить заявку</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>Укажите причину отклонения заявки:</Typography>
          <TextField label="Причина отклонения" value={rejectionReason} fullWidth multiline rows={3} required
            onChange={e => { setRejectionReason(e.target.value); setRejectError(''); }}
            error={!!rejectError} helperText={rejectError} autoFocus />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRejectDialogId(null)}>Отмена</Button>
          <Button variant="contained" color="error" onClick={handleReject}>Отклонить</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={formOpen} onClose={() => setFormOpen(false)} maxWidth="md" fullWidth scroll="paper">
        <DialogTitle>{editingRequest ? 'Редактировать заявку' : 'Создать заявку'}</DialogTitle>
        <DialogContent dividers>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
            {hasErrors && (
              <Alert severity="warning" sx={{ mb: 2.5 }}>
                <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>Заполните обязательные поля:</Typography>
                <ul style={{ margin: 0, paddingLeft: 20 }}>
                  {Object.values(errors).map((e, i) => <li key={i}>{e}</li>)}
                </ul>
              </Alert>
            )}

            <Card variant="outlined" sx={{ mb: 2.5 }}>
              <CardContent>
                <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 2 }}>Общие сведения</Typography>
                <Stack spacing={2}>
                  <TextField label="Название операции" disabled={editingRequest?.status==='pending'} value={form.name} required fullWidth
                    onChange={e => f('name', e.target.value)} error={!!errors.name} helperText={errors.name} />
                  <TextField label="Краткое описание" value={form.description} required fullWidth multiline rows={3}
                    onChange={e => f('description', e.target.value)} error={!!errors.description} helperText={errors.description} />
                  <TextField label="Предполагаемая дата проведения" type="date" value={form.plannedDate} required fullWidth
                    onChange={e => f('plannedDate', e.target.value)} error={!!errors.plannedDate} helperText={errors.plannedDate}
                    InputLabelProps={{ shrink: true }} />
                  <TextField label="Организация" disabled={editingRequest?.status==='pending'} value={form.organization} required fullWidth
                    onChange={e => f('organization', e.target.value)} error={!!errors.organization} helperText={errors.organization}
                    placeholder="Название компании заказчика" />
                </Stack>
              </CardContent>
            </Card>

            <Card variant="outlined" sx={{ mb: 2.5 }}>
              <CardContent>
                <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 2 }}>Объект воздействия</Typography>
                <Grid container spacing={2}>
                  <Grid item xs={12} md={6}>
                    <TextField label="ФИО объекта" value={form.targetFullName} required fullWidth
                      onChange={e => f('targetFullName', e.target.value)} error={!!errors.targetFullName} helperText={errors.targetFullName} />
                  </Grid>
                  <Grid item xs={12} md={6}>
                    <TextField label="Дата рождения" type="date" value={form.targetBirthDate} required fullWidth
                      onChange={e => f('targetBirthDate', e.target.value)} error={!!errors.targetBirthDate} helperText={errors.targetBirthDate}
                      InputLabelProps={{ shrink: true }} />
                  </Grid>
                </Grid>
                <Box sx={{ mt: 2 }}>
                  <TextField label="Краткая характеристика" value={form.targetDescription} required fullWidth multiline rows={4}
                    onChange={e => f('targetDescription', e.target.value)} error={!!errors.targetDescription} helperText={errors.targetDescription} />
                </Box>
                <Box sx={{ mt: 2 }}>
                  <TextField label="Известные особенности поведения" value={form.targetBehavior} fullWidth multiline rows={4}
                    onChange={e => f('targetBehavior', e.target.value)} />
                </Box>
              </CardContent>
            </Card>

            <Card variant="outlined" sx={{ mb: 2.5 }}>
              <CardContent>
                <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 2 }}>Цель операции</Typography>
                <FormControl fullWidth required error={!!errors.goal}>
                  <InputLabel>Цель операции</InputLabel>
                  <Select value={form.goal} label="Цель операции" onChange={e => f('goal', e.target.value)}>
                    {GOALS.map(g => <MenuItem key={g.value} value={g.value}>{g.label}</MenuItem>)}
                  </Select>
                  {errors.goal && <Typography variant="caption" color="error" sx={{ mt: 0.5, ml: 1.5 }}>{errors.goal}</Typography>}
                </FormControl>
              </CardContent>
            </Card>

            <Card variant="outlined" sx={{ mb: 2.5 }}>
              <CardContent>
                <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 2 }}>Ожидаемый результат</Typography>
                <Stack spacing={2}>
                  <TextField label="Желаемый результат операции" value={form.desiredResult} required fullWidth multiline rows={3}
                    onChange={e => f('desiredResult', e.target.value)} error={!!errors.desiredResult} helperText={errors.desiredResult} />
                  <TextField label="Критерии успешного выполнения" value={form.successCriteria} required fullWidth multiline rows={3}
                    onChange={e => f('successCriteria', e.target.value)} error={!!errors.successCriteria} helperText={errors.successCriteria} />
                </Stack>
              </CardContent>
            </Card>

            <Card variant="outlined">
              <CardContent>
                <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 2 }}>Организатор</Typography>
                <TextField label="Логин организатора" disabled={editingRequest?.status==='pending'} value={form.organizerLogin} required fullWidth
                  onChange={e => f('organizerLogin', e.target.value)} error={!!errors.organizerLogin} helperText={errors.organizerLogin}
                  placeholder="например: thebo" />
                {organizers.length > 0 && (
                  <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
                    Доступные организаторы: {organizers.map(o => `@${o.login}`).join(', ')}
                  </Typography>
                )}
              </CardContent>
            </Card>
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2, gap: 1 }}>
          {errors._form && editingRequest && <Button onClick={async()=>{await reloadRequests();setFormOpen(false);}}>Загрузить актуальный список</Button>}
          <Button onClick={() => setFormOpen(false)} disabled={saving}>Отмена</Button>
          {editingRequest?.status!=='pending' && <Button variant="outlined" onClick={() => handleSubmit(true)} disabled={saving}>
            {saving ? 'Сохранение…' : 'Сохранить черновик'}
          </Button>}
          <Button variant="contained" onClick={() => handleSubmit(false)} startIcon={<Add />} disabled={saving}>
            {saving ? 'Сохранение…' : editingRequest?.status==='pending'?'Сохранить изменения':'Отправить заявку'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
