import React from 'react';

import {
  fetchCapabilities,
  type CapabilityCatalog,
  type DigitalEmployeeCapability,
} from '../api';

const GROUPS: Array<{
  key: DigitalEmployeeCapability['family'];
  title: string;
}> = [
  { key: 'standard', title: '标准数字员工' },
  { key: 'bbmg', title: 'BBMG 标书审查' },
  { key: 'solution', title: '行业方案' },
];

function detailText(item: DigitalEmployeeCapability): string {
  if (item.family === 'solution') {
    return [
      item.industry,
      item.role,
      item.difficulty,
      item.skills?.length ? `${item.skills.length} 个 Skills` : '',
      item.knowledgeBase?.knowledgebaseIds.length
        ? `绑定知识库 ${item.knowledgeBase.knowledgebaseIds.length} 个`
        : '',
      item.demoQuestions?.[0] ? `示例：${item.demoQuestions[0]}` : '',
    ]
      .filter((part): part is string => Boolean(part))
      .join(' · ');
  }
  return `工具：${item.toolAllowlist.join(', ') || '—'}`;
}

export function CapabilitiesPanel() {
  const [catalog, setCatalog] = React.useState<CapabilityCatalog | null>(null);
  const [error, setError] = React.useState('');
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(() => {
    setLoading(true);
    setError('');
    fetchCapabilities()
      .then((next) => setCatalog(next))
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason))
      )
      .finally(() => setLoading(false));
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  const refresh = (
    <span className="inloe-ops-actions">
      <button type="button" onClick={load} disabled={loading}>
        {loading ? '刷新中…' : '刷新'}
      </button>
    </span>
  );

  if (error) {
    return (
      <div className="inloe-ops">
        <div className="inloe-ops-row">
          <span className="inloe-ops-label">能力目录</span>
          <span className="inloe-ops-main">
            <span className="inloe-ops-note error" style={{ marginTop: 0 }}>
              {error}
            </span>
          </span>
          {refresh}
        </div>
      </div>
    );
  }
  if (!catalog) {
    return <div className="inloe-ops">正在加载数字员工能力…</div>;
  }
  if (!catalog.configured) {
    return (
      <div className="inloe-ops">
        <div className="inloe-ops-note">
          未接入数字员工能力目录：请先登录 Inloe 账号，或为 DSH 配置 INLOE_DSH_GATEWAY_URL。
        </div>
      </div>
    );
  }
  const counts = {
    standard: catalog.profiles.filter((item) => item.family === 'standard')
      .length,
    bbmg: catalog.profiles.filter((item) => item.family === 'bbmg').length,
    solution: catalog.profiles.filter((item) => item.family === 'solution')
      .length,
  };
  return (
    <div className="inloe-ops">
      <div className="inloe-ops-row">
        <span className="inloe-ops-label">能力来源</span>
        <span className="inloe-ops-main">
          <span className="inloe-ops-mono">{catalog.gatewayUrl}</span>
          <span className="inloe-ops-note" style={{ marginTop: 0 }}>
            共 {catalog.profiles.length} 个数字员工：标准 {counts.standard}{' '}
            个、BBMG 标书审查 {counts.bbmg} 个、行业方案 {counts.solution} 个
          </span>
        </span>
        {refresh}
      </div>
      {catalog.profiles.length === 0 ? (
        <div className="inloe-ops-note">网关未注册数字员工</div>
      ) : null}
      {GROUPS.map((group) => {
        const items = catalog.profiles.filter(
          (item) => item.family === group.key
        );
        if (items.length === 0) return null;
        return (
          <div className="inloe-ops" key={group.key}>
            <h3
              className="inloe-panel-sec"
              style={{ margin: '8px 0 0', fontSize: 13 }}
            >
              {group.title}（{items.length}）
            </h3>
            {items.map((item) => (
              <div className="inloe-ops-row" key={item.agentProfile}>
                <span className="inloe-ops-label">
                  {item.label ?? item.agentProfile}
                </span>
                <span className="inloe-ops-main">
                  <span className="inloe-ops-mono">{item.agentProfile}</span>
                  {item.domain === 'general' ? (
                    <span className="inloe-ops-badge">通用任务</span>
                  ) : null}
                  {item.promptVersion ? (
                    <span className="inloe-ops-mono">{item.promptVersion}</span>
                  ) : null}
                  <span className="inloe-ops-note" style={{ marginTop: 0 }}>
                    {detailText(item)}
                  </span>
                </span>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
