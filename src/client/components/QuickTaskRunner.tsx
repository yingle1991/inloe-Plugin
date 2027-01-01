import React from 'react';

import {
  cancelAgentTask,
  createAgentProject,
  createAgentTask,
  fetchAgentProjectDocuments,
  fetchAgentProjects,
  getAgentTask,
  uploadAgentProjectDocument,
  type AgentProject,
  type AgentProjectDocument,
  type AgentTaskDetail,
  type AgentTaskEvent,
  type CapabilityManifest,
  type DigitalEmployeeCapability,
} from '../api';
import { useInloeSession } from '../settings';

const FAMILY_META: Record<string, { label: string; className: string }> = {
  standard: { label: '标准员工', className: 'standard' },
  bbmg: { label: '标书审查', className: 'bbmg' },
  solution: { label: '行业方案', className: 'solution' },
  'app-workshop': { label: '应用工坊', className: 'app-workshop' },
};

const AUTONOMY_META: Record<string, { label: string; desc: string }> = {
  L1: { label: 'L1 建议', desc: '只读问答与建议，不执行写操作' },
  L2: { label: 'L2 单步', desc: '单步工具或模型处理，直接返回结构化结果' },
  L3: {
    label: 'L3 多步编排',
    desc: '多步工具编排，关键节点需人工确认',
  },
  L4: { label: 'L4 定时主动', desc: '按计划主动执行并推送结果' },
};

const APPROVAL_TEXT: Record<string, string> = {
  T0: '无需审批',
  T1: '提交前人工确认',
  T2: '导出/写操作确认',
  T3: '上线/写操作审批',
};

const DOC_KIND_LABEL: Record<string, string> = {
  tender: '招标文件',
  addendum: '补充文件',
  clarify: '澄清文件',
  bid: '投标文件',
  boq: '报价清单',
  other: '参考材料',
};

const TASK_STATE_LABEL: Record<string, string> = {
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

const TERMINAL_STATES = new Set([
  'COMPLETED',
  'FAILED',
  'CANCELLED',
  'TIMEOUT',
]);
const ACTIVE_STATES = new Set([
  'CREATED',
  'AUTHORIZED',
  'QUEUED',
  'RUNNING',
  'WAITING_APPROVAL',
]);
const BIDDER_KINDS = new Set(['bid', 'boq']);
const MAX_POLL_MS = 5 * 60 * 1000;
const POLL_INTERVAL_MS = 1200;

interface DocPick {
  mode: 'existing' | 'upload';
  documentId: string;
  file: File | null;
  fileName: string;
  subject: string;
}

type MissingApply =
  | { type: 'project'; projectId: string }
  | { type: 'doc'; kind: string; documentId: string }
  | { type: 'text'; text: string }
  | { type: 'subject'; kind: string; subject: string };

interface MissingItem {
  key: string;
  label: string;
  reason: string;
  suggestion: string;
  apply: MissingApply | null;
}

interface DocRef {
  label: string;
  filename: string;
  documentId: string;
  blockCount?: number;
  subject?: string;
}

interface FormState {
  projectId: string;
  text: string;
}

interface FlashState {
  kind: 'ok' | 'err';
  text: string;
}

interface ResultEnvelope {
  status?: string;
  data?: Record<string, unknown>;
  issues?: Array<{ code?: string; message?: string }>;
  [key: string]: unknown;
}

function emptyDocPick(): DocPick {
  return { mode: 'existing', documentId: '', file: null, fileName: '', subject: '' };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function familyLabel(family: string): string {
  return FAMILY_META[family]?.label || family || '数字员工';
}

function familyClass(family: string): string {
  return FAMILY_META[family]?.className || 'standard';
}

function docKindLabel(kind: string): string {
  return DOC_KIND_LABEL[kind] || kind;
}

function capabilityName(profile: DigitalEmployeeCapability): string {
  return profile.label || profile.capability?.name || profile.agentProfile;
}

function capabilitySummary(profile: DigitalEmployeeCapability): string {
  return (
    profile.capability?.summary ||
    profile.description ||
    profile.role ||
    ''
  );
}

function taskStateLabel(state: string): string {
  return TASK_STATE_LABEL[state] || state || '未知';
}

function taskStateTone(state: string): string {
  if (state === 'COMPLETED') return 'ok';
  if (state === 'FAILED' || state === 'TIMEOUT' || state === 'CANCELLED') {
    return 'bad';
  }
  if (state === 'WAITING_APPROVAL') return 'warn';
  if (state === 'RUNNING') return 'active';
  return 'muted';
}

function newRequestId(): string {
  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 12);
  return `inloe-${Date.now().toString(36)}-${suffix}`;
}

function friendlyError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return '服务暂不可用，请检查网络后重试。';
  }
  return message || '请求失败，请稍后重试。';
}

function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return value ? [String(value)] : [];
  return value
    .map((item) => {
      if (typeof item === 'string') return item;
      if (isRecord(item)) {
        const pick = item.title || item.name || item.documentName || item.label;
        if (typeof pick === 'string' && pick) return pick;
        try {
          return JSON.stringify(item);
        } catch {
          return '';
        }
      }
      return String(item);
    })
    .filter(Boolean);
}

