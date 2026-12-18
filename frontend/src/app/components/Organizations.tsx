import { useState, useEffect, FormEvent } from 'react';
import { Alert, Button, Card, CardContent, Chip, Dialog, DialogContent, DialogTitle, FormControlLabel,
  Switch, TextField, Stack, Typography, Tabs, Tab, IconButton, Tooltip } from '@mui/material';
import { apiFetch } from '../api/client';
import Visibility from '@mui/icons-material/Visibility';
import { Templates } from './Templates';

const base = '/api/organizations';
const empty = { id: 0, name: '', code: '', description: '', contact: '', email: '', active: true };
type Org = typeof empty;
type Member = { login: string, full_name: string, active: boolean };
type Entry = { id: number, login: string, action: string, created_at: string };

export function Organizations({admin}: {admin: boolean}) {
  const [list, setList] = useState<Org[]>([]);
  const [id, select] = useState(0);
  const [form, edit] = useState<Org|null>(null);
  const [tab, change] = useState('templates');
  const [members, setMembers] = useState<Member[]>([]);
  const [events, setEvents] = useState<Entry[]>([]);
  const [login, setLogin] = useState('');
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, reload] = useState(0);
  const org = list.find(o => o.id === id);
  const path = base + '/' + id;

  useEffect(() => {
    let current = true;
    apiFetch<Org[]>(base).then(rows => { if (current) setList(rows); })
      .catch(e => { if (current) fail(e.message); });
    return () => { current = false; };
  }, [refresh]);

  useEffect(() => {
    let current = true;
    setMembers([]); setEvents([]); setLogin('');
    if (admin && id && tab !== 'templates') {
      apiFetch<any[]>(path + '/' + tab).then(rows => {
        if (current) (tab === 'members' ? setMembers : setEvents)(rows);
      }).catch(e => { if (current) fail(e.message); });
    }
    return () => { current = false; };
  }, [id, tab, admin, refresh]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusy(true); fail('');
    try {
      const key = await apiFetch<number>(form.id ? path : base,
        {method: form.id ? 'PUT' : 'POST', body: JSON.stringify(form)});
      setList(old => [...old.filter(o => o.id !== key), {...form, id: key}]);
      select(form.id ? key : 0); edit(null); reload(r => r+1);
    } catch (e) { fail((e as Error).message); }
    finally { setBusy(false); }
  }

  async function membership(user: string, active: boolean) {
    if (!window.confirm(active ? 'Назначить ' + user + ' организатором? Глобальная роль изменится.'
      : 'Отозвать членство ' + user + '? Его операции сохранятся.')) return;
    setBusy(true); fail('');
    try {
      await apiFetch(path + '/members', {method:'PUT', body: JSON.stringify({login:user,active})});
      reload(r => r+1);
    } catch (e) { fail((e as Error).message); }
    finally { setBusy(false); }
  }

  return <Stack spacing={2} sx={{mt:3}}>
    {error && !form && <Alert severity="error">{error}</Alert>}
    {!org ? <>
      <Typography variant="h5">{admin ? 'Мои организации' : 'Организации с доступом к шаблонам'}</Typography>
      {admin && <Button variant="contained" sx={{alignSelf:'start'}} onClick={() => edit(empty)}>Создать организацию</Button>}
      {!list.length && <Typography color="text.secondary">Пока нет доступных организаций</Typography>}
      {list.map(o => <Card key={o.id} variant="outlined">
        <CardContent sx={{'&:last-child': {pb: 2}}}>
          <Stack direction="row" spacing={2} alignItems="center">
            <Stack spacing={0.5} sx={{flex: 1, minWidth: 0, overflowWrap: 'anywhere'}}>
              <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap="wrap">
                <Typography variant="h6" component="h3">{o.name}</Typography>
                {admin && <Chip size="small" color={o.active ? 'success' : 'default'}
                  label={o.active ? 'Активна' : 'Неактивна'}/>}
              </Stack>
              {admin && <Typography variant="body2" color="text.secondary">
                {[o.code, o.contact, o.email].filter(Boolean).join(' · ')}
              </Typography>}
            </Stack>
            <Tooltip title={admin ? 'Просмотреть организацию' : 'Просмотреть шаблоны'}>
              <IconButton color="primary" aria-label={(admin ? 'Просмотреть организацию ' : 'Просмотреть шаблоны ') + o.name}
                onClick={() => {select(o.id); change('templates'); fail('');}}>
                <Visibility/>
              </IconButton>
            </Tooltip>
          </Stack>
        </CardContent>
      </Card>)}
    </> : <>
      <Button sx={{alignSelf:'start'}} onClick={() => {select(0); fail(''); reload(r=>r+1);}}>← Все организации</Button>
      <Typography variant="h5">{org.name}</Typography>
      {admin && <>
        <Typography>{org.code} · {org.active ? 'Активна' : 'Неактивна'} · {org.contact} · {org.email}</Typography>
        <Typography>{org.description}</Typography>
        <Button sx={{alignSelf:'start'}} onClick={() => edit(org)}>Настройки организации</Button>
        <Tabs value={tab} variant="scrollable" onChange={(_,v) => {change(v);fail('');}}>
          <Tab value="templates" label="Шаблоны"/><Tab value="members" label="Организаторы"/><Tab value="events" label="Журнал"/>
        </Tabs>
      </>}
      {tab === 'templates' && <Templates key={id} path={path+'/templates'} admin={admin}/>}
      {tab === 'members' && <>
        <Stack direction="row" spacing={1}>
          <TextField size="small" label="Логин" value={login} onChange={e => setLogin(e.target.value)}/>
          <Button disabled={busy || !login.trim()} onClick={() => membership(login.trim(),true)}>Добавить организатора</Button>
        </Stack>
        {members.map(m => <Stack key={m.login} direction="row" alignItems="center" spacing={2}>
          <Typography>{m.full_name} ({m.login})</Typography>
          <Chip label={m.active ? 'Действует' : 'Отозвано'}/>
          <Button disabled={busy} onClick={() => membership(m.login,!m.active)}>{m.active ? 'Отозвать' : 'Вернуть'}</Button>
        </Stack>)}
      </>}
      {tab === 'events' && events.map(e => <Typography key={e.id}>
        {new Date(e.created_at).toLocaleString('ru')} · {e.login} · {e.action}
      </Typography>)}
    </>}
    <Dialog open={!!form} fullWidth onClose={() => !busy && edit(null)}>
      <DialogTitle>{form?.id ? 'Настройки организации' : 'Новая организация'}</DialogTitle>
      {form && <DialogContent><Stack component="form" onSubmit={submit} spacing={2} sx={{pt:1}}>
        {error && <Alert severity="error">{error}</Alert>}
        {(['name','code','description','contact','email'] as const).map((key,i) =>
          <TextField key={key} label={['Название','Идентификатор','Описание','Контакт','Email для уведомлений'][i]}
            value={form[key]} required={key!=='description'} type={key==='email'?'email':'text'}
            inputProps={{maxLength:[150,50,4000,200,254][i],pattern:key==='code'?'[a-zA-Z0-9_\\-]+':undefined}}
            helperText={key==='code'?'Латиница, цифры, дефис и подчёркивание':undefined}
            onChange={e=>edit({...form,[key]:e.target.value})}/>)}
        <FormControlLabel label="Активна" control={<Switch checked={form.active} onChange={(_,v)=>edit({...form,active:v})}/>}/>
        {form.id !== 0 && <Typography>Опубликованные шаблоны доступны всем организаторам активной организации.</Typography>}
        <Button type="submit" disabled={busy} variant="contained">{form.id?'Сохранить':'Создать'}</Button>
        <Button disabled={busy} onClick={()=>{edit(null);fail('');}}>Отмена</Button>
      </Stack></DialogContent>}
    </Dialog>
  </Stack>;
}
