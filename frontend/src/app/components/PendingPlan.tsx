import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Button, Card, CardContent, Stack, Typography } from '@mui/material';
import { apiFetch } from '../api/client';
import type { Plan } from './Templates';

export type Section = 'architecture' | 'sedation' | 'scenarios';
type Snapshot = { plan: Plan; version: number };
type WorkflowResponse = { blueprint: { applied: boolean; plan: string; version: number }[] };
const roles: Record<string, string> = {
  architect: 'Архитектор', chemist: 'Химик', impersonator: 'Имперсонатор', extractor: 'Извлекатель',
};

export function pendingPlan({ blueprint }: WorkflowResponse): Snapshot | null {
  const copy = blueprint[0];
  return copy && !copy.applied ? { plan: JSON.parse(copy.plan), version: copy.version } : null;
}

export function BlueprintSection({ plan, version, section }: Snapshot & { section: Section }) {
  const slots = new Map(plan.roles.map((slot, i) => [slot.id, (roles[slot.role] ?? slot.role) + ' №' + (i + 1)]));
  const names = (ids: string[]) => ids.map(id => slots.get(id) ?? 'Роль не назначена').join(', ');
  const levels = plan.levels.filter(l => section === 'architecture' || l[section].length > 0);
  return <Stack spacing={2}>
    <Alert severity="info">
      Шаблон «{plan.name}» · v{version}. До назначения участников показаны роли команды.
      Изменить план можно на этапе планирования.
    </Alert>
    {!levels.length && <Typography color="text.secondary">
      {{architecture:'В шаблоне нет уровней сна.', sedation:'В шаблоне нет настроек седации.',
        scenarios:'В шаблоне нет сценариев.'}[section]}
    </Typography>}
    {levels.map(level => {
      const parent = plan.levels.find(l => l.id === level.parent);
      return <Card variant="outlined" key={level.id} sx={{overflowWrap:'anywhere'}}>
        <CardContent>
          <Typography variant="h6">{level.name}</Typography>
          {section === 'architecture' && <Stack spacing={1}>
            {parent && <Typography color="text.secondary">Родительский уровень - {parent.name}</Typography>}
            {level.description && <Typography>{level.description}</Typography>}
            <Typography>Цель - {level.goal}</Typography>
            <Typography>Роли - {names(level.participants)}</Typography>
            {!!level.events.length && <Typography variant="subtitle1">Ключевые события</Typography>}
            {level.events.map((event, i) => <Stack key={i}>
              <Typography fontWeight={600}>{event.name}</Typography>
              {event.description && <Typography>{event.description}</Typography>}
              <Typography color="text.secondary">{names(event.participants)}</Typography>
            </Stack>)}
          </Stack>}
          {section === 'sedation' && level.sedation.map((item, i) => <Stack key={i} mt={1}>
            <Typography fontWeight={600}>{names([item.participant])}</Typography>
            <Typography>{item.compound} · {item.dosage} мг · {item.durationHours} ч · {item.method}</Typography>
            {item.notes && <Typography color="text.secondary">{item.notes}</Typography>}
          </Stack>)}
          {section === 'scenarios' && level.scenarios.map((item, i) => <Stack key={i} mt={1}>
            <Typography fontWeight={600}>{item.name}</Typography>
            <Typography color="text.secondary">{names(item.participants)}</Typography>
            {item.description && <Typography>{item.description}</Typography>}
            <Typography>Триггер - {item.trigger}</Typography>
            <Typography>Ожидаемый результат - {item.expectedResult}</Typography>
          </Stack>)}
        </CardContent>
      </Card>;
    })}
  </Stack>;
}

// Read the operation's saved version only until its roles have been mapped.
export function PendingPlan({ id, section, children }: { id: string; section: Section; children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>();
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    apiFetch<WorkflowResponse>('/api/workflow/' + id, {signal: controller.signal})
      .then(pendingPlan)
      .then(result => { if (!controller.signal.aborted) setSnapshot(result); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message || 'Не удалось загрузить план'); });
    return () => controller.abort();
  }, [id, attempt]);

  if (error) return <Alert severity="error" action={<Button onClick={() => {
    setError(''); retry(n => n + 1);
  }}>Повторить</Button>}>{error}</Alert>;
  if (snapshot === undefined) return <Typography>Загрузка плана…</Typography>;
  return snapshot ? <BlueprintSection {...snapshot} section={section}/> : <>{children}</>;
}
