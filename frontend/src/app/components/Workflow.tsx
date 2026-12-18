import {useEffect,useState} from 'react';
import {Alert,Box,Button,Card,CardContent,Chip,Divider,MenuItem,Stack,TextField,Typography} from '@mui/material';
import {apiFetch} from '../api/client';

const root='/api/workflow/';
const roleNames:Record<string,string>={architect:'Архитектор',chemist:'Химик',impersonator:'Имперсонатор',extractor:'Извлекатель'};
const statusNames:Record<string,string>={completed:'Завершена',emergency:'Аварийно завершена',paused:'Пауза',running:'Выполнение'};
const time=(v:string)=>v?new Date(v).toLocaleString('ru'):'Нет данных';
const clock=(s:number)=>Number.isFinite(s)?[Math.floor(Math.max(0,s)/3600),Math.floor(Math.max(0,s)/60)%60,Math.floor(Math.max(0,s))%60].map(n=>String(n).padStart(2,'0')).join(':'):'-';
const titles:Record<string,string>={
  name:'Название',status:'Статус',goal:'Цель',finished_at:'Завершение',success_criteria:'Критерии успеха',
  assessment:'Оценка',conclusion:'Заключение',outcome:'Итог',launched_at:'Запуск',team:'Команда',levels:'Уровни сна',
  sedation:'Седация',scenarios:'Сценарии',events:'Хронология',notes:'Комментарии',risks:'Риски',versions:'История плана',
  description:'Описание',login:'Логин',role:'Роль',details:'Подробности',action:'Событие',created_at:'Время',
  desired_result:'Ожидаемый результат',customer_login:'Заказчик',planned_date:'Плановая дата',procedures_at:'Подтверждение химика',
  participants:'Участники',plan:'План',archived_at:'Архивирование',snapshot:'Предыдущий план',measurements:'Показания'
};
function format(obj:any):string {
  if(obj==null)return 'Нет данных';
  if(typeof obj!=='object')return String(obj);
  return Object.entries(obj).map(([k,v])=>{
    const value=['plan','snapshot','measurements'].includes(k)&&typeof v==='string'?JSON.parse(v):v;
    return (titles[k]||k)+' - '+format(value).replaceAll('\n','\n  ');
  }).join('\n');
}
function Report({row}:{row:any}){
  const summary=JSON.parse(row.summary);
  const title=summary.name+' · v'+row.version+' · '+time(row.approved_at)+(row.login?' · '+row.login:'');
  const body=title+'\n\n'+format(summary)+(row.internal?'\n\n'+format(JSON.parse(row.internal)):'');
  return <details><summary>{title}</summary>
    <Button onClick={()=>{
      const pre=document.createElement('pre');pre.textContent=body;pre.style.whiteSpace='pre-wrap';
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob(['<!doctype html><meta charset="utf-8">'+pre.outerHTML],{type:'text/html'}));
      link.download='report-v'+row.version+'.html';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    }}>Выгрузить HTML</Button><Box sx={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{body}</Box>
  </details>;
}
export function Records({reports,refresh}:{reports:boolean,refresh:()=>void}){
  const [list,set]=useState<any[]>([]),[query,filter]=useState(''),[error,fail]=useState(''),[card,open]=useState<any>(null);
  useEffect(()=>{apiFetch<any[]>(root+(reports?'reports':'archive')).then(set).catch(e=>fail(e.message));},[reports]);
  const rows=list.filter(r=>[r.name,r.team,r.customer_login,statusNames[r.status],r.finished_at,time(r.finished_at),r.archived_at]
    .join(' ').toLowerCase().includes(query.toLowerCase().trim()));
  return <Stack spacing={2} mt={2}>
    <TextField label="Название, дата, статус, заказчик или участник" value={query} onChange={e=>filter(e.target.value)}/>
    {error&&<Alert severity="error">{error}</Alert>}
    {!rows.length&&<Typography>Нет совпадений</Typography>}
    {rows.map(r=><Card variant="outlined" key={r.id+'-'+r.version}><CardContent>
      {reports?<Report row={r}/>:<>
        <Typography variant="h6">{r.name} · {statusNames[r.status]}</Typography>
        <Typography>{time(r.finished_at)} · {r.customer_login} · {r.team}</Typography>
        <Button onClick={()=>apiFetch(root+r.id).then(open).catch(e=>fail(e.message))}>Просмотреть</Button>
        {r.owner&&<Button onClick={async()=>{
          if(!confirm('Вернуть операцию в список завершённых? Статус останется прежним.'))return;
          try{await apiFetch(root+r.id+'/restore',{method:'POST',body:'{}'});set(list.filter(x=>x.id!==r.id));refresh();}
          catch(e){fail((e as Error).message);}
        }}>Восстановить</Button>}
        {card?.archived_at===r.archived_at && card?.name===r.name && <>
          <Typography>Для повторного использования плана создайте новую операцию по шаблону.</Typography>
          {card.reports.map((v:any)=><Report key={v.version} row={v}/>)}
          <Box sx={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{format({...card,reports:undefined,blueprint:undefined})}</Box>
          <Button onClick={()=>open(null)}>Закрыть</Button>
        </>}
      </>}
    </CardContent></Card>)}
  </Stack>;
}

export function Workflow({id,user,refresh,onRevise}:{id:string,user:string,refresh:()=>void,onRevise?:()=>void}){
  const url=root+id;
  const [data,set]=useState<any>(),[live,tick]=useState<any>(),[error,fail]=useState(''),[info,show]=useState('');
  const [rev,bump]=useState(0),[busy,wait]=useState(false),[slots,map]=useState<Record<string,number>>({});
  const [delay,lag]=useState('0'),[comment,note]=useState('');
  const [conclusion,conclude]=useState(''),[assessment,assess]=useState(''),[preview,review]=useState(false);
  const [stale,flag]=useState(false);
  useEffect(()=>{let on=true;apiFetch<any>(url).then(r=>{if(on)set(r);}).catch(e=>fail(e.message));return()=>{on=false;};},[url,rev]);
  const active=['running','paused'].includes(data?.status),done=['completed','emergency'].includes(data?.status);
  const monitor=data?.owner||['architect','chemist'].includes(data?.role);
  useEffect(()=>{
    if(!monitor || !['planning','ready','launch','running','paused'].includes(data?.status)){tick(undefined);return;}
    let on=true,loading=false;
    const poll=async()=>{
      if(loading)return;loading=true;
      try{const r=await apiFetch<any>(url+'/monitor',{signal:AbortSignal.timeout(2500)});if(on){tick(r);flag(false);if(r.status!==data.status){refresh();bump(n=>n+1);}}}
      catch{if(on)flag(true);}finally{loading=false;}
    };
    poll();const timer=setInterval(poll,1000);return()=>{on=false;clearInterval(timer);};
  },[monitor,data?.status,url,rev]);
  async function run(action:string,extra:Record<string,unknown>={},question?:string){
    if(question&&!confirm(question))return;
    wait(true);fail('');show('');
    try{
      const result=await apiFetch<{message:string}>(url+'/'+action,{method:'POST',body:JSON.stringify({comment,...extra})});
      show(result.message);note('');review(false);bump(n=>n+1);refresh();
    }catch(e){fail((e as Error).message);}finally{wait(false);}
  }
  if(!data)return <Alert severity={error?'error':'info'}>{error||'Загрузка операции…'}</Alert>;
  const plan=JSON.parse(data.plan),bp=data.blueprint[0],source=bp&&JSON.parse(bp.plan);
  const inputs=<TextField fullWidth multiline label="Причина, комментарий или итог" value={comment} onChange={e=>note(e.target.value)}/>;
  return <Stack spacing={2} sx={{mt:2}}>
    <Stack direction="row" spacing={2} alignItems="center">
      <Typography variant="h6">{done?'Итоги и отчёты':active?'Мониторинг':'Управление планом'}</Typography>
      <Button onClick={()=>{bump(n=>n+1);refresh();}}>Обновить</Button>
    </Stack>
    {error&&<Alert severity="error">{error}</Alert>}{info&&<Alert severity="info">{info}</Alert>}
    {source&&<Card variant="outlined"><CardContent><Stack spacing={1}>
      <Typography>Шаблон «{source.name}» · v{bp.version} · {source.levels.length} ур.</Typography>
      {data.owner&&!bp.applied&&<>
        {source.roles.map((s:any,i:number)=><TextField key={s.id} select label={roleNames[s.role]+' №'+(i+1)}
          value={slots[s.id]||''} onChange={e=>map({...slots,[s.id]:Number(e.target.value)})}>
          {(plan.team||[]).filter((p:any)=>p.role===s.role).map((p:any)=><MenuItem key={p.id} value={p.id}>{p.name} · {p.login}</MenuItem>)}
        </TextField>)}
        <Button disabled={busy} onClick={()=>run('assign',{slots},'Применить назначения к копии плана?')}>Сопоставить роли команды</Button>
      </>}
    </Stack></CardContent></Card>}
    {data.owner && onRevise && <Button disabled={busy} onClick={onRevise}>Вернуть на доработку</Button>}
    {data.versions.map((v:any)=>{
      const before=JSON.parse(v.snapshot);
      const diff=Object.keys(before).filter(k=>JSON.stringify(before[k])!==JSON.stringify(plan[k]));
      return <details key={v.id}><summary>{time(v.created_at)} · {v.login} · {v.reason} · Изменено: {diff.map(k=>titles[k]).join(', ')||'-'}</summary>
        {diff.map(k=><Box key={k} sx={{whiteSpace:'pre-wrap'}}>Было - {format(before[k])}{'\n'}Стало - {format(plan[k])}</Box>)}
      </details>;
    })}
    {stale&&<Alert severity="error">Обновление недоступно. Последние показания устарели.</Alert>}
    {live&&<>
      <Typography>Эмулятор PASIV · {live.pasiv_online?'на связи':'нет связи'} · последняя связь {time(live.last_signal)}</Typography>
      <Typography variant="h5">{clock(live.elapsed)} / {clock(live.duration)}</Typography>
      <Typography>Резерв {live.reserve} с · допустимое отклонение {live.tolerance} с</Typography>
      {live.levels.map((l:any)=><Card key={l.id} variant="outlined"><CardContent>
        <Typography variant="subtitle1">{l.name} · глубина {l.depth} · {l.team}</Typography>
        <Typography>Таймер {clock(l.clock)} · кик {clock(l.kick)} · локально {clock(l.localKick)} · отклонение {l.offset} с</Typography>
        {(l.offset>live.tolerance||l.longest-l.duration>live.tolerance)&&<Alert severity="warning">Риск рассинхронизации уровня</Alert>}
        {l.duration&&live.elapsed+live.reserve>=l.duration&&<Alert severity="warning">Риск пробуждения{l.depth>1?' и попадания в лимб':''}</Alert>}
      </CardContent></Card>)}
      {live.connections.map((p:any,i:number)=><Typography key={i}>
        {p.login} · {roleNames[p.role]} · {p.name||'-'} · {live.pasiv_online?(p.connection_status||'ожидание')+' / '+(p.channel_status||'-'):'канал недоступен'}
        {p.duration?' · остаток седации '+clock(p.duration-live.elapsed):''}
      </Typography>)}
      {(active||data.status==='launch')&&(data.owner||data.role==='chemist')&&
        <Stack direction="row" spacing={1}>
          <TextField type="number" label="Задержка, с" size="small" value={delay} onChange={e=>lag(e.target.value)}/>
          <Button disabled={busy} onClick={()=>run('signal',{online:true,delay:Number(delay)})}>{live.pasiv_online?'Подать сигнал':'Восстановить связь с PASIV'}</Button>
          <Button disabled={busy||!live.pasiv_online} onClick={()=>run('signal',{online:false,delay:0})}>Имитировать потерю связи</Button>
        </Stack>}
    </>}
    {data.owner&&data.status==='launch'&&<Button onClick={()=>run('cancel-launch',{},'Отменить подготовку к запуску?')}>Отменить запуск</Button>}
    {(active||done)&&inputs}
    {(live?.incidents||data.risks).map((r:any)=><Card variant="outlined" key={r.id}><CardContent>
      <Typography>№{r.id} · {r.source} · {time(r.opened_at)}</Typography>
      <Chip color={r.state==='closed'?'success':'error'} label={r.state==='closed'?'Закрыто':'Критический риск · '+r.state}/>
      {active&&r.pasiv_loss&&r.state!=='closed'&&live&&!stale&&(
        <Alert severity={live.pasiv_online?'info':'warning'}>
          {live.pasiv_online
            ? 'Связь с PASIV восстановлена. Ответственный может указать комментарий и нажать «Устранено».'
            : 'Связь с PASIV отсутствует. Организатор или химик должен восстановить её в панели эмулятора.'}
        </Alert>
      )}
      <Typography>Ответственный - {r.responsible||'не назначен'}</Typography>
      <details><summary>Показания</summary>{format(JSON.parse(r.measurements))}</details>
      {r.state!=='closed'&&data.owner&&data.responders.map((p:any)=>
        <Button key={p.id} disabled={busy} onClick={()=>run('assign-risk',{incident:r.id,responsible:p.id})}>Назначить {p.login}</Button>)}
      {r.state!=='closed'&&r.responsible===user&&<>
        <Button disabled={busy||!comment.trim()||(active&&r.pasiv_loss&&(stale||!live?.pasiv_online))} onClick={()=>run('decision',{incident:r.id,decision:'closed'})}>Устранено</Button>
        <Button disabled={busy||!comment.trim()} onClick={()=>run('decision',{incident:r.id,decision:'persists'})}>Риск сохраняется</Button>
      </>}
    </CardContent></Card>)}
    {active&&<>
      <Typography>{live?.procedures_at?'Химик подтвердил завершение · '+time(live.procedures_at):'Ожидается подтверждение химика'}</Typography>
      {data.role==='chemist'&&<Button disabled={busy} onClick={()=>run('confirm',{},'Процедуры седации и PASIV завершены?')}>Подтвердить завершение процедур</Button>}
      {data.owner&&<Stack direction="row" spacing={1}>
        <Button disabled={busy||!comment.trim()} onClick={()=>run(data.status==='paused'?'resume':'pause')}>{data.status==='paused'?'Возобновить':'Приостановить'}</Button>
        <Button variant="contained" disabled={busy||!comment.trim()||data.status!=='running'} onClick={()=>run('finish',{},'Завершить операцию с указанным итогом?')}>Завершить</Button>
        <Button color="error" variant="outlined" disabled={busy||!comment.trim()} onClick={()=>run('emergency',{},'Подтвердить аварийную остановку PASIV? Причина - '+comment)}>Аварийно завершить</Button>
      </Stack>}
    </>}
    {done&&<>
      <Typography>{data.outcome} · {time(data.finished_at)}</Typography>
      <Button disabled={busy||!comment.trim()} onClick={()=>run('note')}>Сохранить комментарий к отчёту</Button>
      <Divider/>
      {data.reports.map((r:any)=><Report key={r.version} row={r}/>)}
      {data.owner&&<>
        <TextField label="Заключение для заказчика" value={conclusion} onChange={e=>{conclude(e.target.value);review(false);}}/>
        <TextField label="Оценка критериев успеха для заказчика" value={assessment} onChange={e=>{assess(e.target.value);review(false);}}/>
        <Button disabled={!assessment.trim()||!conclusion.trim()} onClick={()=>review(true)}>Предпросмотр новой редакции</Button>
        {preview&&<>
          <Box sx={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{format({name:data.name,goal:data.goal,success_criteria:data.success_criteria,conclusion,assessment,plan,events:data.events,risks:data.risks,notes:data.notes})}</Box>
          <Button disabled={busy} onClick={()=>run('report',{conclusion,assessment},'Утвердить редакцию и уведомить заказчика?')}>Утвердить отчёт</Button>
        </>}
      </>}
    </>}
  </Stack>;
}