function describeEvent(event: AgentTaskEvent): string {
  if (!event) return '';
  const payload = isRecord(event.payload) ? event.payload : {};
  if (
    event.type === 'TASK_STATE_CHANGED' &&
    payload.to === 'RUNNING'
  ) {
    return '数字员工已开始执行…';
  }
  if (event.type === 'AGENT_STEP_STARTED') {
    const name = payload.name || (isRecord(payload.data) ? payload.data.name : '');
    return typeof name === 'string' && name
      ? name
      : '正在执行任务步骤…';
  }
  if (event.type === 'TOOL_CALL_STARTED') {
    const tool = typeof payload.toolName === 'string' ? payload.toolName : '';
    return tool ? `正在调用工具 ${tool}…` : '正在调用工具…';
  }
  if (event.type === 'TOOL_CALL_ENDED') {
    const tool = typeof payload.toolName === 'string' ? payload.toolName : '';
    return `工具 ${tool || '调用'} ${payload.ok === false ? '调用失败' : '调用完成'}`;
  }
  if (event.type === 'ERROR_RAISED') {
    const message = payload.message || payload.code;
    return typeof message === 'string' && message ? message : '任务执行异常';
  }
  return '';
}

function extractEnvelope(raw: unknown): ResultEnvelope | null {
  if (!isRecord(raw)) return null;
  const nested = isRecord(raw.result) ? raw.result : raw;
  if (isRecord(nested.data)) return nested as ResultEnvelope;
  if (
    typeof nested.summary === 'string' ||
    typeof nested.decision === 'string' ||
    typeof nested.answer === 'string'
  ) {
    return { ...nested, data: nested } as ResultEnvelope;
  }
  return null;
}

export interface QuickTaskRunnerProps {
  profiles: DigitalEmployeeCapability[];
  loading?: boolean;
  catalogError?: string;
  initialProfile?: string;
  onlyProfile?: string;
  onTaskTerminal?: (task: AgentTaskDetail) => void;
}

