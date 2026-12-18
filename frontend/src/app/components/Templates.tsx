import { useState, useEffect } from 'react';
import { Alert, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Tabs, Tab, FormControlLabel,
  MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { apiFetch } from '../api/client';

const labels: Record<string,string> = {
  architect:'Архитектор', chemist:'Химик', impersonator:'Имперсонатор', extractor:'Извлекатель'
};
const goals = { inception:'Внедрение', extraction:'Извлечение', research:'Исследование', training:'Тренировка' };
type Slot = { id:string, role:string };
type Event = { name:string, description:string, participants:string[] };
type Scenario = Event & { trigger:string, expectedResult:string };
type Sedation = { participant:string, compound:string, method:string, dosage:number|null, durationHours:number|null, notes:string };
type Level = Event & { id:string, goal:string, parent:string, events:Event[], scenarios:Scenario[], sedation:Sedation[] };
export type Plan = { name:string, description:string, goal:string, scope:string, roles:Slot[], levels:Level[] };
type Row = { id:number, plan:string, revision:number, editing:boolean, published:number|null, archived:boolean };
type Version = { version:number, published_at:string, plan:string };
const blank:Plan = { name:'', description:'', goal:'', scope:'', roles:[], levels:[] };
const event = ():Event => ({name:'',description:'',participants:[]});

export function Templates({path,admin}:{path:string,admin:boolean}) {
  const [rows,setRows] = useState<Row[]>([]);
  const [row,select] = useState<Row|null>(null);
  const [plan,setPlan] = useState<Plan|null>(null);
  const [historyId,showHistory] = useState<number|null>(null);
  const [history,versions] = useState<Version[]>([]);
  const [preview,view] = useState(false);
  const [error,fail] = useState('');
  const [busy,wait] = useState(false);
  const [refresh,reload] = useState(0);
  useEffect(()=>{
    let live=true;
    apiFetch<Row[]>(path).then(data=>{if(live)setRows(data);})
      .catch(e=>{if(live)fail(e.message);});
    return ()=>{live=false;};
  },[path,refresh]);

  async function run(r:Row|null,action:string) {
    if(action==='archive' && !confirm('Переместить шаблон в архив и закрыть доступ организаторам?')) return;
    wait(true); fail('');
    try {
      if(action==='history' && r) {
        versions(await apiFetch<Version[]>(path+'/'+r.id+'/history'));
        select(r); showHistory(r.id);
      } else {
        const url=r ? path+'/'+r.id+'/'+action+'?revision='+r.revision : path;
        await apiFetch(url,{method:'POST',body:action==='save'?JSON.stringify(plan):undefined});
        setPlan(null); showHistory(null); versions([]); reload(n=>n+1);
      }
    } catch(e) {fail((e as Error).message);}
    finally {wait(false);}
  }
  function open(r:Row|null,read:boolean) {
    select(r); showHistory(null); view(read); fail(''); versions([]);
    setPlan(r?JSON.parse(r.plan):structuredClone(blank));
  }
  return <Stack spacing={2}>
    {error && !plan && <Alert severity="error">{error}</Alert>}
    <Stack direction="row" spacing={2}>
      {admin && <Button variant="contained" disabled={busy} onClick={()=>open(null,false)}>Создать шаблон</Button>}
      <Button disabled={busy} onClick={()=>{fail('');reload(n=>n+1);}}>Обновить</Button>
    </Stack>
    {!rows.length && <Typography>Нет доступных шаблонов</Typography>}
    {rows.map(r=><Paper variant="outlined" sx={{p:2}} key={r.id}>
      <Typography variant="h6">{JSON.parse(r.plan).name || 'Без названия'}</Typography>
      <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} alignItems="center">
        {r.archived ? <Chip label="Архивирован"/> : <>
          {r.published && <Chip color="success" label={'Опубликован · v'+r.published}/>}
          {r.editing && <Chip label="Черновик"/>}
        </>}
        <Button disabled={busy} onClick={()=>open(r,!admin||r.archived)}>{admin&&!r.archived?'Редактировать':'Просмотреть'}</Button>
        {admin && <>
          {r.editing && !r.archived && <Button disabled={busy} onClick={()=>run(r,'publish')}>Опубликовать</Button>}
          {r.published && <Button disabled={busy} onClick={()=>run(r,'unpublish')}>Снять с публикации</Button>}
          {!r.archived && <Button disabled={busy} onClick={()=>run(r,'archive')}>Архивировать</Button>}
          <Button disabled={busy} onClick={()=>run(r,'history')}>История версий</Button>
        </>}
      </Stack>
      {historyId===r.id && history.map(v=><Button key={v.version} onClick={()=>{
        view(true); setPlan(JSON.parse(v.plan));
      }}>v{v.version} · {new Date(v.published_at).toLocaleString('ru')}</Button>)}
      {historyId===r.id && !history.length && !plan && <Typography>Нет опубликованных версий</Typography>}
    </Paper>)}
    <Dialog fullWidth maxWidth="md" open={!!plan} onClose={()=>{if(!busy)setPlan(null);}}>
      <DialogTitle>{preview?'Просмотр шаблона':'Черновик шаблона'}</DialogTitle>
      {plan && <PlanEditor value={plan} update={setPlan} read={preview||busy}/>}
      {error && <Alert severity="error">{error}</Alert>}
      <DialogActions sx={{px:3, py:2}}>
        {!preview && <Button variant="contained" disabled={busy} onClick={()=>run(row,'save')}>Сохранить черновик</Button>}
        <Button disabled={busy} onClick={()=>{setPlan(null);fail('');}}>Закрыть</Button>
      </DialogActions>
    </Dialog>
  </Stack>;
}

