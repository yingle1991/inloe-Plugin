import React from 'react';

import {
  approveAgentTask,
  cancelAgentTask,
  createAgentTask,
  fetchAgentProjects,
  fetchAgentTaskThinking,
  fetchCapabilities,
  getAgentTask,
  type AgentApproval,
  type AgentProject,
  type AgentTaskDetail,
  type AgentTaskEvent,
  type AgentTaskLiveSnapshot,
  type CapabilityCatalog,
  type DigitalEmployeeCapability,
  type ThinkingEntry,
} from '../api';
import { useInloeSession } from '../settings';
import { InloeMark } from './Brand';
import { QuickTaskRunner } from './QuickTaskRunner';

const GROUPS: Array<{
  key: DigitalEmployeeCapability['family'];
  title: string;
  hint: string;
}> = [
  { key: 'app-workshop', title: '应用工坊', hint: '通用域，通过对话创建并部署应用' },
  { key: 'solution', title: '行业方案', hint: '通用域，无需绑定项目' },
  { key: 'standard', title: '标准数字员工', hint: '招采项目任务' },
  { key: 'bbmg', title: 'BBMG 标书审查', hint: '招采项目任务' },
];

const TERMINAL_STATES = new Set([
  'COMPLETED',
  'FAILED',
  'CANCELLED',
  'TIMEOUT',
]);
const MAX_POLL_MS = 5 * 60 * 1000;
const POLL_INTERVAL_MS = 2500;
const MAX_SSE_FAILURES = 3;
const MAX_EVENTS_SHOWN = 20;
const MAX_REASON_LENGTH = 2000;

const STATE_LABELS: Record<string, string> = {
  CREATED: '已创建',
  AUTHORIZED: '已授权',
  QUEUED: '排队中',
  RUNNING: '执行中',
  WAITING_APPROVAL: '等待审批',
  COMPLETED: '已完成',
  FAILED: '失败',
  CANCELLED: '已取消',
  TIMEOUT: '已超时',
};

const EVENT_LABELS: Record<string, string> = {
  TASK_CREATED: '任务已创建',
  TASK_STATE_CHANGED: '状态变更',
  AGENT_THINKING: '思考过程',
  TOOL_CALL_STARTED: '调用工具',
  TOOL_CALL_COMPLETED: '工具执行完成',
  APPROVAL_REQUIRED: '等待审批',
  APPROVAL_RESOLVED: '审批完成',
  RESULT_READY: '结果就绪',
  TASK_COMPLETED: '任务完成',
  TASK_FAILED: '任务失败',
  TASK_CANCELLED: '任务已取消',
  TASK_TIMEOUT: '任务超时',
};

const REFRESH_EVENT_TYPES = new Set([
  'APPROVAL_REQUIRED',
  'APPROVAL_RESOLVED',
  'RESULT_READY',
]);

type LiveStatus = 'idle' | 'connecting' | 'live' | 'fallback' | 'done';

interface ThinkingView {
  open: boolean;
  loading: boolean;
  text?: string;
  error?: string;
}

function isGeneralProfile(profile: DigitalEmployeeCapability): boolean {
  return (
    profile.family === 'solution' ||
    profile.family === 'app-workshop' ||
    profile.domain === 'general' ||
    profile.agentProfile.startsWith('sol-') ||
    profile.agentProfile === 'inloe-app-builder'
  );
}

function stateLabel(state: string): string {
  return STATE_LABELS[state] ?? state;
}

function stateClass(state: string): string {
  if (state === 'COMPLETED') return 'ok';
  if (state === 'FAILED' || state === 'TIMEOUT') return 'error';
  if (state === 'CANCELLED') return 'muted';
  return 'active';
}

function summaryOf(profile: DigitalEmployeeCapability): string {
  if (profile.description) return profile.description;
  if (profile.family === 'solution' || profile.family === 'app-workshop') {
    return [profile.industry, profile.role]
      .filter((part): part is string => Boolean(part))
      .join(' · ');
  }
  if (profile.demoQuestions?.[0]) return `示例：${profile.demoQuestions[0]}`;
  return `工具：${profile.toolAllowlist.join(', ') || '—'}`;
}

function newRequestId(): string {
  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 12);
  return `inloe-${Date.now().toString(36)}-${suffix}`;
}

function formatResult(result: unknown): string {
  if (typeof result === 'string') return result;
  try {
    return JSON.stringify(result, null, 2);
  } catch {
    return String(result);
  }
}