export function QuickTaskRunner({
  profiles,
  loading = false,
  catalogError = '',
  initialProfile,
  onlyProfile,
  onTaskTerminal,
}: QuickTaskRunnerProps) {
  const { session } = useInloeSession();
  const role = (session?.role ?? '').toUpperCase();
  const canRun = role === 'ADMIN' || role === 'SUBMITTER';

  const [keyword, setKeyword] = React.useState('');
  const [selectedId, setSelectedId] = React.useState('');
  const [projects, setProjects] = React.useState<AgentProject[]>([]);
  const [projectsLoading, setProjectsLoading] = React.useState(false);
  const [projectDocsByKind, setProjectDocsByKind] = React.useState<
    Record<string, AgentProjectDocument[]>
  >({});
  const [showNewProject, setShowNewProject] = React.useState(false);
  const [newProject, setNewProject] = React.useState({
    name: '',
    code: '',
    buyer: '',
  });
  const [creatingProject, setCreatingProject] = React.useState(false);
  const [form, setForm] = React.useState<FormState>({ projectId: '', text: '' });
  const [docPicks, setDocPicks] = React.useState<Record<string, DocPick>>({});
  const [missing, setMissing] = React.useState<MissingItem[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const [canceling, setCanceling] = React.useState(false);
  const [task, setTask] = React.useState<AgentTaskDetail | null>(null);
  const [taskError, setTaskError] = React.useState('');
  const [flash, setFlash] = React.useState<FlashState | null>(null);

  const pollRef = React.useRef<{ timer: ReturnType<typeof setTimeout> | null; taskId: string }>(
    { timer: null, taskId: '' }
  );
  const pollStartedRef = React.useRef(0);

  const scopedProfiles = React.useMemo(
    () =>
      onlyProfile
        ? profiles.filter((item) => item.agentProfile === onlyProfile)
        : profiles,
    [profiles, onlyProfile]
  );

  const selected =
    scopedProfiles.find((item) => item.agentProfile === selectedId) ??
    scopedProfiles.find((item) => item.agentProfile === initialProfile) ??
    scopedProfiles[0] ??
    null;
  const selectedProfileKey = selected?.agentProfile ?? '';
  const manifest = selected?.capability ?? null;
  const docRequirements = manifest?.inputs.documents ?? [];
  const textInput = manifest?.inputs.text ?? {
    required: false,
    label: '补充说明',
    placeholder: '',
  };
  const needsProject = Boolean(manifest && manifest.inputs.project !== 'none');
  const projectRequired = manifest?.inputs.project === 'required';
  const selectedProject =
    projects.find((item) => item.projectId === form.projectId) ?? null;
  const autonomy = manifest?.autonomy ? AUTONOMY_META[manifest.autonomy] : undefined;
  const isActive = Boolean(task && ACTIVE_STATES.has(task.state));
  const mustRunWithUserProject =
    manifest?.domain === 'procurement' && manifest.inputs.project !== 'none';

  const projectsRef = React.useRef(projects);
  projectsRef.current = projects;
  const formRef = React.useRef(form);
  formRef.current = form;
  const selectedRef = React.useRef<DigitalEmployeeCapability | null>(selected);
  selectedRef.current = selected;
  const activeProjectRef = React.useRef(form.projectId);
  activeProjectRef.current = form.projectId;

  const filteredProfiles = React.useMemo(() => {
    const term = keyword.trim().toLowerCase();
    if (!term) return scopedProfiles;
    return scopedProfiles.filter((profile) => {
      const cap = profile.capability;
      const haystack = [
        profile.label,
        cap?.name,
        profile.agentProfile,
        cap?.summary,
        profile.industry,
        ...(cap?.ui?.tags ?? []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(term);
    });
  }, [scopedProfiles, keyword]);

  const envelope = React.useMemo(
    () => extractEnvelope(task?.result),
    [task?.result]
  );
  const resultData = (envelope?.data ?? {}) as Record<string, unknown>;
  const resultIssues = Array.isArray(envelope?.issues) ? envelope.issues : [];
  const resultSummary =
    typeof resultData.summary === 'string'
      ? resultData.summary
      : typeof resultData.answer === 'string'
        ? resultData.answer
        : '';
  const resultDecision =
    typeof resultData.decision === 'string' ? resultData.decision : '';
  const prettyResult = task?.result
    ? (() => {
        try {
          return JSON.stringify(task.result, null, 2);
        } catch {
          return String(task.result);
        }
      })()
    : '';

  const resultChecks = React.useMemo(() => {
    if (!task || task.state !== 'COMPLETED' || !task.result) return [];
    const checks: Array<{ label: string; ok: boolean; detail: string }> = [];
    checks.push({
      label: '返回结果可解析为结果信封',
      ok: Boolean(envelope),
      detail: envelope
        ? `status=${envelope.status || '未标注'}`
        : '未识别到 status/data 结构，请展开原始 JSON 核对',
    });
    if (envelope) {
      const data = envelope.data ?? {};
      const keys = Object.keys(data);
      const hasContent = Boolean(
        (typeof data.summary === 'string' && data.summary.trim()) ||
          (typeof data.decision === 'string' && data.decision.trim()) ||
          (typeof data.answer === 'string' && data.answer.trim()) ||
          keys.length > 0
      );
      checks.push({
        label: '结果包含结论或数据字段',
        ok: hasContent,
        detail: keys.length
          ? `data 字段：${keys.slice(0, 6).join('、')}${keys.length > 6 ? ' 等' : ''}`
          : 'data 为空',
      });
      if (envelope.status === 'uncertain' || envelope.status === 'error') {
        const explained =
          Array.isArray(envelope.issues) && envelope.issues.length > 0;
        checks.push({
          label:
            envelope.status === 'uncertain'
              ? '信息不足已说明缺口'
              : '执行异常已说明原因',
          ok: explained,
          detail: explained
            ? `${envelope.issues!.length} 条 issue`
            : 'status 非 ok 但未给出 issues 说明',
        });
      }
    }
    return checks;
  }, [task, envelope]);

  const latestEventText = React.useMemo(() => {
    const events = task?.events ?? [];
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const text = describeEvent(events[index]);
      if (text) return text;
    }
    return '';
  }, [task?.events]);

  const stopPolling = React.useCallback(() => {
    if (pollRef.current.timer) {
      clearTimeout(pollRef.current.timer);
      pollRef.current.timer = null;
    }
    pollRef.current.taskId = '';
  }, []);

  const startPolling = React.useCallback(
    (taskId: string) => {
      stopPolling();
      pollRef.current = { timer: null, taskId };
      pollStartedRef.current = Date.now();
      const tick = async () => {
        if (pollRef.current.taskId !== taskId) return;
        try {
          const detail = await getAgentTask(taskId);
          if (pollRef.current.taskId !== taskId) return;
          setTask(detail);
          setTaskError('');
          if (TERMINAL_STATES.has(detail.state)) {
            stopPolling();
            onTaskTerminal?.(detail);
            return;
          }
        } catch (error) {
          if (pollRef.current.taskId !== taskId) return;
          setTaskError(friendlyError(error));
        }
        if (Date.now() - pollStartedRef.current > MAX_POLL_MS) {
          stopPolling();
          setTaskError('任务执行时间较长，已暂停轮询；可在任务列表查看结果。');
          return;
        }
        if (pollRef.current.taskId === taskId) {
          pollRef.current.timer = setTimeout(() => {
            void tick();
          }, POLL_INTERVAL_MS);
        }
      };
      void tick();
    },
    [onTaskTerminal, stopPolling]
  );

  const parsedDocs = React.useCallback(
    (kind: string) =>
      (projectDocsByKind[kind] ?? []).filter(
        (doc) =>
          doc.parseStatus === 'PARSED' && (doc.blockCount ?? 0) > 0
      ),
    [projectDocsByKind]
  );

  const loadProjectDocsFor = React.useCallback(
    async (
      projectId: string,
      docs: CapabilityManifest['inputs']['documents']
    ) => {
      if (!projectId || !docs.length) {
        setProjectDocsByKind({});
        return;
      }
      const results = await Promise.allSettled(
        docs.map((doc) => fetchAgentProjectDocuments(projectId, doc.kind))
      );
      if (activeProjectRef.current !== projectId) return;
      const next: Record<string, AgentProjectDocument[]> = {};
      docs.forEach((doc, index) => {
        const result = results[index];
        next[doc.kind] =
          result.status === 'fulfilled' && Array.isArray(result.value.items)
            ? result.value.items
            : [];
      });
      setProjectDocsByKind(next);
    },
    []
  );

  React.useEffect(() => {
    let alive = true;
    setProjectsLoading(true);
    fetchAgentProjects()
      .then((next) => {
        if (!alive) return;
        const items = Array.isArray(next.items) ? next.items : [];
        setProjects(items);
        const cap = selectedRef.current?.capability;
        const currentForm = formRef.current;
        const preferredId = session?.projectId;
        if (
          cap &&
          cap.inputs.project === 'optional' &&
          !currentForm.projectId &&
          preferredId &&
          items.some((item) => item.projectId === preferredId)
        ) {
          setForm((prev) =>
            prev.projectId ? prev : { ...prev, projectId: preferredId }
          );
          void loadProjectDocsFor(preferredId, cap.inputs.documents);
        }
      })
      .catch((reason: unknown) => {
        if (!alive) return;
        setFlash({ kind: 'err', text: `项目列表加载失败：${friendlyError(reason)}` });
      })
      .finally(() => {
        if (alive) setProjectsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [loadProjectDocsFor, session?.projectId]);

  React.useEffect(
    () => () => {
      stopPolling();
    },
    [stopPolling]
  );

  const emptyPicksFor = (
    docs: CapabilityManifest['inputs']['documents']
  ): Record<string, DocPick> => {
    const picks: Record<string, DocPick> = {};
    for (const doc of docs) picks[doc.kind] = emptyDocPick();
    return picks;
  };

  React.useEffect(() => {
    stopPolling();
    setTask(null);
    setTaskError('');
    setMissing([]);
    setShowNewProject(false);
    setFlash(null);
    const current = selectedRef.current;
    const cap = current?.capability ?? null;
    const docs = cap?.inputs.documents ?? [];
    setDocPicks(emptyPicksFor(docs));
    setProjectDocsByKind({});
    let target = formRef.current.projectId;
    if (!cap || cap.inputs.project === 'none') {
      target = '';
    } else if (!target && cap.inputs.project !== 'required') {
      target =
        projectsRef.current.find(
          (item) => item.projectId === session?.projectId
        )?.projectId ?? '';
    }
    setForm({ projectId: target, text: '' });
    if (target) void loadProjectDocsFor(target, docs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProfileKey]);

  const parsedDocsFor = (kind: string) => parsedDocs(kind);

  const checkMissing = (): MissingItem[] => {
    const m = manifest;
    if (!m) return [];
    const items: MissingItem[] = [];
    if (m.inputs.project === 'required' && !form.projectId) {
      const first = projects[0];
      items.push({
        key: 'project',
        label: '所属招采项目',
        reason: '必选',
        suggestion: first
          ? `建议选择最近项目「${first.name}」${first.code ? `（${first.code}）` : ''}`
          : '还没有招采项目，点击“新建项目”创建并自动选中',
        apply: first ? { type: 'project', projectId: first.projectId } : null,
      });
    }
    for (const doc of m.inputs.documents) {
      if (!doc.required) continue;
      const pick = docPicks[doc.kind] ?? emptyDocPick();
      if (pick.mode === 'upload' && pick.file) {
        if (BIDDER_KINDS.has(doc.kind) && !pick.subject.trim()) {
          const existingSubject = parsedDocsFor(doc.kind).find(
            (item) => item.subject
          )?.subject;
          items.push({
            key: `doc:${doc.kind}:subject`,
            label: `${doc.label}投标人全称`,
            reason: '上传投标文件/报价清单时必填',
            suggestion: existingSubject
              ? `建议沿用项目已有投标人「${existingSubject}」`
              : '请填写投标人全称，需与投标文件盖章单位一致',
            apply: existingSubject
              ? { type: 'subject', kind: doc.kind, subject: existingSubject }
              : null,
          });
        }
        continue;
      }
      if (pick.documentId) continue;
      const label = `${doc.label}（${docKindLabel(doc.kind)}）`;
      if (!form.projectId) {
        items.push({
          key: `doc:${doc.kind}`,
          label,
          reason: '必选',
          suggestion: '先选择或新建项目，再选择已有解析文件或上传 DOCX/PDF/XLSX',
          apply: null,
        });
        continue;
      }
      const first = parsedDocsFor(doc.kind)[0];
      items.push({
        key: `doc:${doc.kind}`,
        label,
        reason: '需选择或上传已解析文件',
        suggestion: first
          ? `建议选择已解析文件「${first.filename}」（${first.blockCount} 个文本块）`
          : '该项目暂无该类已解析文件，上传一次即可复用',
        apply: first
          ? { type: 'doc', kind: doc.kind, documentId: first.documentId }
          : null,
      });
    }
    if (m.inputs.text.required && !form.text.trim()) {
      items.push({
        key: 'text',
        label: m.inputs.text.label,
        reason: '必填',
        suggestion: m.inputs.text.placeholder
          ? `建议：${m.inputs.text.placeholder}`
          : '请填写后重新提交',
        apply: m.inputs.text.placeholder
          ? { type: 'text', text: m.inputs.text.placeholder }
          : null,
      });
    }
    return items;
  };

  const updatePick = (kind: string, patch: Partial<DocPick>) => {
    setDocPicks((prev) => ({
      ...prev,
      [kind]: { ...(prev[kind] ?? emptyDocPick()), ...patch },
    }));
  };

  const chooseProfile = (profile: DigitalEmployeeCapability) => {
    if (profile.agentProfile === selectedProfileKey) return;
    setSelectedId(profile.agentProfile);
  };

  const onProjectChange = (projectId: string) => {
    setForm((prev) => ({ ...prev, projectId }));
    setDocPicks(emptyPicksFor(docRequirements));
    void loadProjectDocsFor(projectId, docRequirements);
  };

  const createNewProject = async () => {
    const name = newProject.name.trim();
    if (!name) {
      setFlash({ kind: 'err', text: '项目名称必填' });
      return;
    }
    setCreatingProject(true);
    try {
      const created = await createAgentProject({
        name,
        code: newProject.code.trim(),
        buyer: newProject.buyer.trim(),
        bidderRole: 'TENDERER',
      });
      setProjects((prev) => [created, ...prev]);
      setForm((prev) => ({ ...prev, projectId: created.projectId }));
      setShowNewProject(false);
      setNewProject({ name: '', code: '', buyer: '' });
      setDocPicks(emptyPicksFor(docRequirements));
      void loadProjectDocsFor(created.projectId, docRequirements);
      setFlash({ kind: 'ok', text: `项目「${created.name || name}」已创建并选中` });
    } catch (error) {
      setFlash({ kind: 'err', text: friendlyError(error) });
    } finally {
      setCreatingProject(false);
    }
  };

  const onDocFileChange = (kind: string, file: File | null) => {
    if (!file) return;
    updatePick(kind, {
      mode: 'upload',
      file,
      fileName: file.name,
      documentId: '',
    });
  };

  const cancelUpload = (kind: string) => {
    updatePick(kind, { mode: 'existing', file: null, fileName: '' });
  };

  const applySuggestion = (item: MissingItem) => {
    const apply = item.apply;
    if (!apply) return;
    if (apply.type === 'project') {
      onProjectChange(apply.projectId);
      return;
    }
    if (apply.type === 'doc') {
      updatePick(apply.kind, {
        mode: 'existing',
        documentId: apply.documentId,
        file: null,
        fileName: '',
      });
      return;
    }
    if (apply.type === 'text') {
      setForm((prev) => ({ ...prev, text: apply.text }));
      return;
    }
    if (apply.type === 'subject') {
      updatePick(apply.kind, { subject: apply.subject });
    }
  };

  React.useEffect(() => {
    if (missing.length) setMissing(checkMissing());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.projectId, form.text, docPicks, projectDocsByKind, selectedProfileKey]);

  const buildRequirements = (docRefs: DocRef[]): string => {
    const parts: string[] = [];
    if (needsProject && selectedProject) {
      parts.push(
        `项目：${selectedProject.name}${selectedProject.code ? `（${selectedProject.code}）` : ''}`
      );
    }
    for (const doc of docRefs) {
      const blocks =
        doc.blockCount != null ? `，文本块 ${doc.blockCount}` : '';
      const bidder = doc.subject ? `，投标人：${doc.subject}` : '';
      parts.push(
        `${doc.label}：${doc.filename}（documentId=${doc.documentId}${blocks}${bidder}）`
      );
    }
    const text = form.text.trim();
    if (text) parts.push(`${textInput.label}：${text}`);
    if (!parts.length) parts.push(manifest?.summary ?? '');
    return parts.join('\n');
  };

  const submitTask = async () => {
    if (!selected || !manifest) return;
    const items = checkMissing();
    setMissing(items);
    if (items.length) {
      setFlash({
        kind: 'err',
        text: `还差 ${items.length} 项输入，已按建议列出，补齐后可一键采用或直接重新提交`,
      });
      return;
    }
    if (!canRun) return;
    setSubmitting(true);
    setTaskError('');
    setFlash(null);
    setTask(null);
    stopPolling();
    try {
      const profile = selected;
      const docRefs: DocRef[] = [];
      for (const doc of docRequirements) {
        const pick = docPicks[doc.kind] ?? emptyDocPick();
        if (pick.mode === 'upload' && pick.file) {
          if (!form.projectId) {
            throw new Error(`上传${doc.label}前请先选择项目`);
          }
          const subject = BIDDER_KINDS.has(doc.kind)
            ? pick.subject.trim()
            : '';
          const uploaded = await uploadAgentProjectDocument(
            form.projectId,
            pick.file,
            { kind: doc.kind, subject }
          );
          if (
            (uploaded.parseStatus && uploaded.parseStatus !== 'PARSED') ||
            (uploaded.blockCount ?? 0) <= 0
          ) {
            throw new Error(
              uploaded.parseError || `${doc.label}解析未完成，请检查文件后重试`
            );
          }
          docRefs.push({
            label: doc.label,
            filename: uploaded.filename || pick.file.name || '未命名文件',
            documentId: uploaded.documentId,
            blockCount: uploaded.blockCount,
            subject: uploaded.subject || subject,
          });
          updatePick(doc.kind, {
            mode: 'existing',
            documentId: uploaded.documentId,
            file: null,
            fileName: '',
          });
          setProjectDocsByKind((prev) => ({
            ...prev,
            [doc.kind]: [
              uploaded,
              ...(prev[doc.kind] ?? []).filter(
                (item) => item.documentId !== uploaded.documentId
              ),
            ],
          }));
        } else if (pick.documentId) {
          const found = (projectDocsByKind[doc.kind] ?? []).find(
            (item) => item.documentId === pick.documentId
          );
          docRefs.push({
            label: doc.label,
            filename: found?.filename || pick.documentId,
            documentId: pick.documentId,
            blockCount: found?.blockCount,
            subject: found?.subject || '',
          });
        }
      }
      const projectId = needsProject
        ? form.projectId || session?.projectId
        : undefined;
      if (mustRunWithUserProject && !projectId) {
        setMissing(checkMissing());
        setFlash({
          kind: 'err',
          text: '该项目能力需要关联招采项目，请先选择或新建项目',
        });
        return;
      }
      const created = await createAgentTask({
        agentProfile: profile.agentProfile,
        requirements: buildRequirements(docRefs),
        ...(projectId ? { projectId } : {}),
        clientRequestId: newRequestId(),
        approvalRequired: false,
      });
      setTask({
        taskId: created.taskId,
        state: created.state || 'QUEUED',
        result: null,
        events: [],
        approvals: [],
      });
      startPolling(created.taskId);
    } catch (error) {
      const message = friendlyError(error);
      setTaskError(message);
      setFlash({ kind: 'err', text: message });
    } finally {
      setSubmitting(false);
    }
  };

  const cancelCurrentTask = async () => {
    if (!task?.taskId || canceling) return;
    setCanceling(true);
    try {
      await cancelAgentTask(task.taskId);
      setFlash({ kind: 'ok', text: '已请求取消任务' });
      const detail = await getAgentTask(task.taskId);
      if (task && task.taskId === detail.taskId) {
        setTask(detail);
        if (TERMINAL_STATES.has(detail.state)) stopPolling();
      }
    } catch (error) {
      setFlash({ kind: 'err', text: friendlyError(error) });
    } finally {
      setCanceling(false);
    }
  };

  const entryLink =
    manifest?.ui?.entry && /^https?:\/\//i.test(manifest.ui.entry)
      ? manifest.ui.entry
      : null;

  return (
    <div className="inloe-qr">
      <aside className="inloe-qr-list">
        <div className="inloe-qr-list-head">
          <h3>快捷任务</h3>
          <input
            type="search"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索能力名称、标签或说明"
            aria-label="搜索能力"
          />
        </div>
        {loading ? (
          <p className="inloe-qr-hint">正在加载能力…</p>
        ) : catalogError ? (
          <div className="inloe-qr-error">{catalogError}</div>
        ) : filteredProfiles.length === 0 ? (
          <div className="inloe-qr-empty">没有匹配的能力</div>
        ) : (
          <div className="inloe-qr-caps" role="listbox" aria-label="数字员工能力">
            {filteredProfiles.map((profile) => {
              const active = profile.agentProfile === selectedProfileKey;
              const cap = profile.capability;
              return (
                <button
                  type="button"
                  key={profile.agentProfile}
                  className={`inloe-qr-cap${active ? ' active' : ''}`}
                  role="option"
                  aria-selected={active}
                  onClick={() => chooseProfile(profile)}
                >
                  <span className="inloe-qr-cap-top">
                    <b>{capabilityName(profile)}</b>
                    {cap?.autonomy ? (
                      <span className="inloe-qr-badge">
                        {cap.autonomy}
                      </span>
                    ) : null}
                  </span>
                  <span className="inloe-qr-cap-sub">
                    <span
                      className={`inloe-qr-badge inloe-qr-family-${familyClass(profile.family)}`}
                    >
                      {familyLabel(profile.family)}
                    </span>
                    {cap?.inputs.project === 'required' ? (
                      <span className="inloe-qr-need">需选项目</span>
                    ) : null}
                    {cap?.inputs.documents?.some((doc) => doc.required) ? (
                      <span className="inloe-qr-need">需文件</span>
                    ) : null}
                  </span>
                  <span className="inloe-qr-cap-desc">
                    {cap?.summary || profile.agentProfile}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </aside>

      <section className="inloe-qr-main">
        {!selected ? (
          <div className="inloe-qr-empty">
            从左侧选择一个数字员工能力，按清单补齐输入后快速执行
          </div>
        ) : !manifest ? (
          <div className="inloe-qr-empty">
            该能力尚未配置输入清单（Capability Manifest），无法快速执行。
          </div>
        ) : (
          <>
            <div className="inloe-qr-head">
              <div className="inloe-qr-head-main">
                <div className="inloe-qr-title">
                  <h2>{capabilityName(selected)}</h2>
                  <span
                    className={`inloe-qr-badge inloe-qr-family-${familyClass(selected.family)}`}
                  >
                    {familyLabel(selected.family)}
                  </span>
                  {autonomy ? (
                    <span className="inloe-qr-badge inloe-qr-autonomy">
                      {autonomy.label}
                    </span>
                  ) : null}
                  <span className="inloe-qr-badge">
                    {APPROVAL_TEXT[manifest.approval || ''] ||
                      manifest.approval ||
                      ''}
                  </span>
                </div>
                <p className="inloe-qr-summary">
                  {capabilitySummary(selected)}
                </p>
                <div className="inloe-qr-tags">
                  {(manifest.ui?.tags ?? []).map((tag) => (
                    <span key={tag} className="inloe-qr-chip">
                      {tag}
                    </span>
                  ))}
                  <span className="inloe-qr-mono">
                    {manifest.id}
                    {manifest.version ? ` · v${manifest.version}` : ''}
                  </span>
                </div>
              </div>
              {entryLink ? (
                <a
                  className="inloe-qr-entry"
                  href={entryLink}
                  target="_blank"
                  rel="noreferrer"
                >
                  前往业务页面
                </a>
              ) : null}
            </div>

            <div className="inloe-qr-hint-bar">
              {autonomy ? `${autonomy.desc}。` : ''}
              输入清单由能力 Manifest 定义，缺项会一次性列出并给出建议。
            </div>

            {flash ? (
              <div
                className={`inloe-qr-flash ${flash.kind === 'ok' ? 'ok' : 'err'}`}
                role="status"
              >
                {flash.text}
              </div>
            ) : null}

            <div className="inloe-qr-section">
              <h4>输入清单</h4>

              {needsProject ? (
                <div className="inloe-qr-field">
                  <div className="inloe-qr-label">
                    <span>所属招采项目</span>
                    <span
                      className={`inloe-qr-badge ${projectRequired ? 'req' : 'opt'}`}
                    >
                      {projectRequired ? '必选' : '选填'}
                    </span>
                  </div>
                  <div className="inloe-qr-project-row">
                    <select
                      value={form.projectId}
                      onChange={(event) => onProjectChange(event.target.value)}
                      disabled={projectsLoading}
                    >
                      <option value="">
                        {projectsLoading ? '正在加载项目…' : '选择招采项目'}
                      </option>
                      {projects.map((project) => (
                        <option key={project.projectId} value={project.projectId}>
                          {project.name}
                          {project.code ? `（${project.code}）` : ''}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="inloe-qr-link-btn"
                      onClick={() => setShowNewProject((prev) => !prev)}
                    >
                      {showNewProject ? '收起新建' : '没有项目？新建'}
                    </button>
                  </div>
                  {selectedProject ? (
                    <div className="inloe-qr-field-hint">
                      项目编号：{selectedProject.code || '—'}　采购单位：
                      {selectedProject.buyer || '—'}
                    </div>
                  ) : null}
                  {showNewProject ? (
                    <div className="inloe-qr-create-box">
                      <input
                        value={newProject.name}
                        onChange={(event) =>
                          setNewProject((prev) => ({
                            ...prev,
                            name: event.target.value,
                          }))
                        }
                        placeholder="项目名称，如：某单位信息化设备采购项目"
                      />
                      <div className="inloe-qr-create-row">
                        <input
                          value={newProject.code}
                          onChange={(event) =>
                            setNewProject((prev) => ({
                              ...prev,
                              code: event.target.value,
                            }))
                          }
                          placeholder="项目编号（选填）"
                        />
                        <input
                          value={newProject.buyer}
                          onChange={(event) =>
                            setNewProject((prev) => ({
                              ...prev,
                              buyer: event.target.value,
                            }))
                          }
                          placeholder="采购单位（选填）"
                        />
                        <button
                          type="button"
                          className="inloe-qr-primary"
                          onClick={() => void createNewProject()}
                          disabled={creatingProject}
                        >
                          {creatingProject ? '创建中…' : '创建并选中'}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {docRequirements.map((doc) => {
                const pick = docPicks[doc.kind] ?? emptyDocPick();
                const options = parsedDocsFor(doc.kind);
                const bidder = BIDDER_KINDS.has(doc.kind);
                const fileInputKey = `${selected.agentProfile}:${form.projectId}:${doc.kind}`;
                return (
                  <div className="inloe-qr-field" key={doc.kind}>
                    <div className="inloe-qr-label">
                      <span>{doc.label}</span>
                      <span
                        className={`inloe-qr-badge ${doc.required ? 'req' : 'opt'}`}
                      >
                        {doc.required ? '必选' : '选填'}
                      </span>
                      <span className="inloe-qr-muted">
                        {docKindLabel(doc.kind)}
                      </span>
                    </div>
                    {form.projectId && needsProject ? (
                      <>
                        <select
                          value={pick.documentId}
                          onChange={(event) => {
                            updatePick(doc.kind, {
                              mode: 'existing',
                              documentId: event.target.value,
                            });
                          }}
                          disabled={pick.mode === 'upload'}
                        >
                          <option value="">
                            {options.length
                              ? '选择项目已解析文件'
                              : '该项目暂无该类已解析文件，可直接上传'}
                          </option>
                          {options.map((item) => (
                            <option key={item.documentId} value={item.documentId}>
                              {item.filename}（{item.blockCount} 块
                              {item.subject ? `，${item.subject}` : ''}）
                            </option>
                          ))}
                        </select>
                        <div className="inloe-qr-upload-row">
                          <input
                            key={fileInputKey}
                            type="file"
                            accept=".docx,.pdf,.xlsx"
                            onChange={(event) =>
                              onDocFileChange(
                                doc.kind,
                                event.target.files?.[0] ?? null
                              )
                            }
                          />
                          {pick.mode === 'upload' && pick.fileName ? (
                            <span className="inloe-qr-file-picked">
                              已选：{pick.fileName}
                              <button
                                type="button"
                                className="inloe-qr-link-btn"
                                onClick={() => cancelUpload(doc.kind)}
                              >
                                改选已有文件
                              </button>
                            </span>
                          ) : (
                            <span className="inloe-qr-muted">
                              支持 DOCX/PDF/XLSX，上传一次项目内复用
                            </span>
                          )}
                        </div>
                        {bidder ? (
                          <input
                            value={pick.subject}
                            onChange={(event) =>
                              updatePick(doc.kind, {
                                subject: event.target.value,
                              })
                            }
                            placeholder={
                              pick.mode === 'upload'
                                ? '投标人全称（上传时必填，需与盖章单位一致）'
                                : '投标人全称（上传新文件时必填）'
                            }
                          />
                        ) : null}
                      </>
                    ) : (
                      <div className="inloe-qr-field-hint">
                        {needsProject
                          ? '选择所属项目后，可选择项目已有解析文件或上传新文件。'
                          : '通用能力不绑定招采项目；如需附加材料可在需求说明中说明。'}
                      </div>
                    )}
                  </div>
                );
              })}

              <div className="inloe-qr-field">
                <div className="inloe-qr-label">
                  <span>{textInput.label}</span>
                  <span
                    className={`inloe-qr-badge ${textInput.required ? 'req' : 'opt'}`}
                  >
                    {textInput.required ? '必填' : '选填'}
                  </span>
                </div>
                <textarea
                  rows={3}
                  maxLength={4000}
                  value={form.text}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, text: event.target.value }))
                  }
                  placeholder={
                    textInput.placeholder || `填写${textInput.label}…`
                  }
                  disabled={isActive || submitting}
                />
              </div>
            </div>

            {manifest.acceptance?.length ? (
              <div className="inloe-qr-acceptance">
                <h4>验收标准</h4>
                <ul>
                  {manifest.acceptance.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {missing.length ? (
              <div className="inloe-qr-missing" role="alert">
                <div className="inloe-qr-missing-head">
                  <b>还差 {missing.length} 项输入</b>
                  <span className="inloe-qr-muted">
                    已一次性列全缺失项与建议，可按建议一键补齐后重新提交
                  </span>
                  <span className="inloe-qr-spacer" />
                  <button
                    type="button"
                    className="inloe-qr-link-btn"
                    onClick={() => setMissing([])}
                  >
                    收起
                  </button>
                </div>
                {missing.map((item) => (
                  <div className="inloe-qr-missing-row" key={item.key}>
                    <div className="inloe-qr-missing-info">
                      <b>{item.label}</b>
                      <span className="inloe-qr-missing-reason">
                        {item.reason}
                      </span>
                      <span className="inloe-qr-missing-suggestion">
                        {item.suggestion}
                      </span>
                    </div>
                    {item.apply ? (
                      <button
                        type="button"
                        className="inloe-qr-suggest-btn"
                        onClick={() => applySuggestion(item)}
                      >
                        采用建议
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}

            <div className="inloe-qr-actions">
              {!canRun ? (
                <span className="inloe-qr-muted">
                  当前账号为只读角色，仅提交人/管理员可发起任务
                </span>
              ) : null}
              <span className="inloe-qr-spacer" />
              {isActive ? (
                <button
                  type="button"
                  className="inloe-qr-danger"
                  onClick={() => void cancelCurrentTask()}
                  disabled={canceling}
                >
                  {canceling ? '取消中…' : '取消任务'}
                </button>
              ) : null}
              <button
                type="button"
                className="inloe-qr-primary"
                onClick={() => void submitTask()}
                disabled={!canRun || isActive || submitting}
              >
                {submitting
                  ? '提交中…'
                  : missing.length
                    ? '重新校验并执行'
                    : '开始执行'}
              </button>
            </div>

            {taskError ? (
              <div className="inloe-qr-error">{taskError}</div>
            ) : null}

            {task ? (
              <div className="inloe-qr-task">
                <div className="inloe-qr-task-head">
                  <div className="inloe-qr-task-id-wrap">
                    <span className="inloe-qr-muted">任务</span>
                    <span className="inloe-qr-mono">{task.taskId}</span>
                  </div>
                  <span
                    className={`inloe-qr-badge inloe-qr-state-${taskStateTone(task.state)}`}
                  >
                    {taskStateLabel(task.state)}
                  </span>
                </div>

                {isActive ? (
                  <div className="inloe-qr-progress">
                    <span className="inloe-qr-pulse" />
                    <span>
                      {latestEventText ||
                        '任务执行中，正在等待数字员工返回结果…'}
                    </span>
                  </div>
                ) : null}

                {task.errorCode ? (
                  <div className="inloe-qr-error">
                    错误码：{task.errorCode}
                  </div>
                ) : null}

                {task.state === 'WAITING_APPROVAL' ? (
                  <div className="inloe-qr-hint-bar">
                    任务正在等待审批，请在审批入口处理后再查看结果。
                  </div>
                ) : null}

                {task.state === 'COMPLETED' && task.result ? (
                  <div className="inloe-qr-result">
                    {resultChecks.length ? (
                      <div className="inloe-qr-validation">
                        <div className="inloe-qr-validation-title">
                          结果校验
                        </div>
                        {resultChecks.map((check) => (
                          <div
                            key={check.label}
                            className={`inloe-qr-check-row${check.ok ? '' : ' failed'}`}
                          >
                            <span className="inloe-qr-check-icon">
                              {check.ok ? '✓' : '✗'}
                            </span>
                            <span className="inloe-qr-check-label">
                              {check.label}
                            </span>
                            <span className="inloe-qr-muted">
                              {check.detail}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {envelope ? (
                      <>
                        {resultSummary ? (
                          <div className="inloe-qr-result-card">
                            <h5>
                              {typeof resultData.answer === 'string'
                                ? '回答'
                                : '摘要'}
                            </h5>
                            <p>{resultSummary}</p>
                          </div>
                        ) : null}
                        {resultDecision ? (
                          <div className="inloe-qr-result-card">
                            <h5>建议结论</h5>
                            <p>{resultDecision}</p>
                          </div>
                        ) : null}
                        {textList(resultData.next_steps).length ? (
                          <div className="inloe-qr-result-card">
                            <h5>下一步</h5>
                            <ol>
                              {textList(resultData.next_steps).map(
                                (item, index) => (
                                  <li key={`${index}-${item}`}>{item}</li>
                                )
                              )}
                            </ol>
                          </div>
                        ) : null}
                        {textList(resultData.risk_notes).length ? (
                          <div className="inloe-qr-result-card">
                            <h5>风险提示</h5>
                            <ul>
                              {textList(resultData.risk_notes).map(
                                (item, index) => (
                                  <li key={`${index}-${item}`}>{item}</li>
                                )
                              )}
                            </ul>
                          </div>
                        ) : null}
                        {textList(resultData.citations).length ? (
                          <div className="inloe-qr-result-card">
                            <h5>引用来源</h5>
                            <div className="inloe-qr-citations">
                              {textList(resultData.citations).map(
                                (item, index) => (
                                  <span
                                    key={`${index}-${item}`}
                                    className="inloe-qr-chip"
                                  >
                                    {item}
                                  </span>
                                )
                              )}
                            </div>
                          </div>
                        ) : null}
                        {resultIssues.length ? (
                          <div className="inloe-qr-result-card">
                            <h5>问题与不确定项</h5>
                            <ul>
                              {resultIssues.map((issue, index) => (
                                <li key={`${index}-${issue.code}-${issue.message}`}>
                                  <b>{issue.code}</b> {issue.message}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <pre className="inloe-qr-json">{prettyResult}</pre>
                    )}

                    <details className="inloe-qr-raw">
                      <summary>查看原始结果 JSON</summary>
                      <pre className="inloe-qr-json">{prettyResult}</pre>
                    </details>
                  </div>
                ) : task.state === 'FAILED' || task.state === 'TIMEOUT' ? (
                  <p className="inloe-qr-muted">
                    任务未成功完成，请根据错误码检查模型凭据或稍后重试。
                  </p>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