const sections = ['Описание', 'Команда', 'Архитектура', 'Седация', 'Сценарии'] as const;
type Section = typeof sections[number];

function PlanEditor({value,update,read}:{value:Plan,update:(p:Plan)=>void,read:boolean}) {
  const [section, setSection] = useState<Section>('Описание');
  const [selectedId, selectLevel] = useState(value.levels[0]?.id ?? '');
  const index = Math.max(0, value.levels.findIndex(l => l.id === selectedId));
  const current = value.levels[index];

  function change(fn:(p:Plan)=>void) {
    const next=structuredClone(value);
    fn(next); update(next);
  }
  function field(label:string,v:string,write:(p:Plan,s:string)=>void,options?:Record<string,string>) {
    return <TextField size="small" fullWidth disabled={read} label={label} value={v??''} select={!!options}
      onChange={e=>change(p=>write(p,e.target.value))}>
      {options && [<MenuItem key="" value="">Не задано</MenuItem>,...Object.entries(options).map(([k,t])=>
        <MenuItem key={k} value={k}>{t}</MenuItem>)]}
    </TextField>;
  }
  const slots=Object.fromEntries(value.roles.map((s,i)=>[s.id,labels[s.role]+' №'+(i+1)]));
  function roles(ids:string[],selected:string[],set:(p:Plan,v:string[])=>void) {
    return <div>{ids.map(id=><FormControlLabel key={id} label={slots[id]} control={
      <Checkbox disabled={read} checked={selected.includes(id)} onChange={(_,on)=>
        change(p=>set(p,on?[...selected,id]:selected.filter(s=>s!==id)))}/>
    }/>)}</div>;
  }
  function addLevel() {
    const id = crypto.randomUUID();
    change(p=>p.levels.push({...event(),id,goal:'',parent:'',events:[],sedation:[],scenarios:[]}));
    selectLevel(id);
  }

  function levelPanel(l:Level,i:number) {
    const level=(p:Plan)=>p.levels[i];
    const available=Object.fromEntries(l.participants.map(id=>[id,slots[id]]));
    const key=section==='Архитектура'?'events':'scenarios';
    return <Stack spacing={2} key={l.id}>
      {section==='Архитектура' && <>
        {field('Название уровня',l.name,(p,v)=>level(p).name=v)}
        {field('Цель уровня',l.goal,(p,v)=>level(p).goal=v)}
        {field('Описание уровня',l.description,(p,v)=>level(p).description=v)}
        {field('Родительский уровень',l.parent,(p,v)=>level(p).parent=v,
          Object.fromEntries(value.levels.filter(x=>x.id!==l.id).map(x=>[x.id,x.name||'Без названия'])))}
        <Typography>Роли на уровне</Typography>
        {!value.roles.length && <Typography color="text.secondary">
          {read?'Роли не указаны':'Добавьте роли на вкладке «Команда».'}
        </Typography>}
        {roles(Object.keys(slots),l.participants,(p,v)=>{
          const used=[...l.events,...l.scenarios].flatMap(e=>e.participants).concat(l.sedation.map(s=>s.participant));
          if(used.some(id=>id&&!v.includes(id))) return alert('Сначала уберите роль из настроек уровня');
          level(p).participants=v;
        })}
      </>}
      {section!=='Архитектура' && !l.participants.length && !read &&
        <Alert severity="info">Назначьте роли на этом уровне во вкладке «Архитектура».</Alert>}
      {section==='Седация' ? <>
        {!l.sedation.length && <Typography color="text.secondary">Седация для этого уровня не задана.</Typography>}
        {l.sedation.map((s,j)=>{
          const item=(p:Plan)=>level(p).sedation[j];
          return <Stack key={j} spacing={1}>
            {field('Роль для седации',s.participant,(p,v)=>item(p).participant=v,available)}
            {field('Состав',s.compound,(p,v)=>item(p).compound=v)}
            {(['dosage','durationHours'] as const).map(k=><TextField key={k} disabled={read} size="small" type="number"
              label={k==='dosage'?'Дозировка':'Длительность, ч'} value={s[k]??''}
              onChange={e=>change(p=>item(p)[k]=e.target.value===''?null:Number(e.target.value))}/>)}
            {field('Способ введения',s.method,(p,v)=>item(p).method=v)}
            {field('Примечание',s.notes,(p,v)=>item(p).notes=v)}
            {!read && <Button onClick={()=>change(p=>level(p).sedation.splice(j,1))}>Удалить седацию</Button>}
          </Stack>;
        })}
        {!read && <Button variant="outlined" onClick={()=>change(p=>level(p).sedation.push({
          participant:'',compound:'',method:'',notes:'',dosage:null,durationHours:null
        }))}>Добавить седацию</Button>}
      </> : <>
        {read && !l[key].length && <Typography color="text.secondary">
          {key==='events'?'Ключевые события не заданы.':'Сценарии для этого уровня не заданы.'}
        </Typography>}
          {(l[key] as (Event|Scenario)[]).map((e,j)=><Stack key={j} spacing={1}>
            {field(key==='events'?'Ключевое событие':'Сценарий',e.name,(p,v)=>level(p)[key][j].name=v)}
            {field('Описание',e.description,(p,v)=>level(p)[key][j].description=v)}
            {'trigger' in e && <>
              {field('Триггер',e.trigger,(p,v)=>level(p).scenarios[j].trigger=v)}
              {field('Ожидаемый результат',e.expectedResult,(p,v)=>level(p).scenarios[j].expectedResult=v)}
            </>}
            {roles(l.participants,e.participants,(p,v)=>level(p)[key][j].participants=v)}
            {!read && <Button onClick={()=>change(p=>level(p)[key].splice(j,1))}>{key==='events'?'Удалить событие':'Удалить сценарий'}</Button>}
          </Stack>)}
          {!read && <Button onClick={()=>change(p=>key==='events'?level(p).events.push(event()):
            level(p).scenarios.push({...event(),trigger:'',expectedResult:''}))}>
            {key==='events'?'+ Ключевое событие':'+ Сценарий'}</Button>}
        {!read && key==='events' && <Button color="error" onClick={()=>{
          if(value.levels.some(x=>x.parent===l.id)) return alert('Сначала переназначьте дочерние уровни');
          if(!confirm('Удалить уровень со всеми настройками?')) return;
          selectLevel(value.levels[i+1]?.id ?? value.levels[i-1]?.id ?? '');
          change(p=>p.levels.splice(i,1));
        }}>Удалить уровень</Button>}
      </>}
    </Stack>;
  }

  return <>
    <Tabs value={section} onChange={(_,next)=>setSection(next)} aria-label="Разделы шаблона"
      variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile sx={{px:{sm:2}, flexShrink:0}}>
      {sections.map(name=><Tab key={name} value={name} label={name} id={'template-tab-'+name}
        aria-controls="template-panel"/>)}
    </Tabs>
    <DialogContent dividers key={section} role="tabpanel" id="template-panel" aria-labelledby={'template-tab-'+section}>
      <Stack spacing={2} sx={{py:1}}>
        {section==='Описание' ? <>
          {field('Название',value.name,(p,v)=>p.name=v)}
          <TextField label="Описание" multiline minRows={3} disabled={read} value={value.description}
            onChange={e=>change(p=>p.description=e.target.value)}/>
          {field('Тип операции',value.goal,(p,v)=>p.goal=v,goals)}
          {field('Область применения',value.scope,(p,v)=>p.scope=v)}
        </> : section==='Команда' ? <>
          {!value.roles.length && <Typography color="text.secondary">Команда пока не задана.</Typography>}
          <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1}>
            {value.roles.map((s,i)=><Chip key={s.id} label={slots[s.id]} onDelete={read?undefined:()=>{
              if(value.levels.some(l=>l.participants.includes(s.id))) return alert('Сначала снимите роль с уровней');
              change(p=>p.roles.splice(i,1));
            }}/>)}
          </Stack>
          {!read && <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1}>
            {Object.entries(labels).map(([role,label])=><Button variant="outlined" key={role}
              onClick={()=>change(p=>p.roles.push({id:crypto.randomUUID(),role}))}>+ {label}</Button>)}
          </Stack>}
        </> : <>
          <Stack direction={{xs:'column',sm:'row'}} spacing={2}>
            {current && <TextField select size="small" fullWidth label="Уровень сна" value={current.id}
              onChange={e=>selectLevel(e.target.value)}>
              {value.levels.map((l,i)=><MenuItem key={l.id} value={l.id}>
                {i+1}. {l.name || 'Без названия'}
              </MenuItem>)}
            </TextField>}
            {!read && section==='Архитектура' &&
              <Button variant="outlined" sx={{flexShrink:0}} onClick={addLevel}>Добавить уровень</Button>}
          </Stack>
          {current ? levelPanel(current,index) : <Alert severity="info">
            {read || section==='Архитектура' ? 'Уровни сна не заданы.' : 'Сначала добавьте уровень сна на вкладке «Архитектура».'}
          </Alert>}
        </>}
      </Stack>
    </DialogContent>
  </>;
}