function formatTime(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function errorText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function eventLabel(event: AgentTaskEvent): string {
  if (event.label?.trim()) return event.label.trim();
  if (event.type && EVENT_LABELS[event.type]) return EVENT_LABELS[event.type];
  return '任务进展';
}

function eventDetail(event: AgentTaskEvent): string {
  return event.detail?.trim() ?? '';
}

function projectOptionLabel(project: AgentProject): string {
  const head = project.name?.trim() || project.projectId;
  const extras = [project.projectId, project.code?.trim(), project.stageLabel?.trim()]
    .filter((item): item is string => Boolean(item) && item !== head);
  return [head, ...extras].join(' · ');
}

function parseSnapshot(raw: string): AgentTaskLiveSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as AgentTaskLiveSnapshot;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.taskId !== 'string' || !parsed.taskId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface AgentsPanelProps {
  initialProfile?: string;
  onlyProfile?: string;
  title?: string;
  subtitle?: string;
  prefill?: { text: string; token: number };
  onTaskTerminal?: (task: AgentTaskDetail) => void;
  headerExtra?: React.ReactNode;
}

export function AgentsPanel({
  initialProfile,
  onlyProfile,
  title,
  subtitle,
  prefill,
  onTaskTerminal,
  headerExtra,
}: AgentsPanelProps = {}) {
  const { session } = useInloeSession();
  const [catalog, setCatalog] = React.useState<CapabilityCatalog | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [catalogError, setCatalogError] = React.useState('');
  const [view, setView] = React.useState<'quick' | 'catalog'>('quick');
  const [selectedId, setSelectedId] = React.useState('');
  const [requirements, setRequirements] = React.useState('');
  const [projectId, setProjectId] = React.useState('');
  const [manualProject, setManualProject] = React.useState(false);
  const [projects, setProjects] = React.useState<AgentProject[]>([]);
  const [projectsLoading, setProjectsLoading] = React.useState(false);
  const [projectsError, setProjectsError] = React.useState('');
  const [approvalRequired, setApprovalRequired] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState('');
  const [task, setTask] = React.useState<AgentTaskDetail | null>(null);
  const [taskError, setTaskError] = React.useState('');
  const [canceling, setCanceling] = React.useState(false);
  const [live, setLive] = React.useState<AgentTaskLiveSnapshot | null>(null);
  const [liveStatus, setLiveStatus] = React.useState<LiveStatus>('idle');
  const [approvalReasons, setApprovalReasons] = React.useState<
    Record<string, string>
  >({});
  const [approving, setApproving] = React.useState<string | null>(null);
  const [approvalError, setApprovalError] = React.useState('');
  const [approvalNotice, setApprovalNotice] = React.useState('');
  const [thinking, setThinking] = React.useState<
    Record<string, ThinkingView>
  >({});
  const [lookupId, setLookupId] = React.useState('');
  const [lookupError, setLookupError] = React.useState('');
  const [opening, setOpening] = React.useState(false);

  const projectTouched = React.useRef(false);
  const taskIdRef = React.useRef<string | undefined>(undefined);
  taskIdRef.current = task?.taskId;

  const selected =
    catalog?.profiles.find((item) => item.agentProfile === selectedId) ?? null;
  const visibleProfiles = catalog
    ? catalog.profiles.filter(
        (item) => !onlyProfile || item.agentProfile === onlyProfile
      )
    : [];
  const general = selected ? isGeneralProfile(selected) : false;
  const forcedApproval = selected
    ? selected.family === 'app-workshop' ||
      selected.agentProfile === 'inloe-app-builder'
    : false;
  const taskId = task?.taskId;
  const terminal = task ? TERMINAL_STATES.has(task.state) : false;

  const load = React.useCallback(() => {
    setLoading(true);
    setCatalogError('');
    fetchCapabilities()
      .then((next) => setCatalog(next))
      .catch((reason: unknown) => setCatalogError(errorText(reason)))
      .finally(() => setLoading(false));
  }, []);

  const loadProjects = React.useCallback(() => {
    setProjectsLoading(true);
    setProjectsError('');
    fetchAgentProjects()
      .then((next) => setProjects(Array.isArray(next.items) ? next.items : []))
      .catch((reason: unknown) => setProjectsError(errorText(reason)))
      .finally(() => setProjectsLoading(false));
  }, []);

  React.useEffect(() => {
    load();
    loadProjects();
  }, [load, loadProjects]);

  React.useEffect(() => {
    if (!catalog) return;
    if (
      selectedId &&
      catalog.profiles.some((item) => item.agentProfile === selectedId)
    ) {
      return;
    }
    const preferred = initialProfile || onlyProfile || '';
    if (
      preferred &&
      catalog.profiles.some((item) => item.agentProfile === preferred)
    ) {
      setSelectedId(preferred);
    }
  }, [catalog, initialProfile, onlyProfile, selectedId]);

  const lastPrefill = React.useRef(0);
  React.useEffect(() => {
    if (!prefill || prefill.token === lastPrefill.current) return;
    lastPrefill.current = prefill.token;
    setRequirements(prefill.text);
    setFormError('');
  }, [prefill]);

  const notifiedTask = React.useRef('');
  React.useEffect(() => {
    if (!task || !TERMINAL_STATES.has(task.state)) return;
    if (notifiedTask.current === task.taskId) return;
    notifiedTask.current = task.taskId;
    onTaskTerminal?.(task);
  }, [task, onTaskTerminal]);

  React.useEffect(() => {
    if (projectTouched.current) return;
    if (!session?.projectId) return;
    setProjectId((previous) => previous || session.projectId || '');
  }, [session?.projectId]);

  const refreshTask = React.useCallback(
    async (id?: string): Promise<AgentTaskDetail | null> => {
      const target = id ?? taskIdRef.current;
      if (!target) return null;
      try {
        const detail = await getAgentTask(target);
        setTaskError('');
        setTask((previous) =>
          previous && previous.taskId === detail.taskId ? detail : previous
        );
        return detail;
      } catch (reason) {
        setTaskError(errorText(reason));
        return null;
      }
    },
    []
  );

  React.useEffect(() => {
    if (!taskId) {
      setLive(null);
      setLiveStatus('idle');
      return;
    }
    setLive(null);
    if (terminal) {
      setLiveStatus('done');
      return;
    }
    if (typeof EventSource === 'undefined') {
      setLiveStatus('fallback');
      return;
    }
    let closed = false;
    let failures = 0;
    let refreshKey = '';
    setLiveStatus('connecting');
    const source = new EventSource(
      `/api/inloe/agents/tasks/stream?taskId=${encodeURIComponent(taskId)}`
    );

    const requestRefresh = (key: string) => {
      if (key === refreshKey) return;
      refreshKey = key;
      void refreshTask(taskId);
    };

    source.onopen = () => {
      if (closed) return;
      failures = 0;
      setLiveStatus('live');
    };

    source.addEventListener('update', (raw) => {
      if (closed) return;
      const snapshot = parseSnapshot((raw as MessageEvent<string>).data);
      if (!snapshot || snapshot.taskId !== taskId) return;
      failures = 0;
      setLive(snapshot);
      setLiveStatus(
        TERMINAL_STATES.has(snapshot.state) ? 'done' : 'live'
      );
      setTask((previous) =>
        previous && previous.taskId === taskId
          ? {
              ...previous,
              state: snapshot.state || previous.state,
              toolCallCount:
                snapshot.toolCallCount ?? previous.toolCallCount,
              errorCode:
                snapshot.errorCode !== undefined
                  ? snapshot.errorCode
                  : previous.errorCode,
            }
          : previous
      );
      const events = Array.isArray(snapshot.events) ? snapshot.events : [];
      const latest = events[0];
      const needsRefresh =
        TERMINAL_STATES.has(snapshot.state) ||
        snapshot.state === 'WAITING_APPROVAL' ||
        snapshot.resultAvailable === true ||
        (latest?.type !== undefined && REFRESH_EVENT_TYPES.has(latest.type));
      if (needsRefresh) {
        requestRefresh(
          `${snapshot.state}|${snapshot.lastEventSeq ?? ''}|${events.length}|${
            snapshot.resultAvailable ? 1 : 0
          }`
        );
      }
      if (TERMINAL_STATES.has(snapshot.state)) source.close();
    });

    source.addEventListener('done', () => {
      if (closed) return;
      setLiveStatus('done');
      source.close();
      void refreshTask(taskId);
    });

    source.onerror = () => {
      if (closed) return;
      failures += 1;
      if (failures >= MAX_SSE_FAILURES || source.readyState === 2) {
        source.close();
        setLiveStatus('fallback');
      }
    };

    return () => {
      closed = true;
      source.close();
    };
  }, [taskId, terminal, refreshTask]);

  React.useEffect(() => {
    if (!taskId || terminal || liveStatus !== 'fallback') return;
    let stopped = false;
    let timer: number | undefined;
    const started = Date.now();

    const poll = async () => {
      if (stopped) return;
      if (Date.now() - started > MAX_POLL_MS) {
        setTaskError('任务状态查询超时，请稍后重新查询');
        return;
      }
      const detail = await refreshTask(taskId);
      if (stopped) return;
      if (detail && TERMINAL_STATES.has(detail.state)) {
        setLiveStatus('done');
        return;
      }
      timer = window.setTimeout(() => void poll(), POLL_INTERVAL_MS);
    };

    timer = window.setTimeout(() => void poll(), 500);
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [taskId, terminal, liveStatus, refreshTask]);

  const choose = (profile: DigitalEmployeeCapability) => {
    setSelectedId(profile.agentProfile);
    setFormError('');
  };

  const submit = async () => {
    if (!selected) return;
    const text = requirements.trim();
    if (!text) {
      setFormError('请输入问题或任务要求');
      return;
    }
    const pid = projectId.trim();
    if (!general && !pid) {
      setFormError('请选择或填写招采项目编号');
      return;
    }
    if (!general && pid.length > 26) {
      setFormError('项目编号不能超过 26 个字符');
      return;
    }
    setSubmitting(true);
    setFormError('');
    setTaskError('');
    setApprovalError('');
    setApprovalNotice('');
    setApprovalReasons({});
    setThinking({});
    setLive(null);
    setLiveStatus('connecting');
    setTask(null);
    try {
      const created = await createAgentTask({
        agentProfile: selected.agentProfile,
        requirements: text,
        ...(general ? {} : { projectId: pid }),
        clientRequestId: newRequestId(),
        approvalRequired: forcedApproval ? true : approvalRequired,
      });
      setTask({
        taskId: created.taskId,
        state: created.state || 'QUEUED',
        agentProfile: selected.agentProfile,
        projectId: general ? null : pid,
      });
      void refreshTask(created.taskId);
    } catch (reason) {
      setFormError(errorText(reason));
      setLiveStatus('idle');
    } finally {
      setSubmitting(false);
    }
  };

  const cancel = async () => {
    if (!task?.taskId || canceling) return;
    setCanceling(true);
    setTaskError('');
    try {
      await cancelAgentTask(task.taskId);
      const detail = await getAgentTask(task.taskId);
      setTask(detail);
    } catch (reason) {
      setTaskError(errorText(reason));
    } finally {
      setCanceling(false);
    }
  };

  const openTask = async () => {
    const id = lookupId.trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
      setLookupError('任务编号格式无效');
      return;
    }
    setOpening(true);
    setLookupError('');
    try {
      const detail = await getAgentTask(id);
      setTask(detail);
      setTaskError('');
      setFormError('');
      setApprovalError('');
      setApprovalNotice('');
      setApprovalReasons({});
      setThinking({});
      setLive(null);
      setLiveStatus(TERMINAL_STATES.has(detail.state) ? 'done' : 'connecting');
    } catch (reason) {
      setLookupError(errorText(reason));
    } finally {
      setOpening(false);
    }
  };

  const decide = async (
    approvalId: string,
    decision: 'approve' | 'reject'
  ) => {
    if (!task?.taskId || approving) return;
    const reasonText = (approvalReasons[approvalId] ?? '').trim();
    setApproving(approvalId);
    setApprovalError('');
    setApprovalNotice('');
    try {
      await approveAgentTask({
        taskId: task.taskId,
        approvalId,
        decision,
        ...(reasonText ? { reason: reasonText } : {}),
      });
      setApprovalReasons((previous) => {
        const next = { ...previous };
        delete next[approvalId];
        return next;
      });
      setApprovalNotice(
        decision === 'approve'
          ? '已通过审批，任务将继续执行。'
          : '已拒绝审批，任务将按拒绝流程处理。'
      );
      await refreshTask(task.taskId);
    } catch (reason) {
      setApprovalError(errorText(reason));
    } finally {
      setApproving(null);
    }
  };

  const toggleThinking = (key: string, event: AgentTaskEvent) => {
    if (!task?.taskId) return;
    const existing = thinking[key];
    if (existing?.open) {
      setThinking((previous) => ({
        ...previous,
        [key]: { ...existing, open: false },
      }));
      return;
    }
    if (existing?.text !== undefined || existing?.error) {
      setThinking((previous) => ({
        ...previous,
        [key]: { ...existing, open: true },
      }));
      return;
    }
    if (existing?.loading) return;
    setThinking((previous) => ({
      ...previous,
      [key]: { open: true, loading: true },
    }));
    fetchAgentTaskThinking(task.taskId)
      .then((response) => {
        const entries: ThinkingEntry[] = Array.isArray(response.entries)
          ? response.entries
          : [];
        const hasTurn = event.turn !== undefined;
        const hasStep = event.step !== undefined;
        let matched: ThinkingEntry | undefined;
        if (hasTurn || hasStep) {
          matched = entries.find(
            (entry) =>
              String(entry.turn ?? '') === String(event.turn ?? '') &&
              String(entry.step ?? '') === String(event.step ?? '')
          );
          if (!matched && hasTurn) {
            matched = entries.find(
              (entry) => String(entry.turn ?? '') === String(event.turn ?? '')
            );
          }
        }
        if (!matched && entries.length) matched = entries[entries.length - 1];
        const text = matched?.text?.trim();
        setThinking((previous) => ({
          ...previous,
          [key]: {
            open: true,
            loading: false,
            text: text || '暂无对应的思考记录。',
          },
        }));
      })
      .catch((reason: unknown) => {
        setThinking((previous) => ({
          ...previous,
          [key]: {
            open: true,
            loading: false,
            error: errorText(reason),
          },
        }));
      });
  };

  const inProjectList = projects.some(
    (project) => project.projectId === projectId
  );
  const selectedProject =
    projects.find((project) => project.projectId === projectId) ?? null;
  const selectValue = manualProject
    ? '__manual__'
    : inProjectList
      ? projectId
      : projectId
        ? '__current__'
        : '';

  const displayEvents: AgentTaskEvent[] =
    live?.events && live.events.length
      ? live.events.slice(0, MAX_EVENTS_SHOWN)
      : [...(task?.events ?? [])].reverse().slice(0, MAX_EVENTS_SHOWN);
  const totalEvents = Math.max(
    live?.events?.length ?? 0,
    task?.events?.length ?? 0
  );
  const latestEvent = displayEvents[0];

  const pendingApprovals = (task?.approvals ?? []).filter(
    (approval) => !approval.resolved
  );
  const resolvedApprovals = (task?.approvals ?? []).filter(
    (approval) => approval.resolved
  );
  const canApprove =
    session?.role === 'APPROVER' || session?.role === 'ADMIN';
  const canCancel =
    !session || session.role === 'ADMIN' || session.role === 'SUBMITTER';

  const activityTitle = terminal
    ? stateLabel(task?.state ?? '')
    : task?.state === 'WAITING_APPROVAL'
      ? '等待人工审批'
      : live?.lastEventLabel ||
        latestEvent?.label ||
        (task?.state === 'QUEUED' ? '任务已进入队列' : '正在准备任务');

  const activityDetail = terminal
    ? task?.state === 'COMPLETED'
      ? '任务已完成，可查看下方执行结果。'
      : task?.state === 'FAILED'
        ? '任务执行失败，请查看错误信息。'
        : task?.state === 'CANCELLED'
          ? '任务已取消。'
          : '任务执行超时，请稍后重试。'
    : task?.state === 'WAITING_APPROVAL'
      ? '任务已暂停，等待审批人处理。'
      : live?.lastEventDetail ||
        latestEvent?.detail ||
        (task?.state === 'QUEUED'
          ? '正在等待调度执行，进展会自动更新。'
          : '正在等待任务上报最新进展…');

  const liveStatusText = terminal
    ? '任务已结束'
    : liveStatus === 'live'
      ? '实时进度已连接'
      : liveStatus === 'connecting'
        ? '正在连接实时进度…'
        : liveStatus === 'fallback'
          ? '实时进度不可用，已改为定时刷新'
          : '等待任务开始';

  return (
    <section className="inloe-panel">
      <div className="inloe-panel-inner inloe-agents-inner">
        <div className="inloe-panel-heading">
          <InloeMark size={30} />
          <div>
            <h1>{title ?? 'AI 员工'}</h1>
            <p>
              {subtitle ??
                '选择数字员工，在插件内直接创建任务、查看实时进度并处理审批。'}
            </p>
          </div>
        </div>

        {headerExtra}

        <div className="inloe-agents-toolbar">
          <span className="inloe-agents-note">
            {catalog
              ? `${onlyProfile ? '应用工坊工程师' : `共 ${catalog.profiles.length} 个数字员工`} · 能力目录来源 ${catalog.gatewayUrl ?? '—'}`
              : '正在加载数字员工目录…'}
          </span>
          <div className="inloe-agents-toolbar-actions">
            {onlyProfile ? null : (
              <div className="inloe-agents-view-switch" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'quick'}
                  className={view === 'quick' ? 'active' : ''}
                  onClick={() => setView('quick')}
                >
                  快捷任务
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'catalog'}
                  className={view === 'catalog' ? 'active' : ''}
                  onClick={() => setView('catalog')}
                >
                  能力目录
                </button>
              </div>
            )}
            <button type="button" onClick={load} disabled={loading}>
              {loading ? '刷新中…' : '刷新目录'}
            </button>
          </div>
        </div>

        {catalogError ? (
          <div className="inloe-agents-error">{catalogError}</div>
        ) : null}
        {!catalog && !catalogError ? (
          <p className="inloe-agents-note">正在加载数字员工能力…</p>
        ) : null}
        {catalog && !catalog.configured ? (
          <div className="inloe-agents-empty">
            未接入数字员工能力目录：请先登录 Inloe 账号，或为 DSH 配置 INLOE_DSH_GATEWAY_URL。
          </div>
        ) : null}

        {catalog?.configured && (onlyProfile || view === 'quick') ? (
          <QuickTaskRunner
            profiles={visibleProfiles}
            loading={loading}
            catalogError={catalogError}
            initialProfile={initialProfile || onlyProfile}
            onlyProfile={onlyProfile}
            onTaskTerminal={onTaskTerminal}
          />
        ) : null}

        {catalog?.configured && !onlyProfile && view === 'catalog' ? (
          <div
            className={`inloe-agents-layout${onlyProfile ? ' inloe-agents-single' : ''}`}
          >
            {onlyProfile ? null : (
              <div className="inloe-agents-directory">
                {visibleProfiles.length === 0 ? (
                  <div className="inloe-agents-empty">网关未注册数字员工</div>
                ) : null}
                {GROUPS.map((group) => {
                  const items = visibleProfiles.filter(
                    (item) => item.family === group.key
                  );
                if (items.length === 0) return null;
                return (
                  <section className="inloe-agents-group" key={group.key}>
                    <div className="inloe-agents-group-head">
                      <h2>{group.title}</h2>
                      <span>
                        {items.length} 个 · {group.hint}
                      </span>
                    </div>
                    <div className="inloe-agents-cards">
                      {items.map((profile) => {
                        const active = profile.agentProfile === selectedId;
                        const itemGeneral = isGeneralProfile(profile);
                        return (
                          <button
                            type="button"
                            key={profile.agentProfile}
                            className={`inloe-agents-card${active ? ' selected' : ''}`}
                            aria-pressed={active}
                            onClick={() => choose(profile)}
                          >
                            <span className="inloe-agents-card-head">
                              <span className="inloe-agents-card-title">
                                {profile.label ?? profile.agentProfile}
                              </span>
                              <span className="inloe-agents-badge">
                                {itemGeneral ? '通用任务' : '项目任务'}
                              </span>
                            </span>
                            <span className="inloe-agents-mono">
                              {profile.agentProfile}
                            </span>
                            <span className="inloe-agents-card-desc">
                              {summaryOf(profile)}
                            </span>
                            <span className="inloe-agents-card-meta">
                              {profile.industry ? (
                                <span>{profile.industry}</span>
                              ) : null}
                              {profile.skills?.length ? (
                                <span>Skills {profile.skills.length} 个</span>
                              ) : null}
                              {profile.knowledgeBase?.knowledgebaseIds.length ? (
                                <span>
                                  知识库{' '}
                                  {
                                    profile.knowledgeBase.knowledgebaseIds
                                      .length
                                  }{' '}
                                  个
                                </span>
                              ) : null}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
              </div>
            )}

            <aside className="inloe-agents-side">
              {selected ? (
                <div className="inloe-agents-composer">
                  <div className="inloe-agents-composer-head">
                    <div>
                      <h2>{selected.label ?? selected.agentProfile}</h2>
                      <span className="inloe-agents-mono">
                        {selected.agentProfile}
                      </span>
                    </div>
                    <span className="inloe-agents-badge">
                      {general ? '通用任务' : '招采项目'}
                    </span>
                  </div>

                  {selected.description ? (
                    <p className="inloe-agents-desc">{selected.description}</p>
                  ) : null}

                  {general ? (
                    <p className="inloe-agents-hint">
                      通用域任务不绑定招采项目，直接输入问题即可。
                    </p>
                  ) : (
                    <div className="inloe-agents-field">
                      <div className="inloe-agents-field-head">
                        <span>招采项目</span>
                        <span className="inloe-agents-field-tools">
                          <button
                            type="button"
                            onClick={() => {
                              projectTouched.current = true;
                              setManualProject((previous) => !previous);
                              setFormError('');
                            }}
                          >
                            {manualProject ? '从列表选择' : '手动输入'}
                          </button>
                          <button
                            type="button"
                            onClick={loadProjects}
                            disabled={projectsLoading}
                          >
                            {projectsLoading ? '加载中…' : '刷新项目'}
                          </button>
                        </span>
                      </div>
                      {manualProject ? (
                        <input
                          value={projectId}
                          onChange={(event) => {
                            projectTouched.current = true;
                            setProjectId(event.target.value);
                            setFormError('');
                          }}
                          placeholder="例如 project_001"
                          maxLength={26}
                        />
                      ) : (
                        <select
                          value={selectValue}
                          onChange={(event) => {
                            const value = event.target.value;
                            if (value === '__manual__') {
                              projectTouched.current = true;
                              setManualProject(true);
                              return;
                            }
                            if (value === '__current__') return;
                            projectTouched.current = true;
                            setProjectId(value);
                            setFormError('');
                          }}
                        >
                          <option value="">
                            {projectsLoading ? '正在加载项目…' : '请选择招采项目'}
                          </option>
                          {projectId && !inProjectList ? (
                            <option value="__current__">
                              当前默认项目 · {projectId}
                            </option>
                          ) : null}
                          {projects.map((project) => (
                            <option
                              key={project.projectId}
                              value={project.projectId}
                            >
                              {projectOptionLabel(project)}
                            </option>
                          ))}
                        </select>
                      )}
                      {projectsError ? (
                        <div className="inloe-agents-error">
                          <span>项目列表加载失败：{projectsError}</span>
                        </div>
                      ) : null}
                      {!manualProject &&
                      !projectsLoading &&
                      !projectsError &&
                      projects.length === 0 ? (
                        <small>
                          未查询到可访问的招采项目，可切换为手动输入项目编号。
                        </small>
                      ) : null}
                      {selectedProject ? (
                        <div className="inloe-agents-project-meta">
                          {selectedProject.name ? (
                            <span>{selectedProject.name}</span>
                          ) : null}
                          {selectedProject.code ? (
                            <span>编号 {selectedProject.code}</span>
                          ) : null}
                          {selectedProject.buyer ? (
                            <span>采购方 {selectedProject.buyer}</span>
                          ) : null}
                          {selectedProject.stageLabel ? (
                            <span>{selectedProject.stageLabel}</span>
                          ) : null}
                          {typeof selectedProject.documentCount === 'number' ? (
                            <span>文件 {selectedProject.documentCount}</span>
                          ) : null}
                          {typeof selectedProject.clauseCount === 'number' ? (
                            <span>条款 {selectedProject.clauseCount}</span>
                          ) : null}
                          {typeof selectedProject.findingCount === 'number' ? (
                            <span>风险 {selectedProject.findingCount}</span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  )}

                  {selected.demoQuestions?.length ? (
                    <div className="inloe-agents-demos">
                      <span>示例问题</span>
                      <div>
                        {selected.demoQuestions.map((question, index) => (
                          <button
                            type="button"
                            key={`${index}-${question}`}
                            onClick={() => {
                              setRequirements(question);
                              setFormError('');
                            }}
                          >
                            {question}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <label className="inloe-agents-field">
                    <span>问题或任务要求</span>
                    <textarea
                      value={requirements}
                      onChange={(event) => setRequirements(event.target.value)}
                      placeholder="输入要让该数字员工处理的内容…"
                      rows={5}
                      maxLength={20000}
                    />
                    <small>{requirements.length} / 20000</small>
                  </label>

                  <label className="inloe-agents-check">
                    <input
                      type="checkbox"
                      checked={forcedApproval ? true : approvalRequired}
                      disabled={forcedApproval}
                      onChange={(event) =>
                        setApprovalRequired(event.target.checked)
                      }
                    />
                    <span>
                      执行前需要人工审批
                      <small>
                        {forcedApproval
                          ? '应用工坊的部署、权限变更、删除等操作会暂停并等待你确认。'
                          : '任务在敏感操作前暂停，由审批人确认后再继续。'}
                      </small>
                    </span>
                  </label>

                  {formError ? (
                    <div className="inloe-agents-error">{formError}</div>
                  ) : null}

                  <button
                    type="button"
                    className="inloe-agents-primary"
                    onClick={submit}
                    disabled={submitting || !requirements.trim()}
                  >
                    {submitting ? '创建中…' : '创建任务'}
                  </button>
                </div>
              ) : (
                <div className="inloe-agents-empty">
                  从左侧目录选择数字员工，填写任务描述后即可创建任务。
                </div>
              )}

              <div className="inloe-agents-open-wrap">
                <form
                  className="inloe-agents-open"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void openTask();
                  }}
                >
                  <input
                    value={lookupId}
                    onChange={(event) => {
                      setLookupId(event.target.value);
                      setLookupError('');
                    }}
                    placeholder="输入任务编号，打开已有任务"
                    maxLength={64}
                  />
                  <button type="submit" disabled={opening || !lookupId.trim()}>
                    {opening ? '打开中…' : '打开任务'}
                  </button>
                </form>
                {lookupError ? (
                  <div className="inloe-agents-error">{lookupError}</div>
                ) : null}
              </div>

              {task ? (
                <div className="inloe-agents-task">
                  <div className="inloe-agents-task-head">
                    <div>
                      <span className="inloe-agents-task-label">当前任务</span>
                      <span className="inloe-agents-mono">{task.taskId}</span>
                    </div>
                    <span
                      className={`inloe-agents-state ${stateClass(task.state)}`}
                    >
                      {stateLabel(task.state)}
                    </span>
                  </div>

                  {task.projectId ? (
                    <span className="inloe-agents-mono">
                      项目 {task.projectId}
                    </span>
                  ) : null}

                  <div className="inloe-agents-activity">
                    <div className="inloe-agents-activity-title">
                      {activityTitle}
                    </div>
                    <div className="inloe-agents-activity-detail">
                      {activityDetail}
                    </div>
                    <div className="inloe-agents-activity-meta">
                      <span>{liveStatusText}</span>
                      {typeof task.toolCallCount === 'number' ? (
                        <span>已调用工具 {task.toolCallCount} 次</span>
                      ) : null}
                    </div>
                  </div>

                  <div className="inloe-agents-task-actions">
                    {!terminal ? (
                      canCancel ? (
                        <button
                          type="button"
                          onClick={cancel}
                          disabled={canceling}
                        >
                          {canceling ? '取消中…' : '取消任务'}
                        </button>
                      ) : null
                    ) : (
                      <button
                        type="button"
                        onClick={() => void refreshTask(task.taskId)}
                      >
                        刷新结果
                      </button>
                    )}
                    <small>
                      {terminal ? '任务已结束' : '进展实时推送到此面板'}
                    </small>
                  </div>
                  {taskError ? (
                    <div className="inloe-agents-error">{taskError}</div>
                  ) : null}
                  {task.errorCode ? (
                    <div className="inloe-agents-error">
                      错误码：{task.errorCode}
                    </div>
                  ) : null}

                  {pendingApprovals.length > 0 ||
                  resolvedApprovals.length > 0 ||
                  task.approvalsAvailable === false ||
                  task.state === 'WAITING_APPROVAL' ? (
                    <div className="inloe-agents-approvals">
                      <span className="inloe-agents-section-title">
                        审批事项
                      </span>
                      {pendingApprovals.length === 0 &&
                      resolvedApprovals.length === 0 &&
                      task.approvalsAvailable === false ? (
                        <p className="inloe-agents-hint">
                          网关暂不可用，待审批明细暂不可查。
                        </p>
                      ) : null}
                      {pendingApprovals.length === 0 &&
                      resolvedApprovals.length === 0 &&
                      task.approvalsAvailable !== false ? (
                        <p className="inloe-agents-hint">
                          正在等待审批信息同步…
                        </p>
                      ) : null}
                      {pendingApprovals.map((approval) => (
                        <PendingApproval
                          key={approval.approvalId}
                          approval={approval}
                          canApprove={canApprove}
                          reason={approvalReasons[approval.approvalId] ?? ''}
                          busy={approving === approval.approvalId}
                          anyBusy={approving !== null}
                          onReason={(value) =>
                            setApprovalReasons((previous) => ({
                              ...previous,
                              [approval.approvalId]: value,
                            }))
                          }
                          onDecide={decide}
                        />
                      ))}
                      {approvalError ? (
                        <div className="inloe-agents-error">
                          {approvalError}
                        </div>
                      ) : null}
                      {approvalNotice ? (
                        <div className="inloe-agents-notice">
                          {approvalNotice}
                        </div>
                      ) : null}
                      {resolvedApprovals.map((approval) => (
                        <ResolvedApproval
                          key={approval.approvalId}
                          approval={approval}
                        />
                      ))}
                    </div>
                  ) : null}

                  {task.result !== undefined && task.result !== null ? (
                    <div className="inloe-agents-result">
                      <span className="inloe-agents-task-label">执行结果</span>
                      <pre className="inloe-agents-json">
                        {formatResult(task.result)}
                      </pre>
                    </div>
                  ) : null}
                  {terminal &&
                  task.state === 'COMPLETED' &&
                  (task.result === undefined || task.result === null) ? (
                    <p className="inloe-agents-hint">
                      任务已完成，暂无结果内容。
                    </p>
                  ) : null}
                  {task.state === 'FAILED' ? (
                    <p className="inloe-agents-hint">
                      任务执行失败，请稍后重试或联系管理员查看网关日志。
                    </p>
                  ) : null}

                  <details className="inloe-agents-events" open>
                    <summary>
                      任务进展（共 {totalEvents} 条
                      {totalEvents > MAX_EVENTS_SHOWN
                        ? `，显示最近 ${MAX_EVENTS_SHOWN} 条`
                        : ''}
                      ）
                    </summary>
                    {displayEvents.length === 0 ? (
                      <p className="inloe-agents-hint">
                        任务尚无进展记录，收到后会显示在这里。
                      </p>
                    ) : (
                      <ul>
                        {displayEvents.map((event, index) => {
                          const detail = eventDetail(event);
                          const thinkingKey = `${event.seq ?? index}-${
                            event.turn ?? ''
                          }-${event.step ?? ''}`;
                          const thinkingView = thinking[thinkingKey];
                          const isThinking =
                            event.type === 'AGENT_THINKING' &&
                            (event.turn !== undefined ||
                              event.step !== undefined);
                          return (
                            <li
                              key={`${event.eventId ?? event.seq ?? index}`}
                            >
                              <div className="inloe-agents-event-head">
                                <span className="inloe-agents-event-label">
                                  {eventLabel(event)}
                                </span>
                                {event.at ? (
                                  <span className="inloe-agents-event-at">
                                    {formatTime(event.at)}
                                  </span>
                                ) : null}
                              </div>
                              {detail ? (
                                <p className="inloe-agents-event-detail">
                                  {detail}
                                </p>
                              ) : null}
                              {isThinking ? (
                                <>
                                  <button
                                    type="button"
                                    className="inloe-agents-thinking-btn"
                                    onClick={() =>
                                      toggleThinking(thinkingKey, event)
                                    }
                                  >
                                    {thinkingView?.open
                                      ? '收起思考'
                                      : '查看思考'}
                                  </button>
                                  {thinkingView?.open ? (
                                    thinkingView.loading ? (
                                      <p className="inloe-agents-hint">
                                        正在加载思考内容…
                                      </p>
                                    ) : thinkingView.error ? (
                                      <div className="inloe-agents-error">
                                        {thinkingView.error}
                                      </div>
                                    ) : (
                                      <pre className="inloe-agents-thinking">
                                        {thinkingView.text}
                                      </pre>
                                    )
                                  ) : null}
                                </>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </details>
                </div>
              ) : null}
            </aside>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function PendingApproval({
  approval,
  canApprove,
  reason,
  busy,
  anyBusy,
  onReason,
  onDecide,
}: {
  approval: AgentApproval;
  canApprove: boolean;
  reason: string;
  busy: boolean;
  anyBusy: boolean;
  onReason: (value: string) => void;
  onDecide: (approvalId: string, decision: 'approve' | 'reject') => void;
}) {
  return (
    <div className="inloe-agents-approval pending">
      <div className="inloe-agents-approval-head">
        <span className="inloe-agents-badge">待审批</span>
        {approval.level ? (
          <span className="inloe-agents-badge">级别 {approval.level}</span>
        ) : null}
        {approval.tool ? (
          <span className="inloe-agents-mono">操作 {approval.tool}</span>
        ) : null}
      </div>
      {approval.reason ? (
        <p className="inloe-agents-approval-reason">{approval.reason}</p>
      ) : (
        <p className="inloe-agents-hint">该操作需要人工确认后继续。</p>
      )}
      {approval.requestedAt ? (
        <span className="inloe-agents-approval-meta">
          申请时间 {formatTime(approval.requestedAt)}
        </span>
      ) : null}
      {canApprove ? (
        <>
          <textarea
            value={reason}
            onChange={(event) => onReason(event.target.value)}
            placeholder="填写通过或拒绝的依据（可选）"
            rows={2}
            maxLength={MAX_REASON_LENGTH}
            disabled={anyBusy}
          />
          <div className="inloe-agents-approval-actions">
            <button
              type="button"
              className="inloe-agents-btn-approve"
              onClick={() => onDecide(approval.approvalId, 'approve')}
              disabled={anyBusy}
            >
              {busy ? '处理中…' : '通过'}
            </button>
            <button
              type="button"
              className="inloe-agents-btn-reject"
              onClick={() => onDecide(approval.approvalId, 'reject')}
              disabled={anyBusy}
            >
              拒绝
            </button>
          </div>
        </>
      ) : (
        <p className="inloe-agents-hint">
          当前账号无审批权限（需审批人或管理员），请联系审批人处理。
        </p>
      )}
    </div>
  );
}

function ResolvedApproval({ approval }: { approval: AgentApproval }) {
  const approved = approval.decision === 'approve';
  return (
    <div className="inloe-agents-approval">
      <div className="inloe-agents-approval-head">
        <span
          className={`inloe-agents-badge ${
            approved ? 'inloe-agents-badge-ok' : 'inloe-agents-badge-bad'
          }`}
        >
          {approved ? '已通过' : '已拒绝'}
        </span>
        {approval.level ? (
          <span className="inloe-agents-badge">级别 {approval.level}</span>
        ) : null}
        {approval.tool ? (
          <span className="inloe-agents-mono">操作 {approval.tool}</span>
        ) : null}
      </div>
      {approval.reason ? (
        <p className="inloe-agents-approval-reason">{approval.reason}</p>
      ) : null}
      <span className="inloe-agents-approval-meta">
        {approval.reviewerId ? `审批人 ${approval.reviewerId} · ` : ''}
        {approval.resolvedAt
          ? `处理时间 ${formatTime(approval.resolvedAt)}`
          : ''}
      </span>
    </div>
  );
}
