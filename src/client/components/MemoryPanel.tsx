import React from 'react';

import { clearMemory, fetchMemory, saveMemory } from '../api';

const MAX_ENTRIES = 50;
const MAX_TEXT_LEN = 500;

interface DraftEntry {
  id?: string;
  text: string;
  source: 'manual' | 'auto';
}

export function MemoryPanel() {
  const [loaded, setLoaded] = React.useState(false);
  const [enabled, setEnabled] = React.useState(true);
  const [entries, setEntries] = React.useState<DraftEntry[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [note, setNote] = React.useState('');

  const load = React.useCallback(() => {
    setError('');
    fetchMemory()
      .then((memory) => {
        setEnabled(memory.enabled);
        setEntries(
          memory.entries.map((entry) => ({
            id: entry.id,
            text: entry.text,
            source: entry.source ?? 'manual',
          }))
        );
        setLoaded(true);
      })
      .catch((reason: unknown) => {
        setLoaded(true);
        setError(reason instanceof Error ? reason.message : String(reason));
      });
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  const updateEntry = (index: number, text: string): void => {
    setEntries((current) =>
      current.map((entry, at) => (at === index ? { ...entry, text } : entry))
    );
  };

  const removeEntry = (index: number): void => {
    setEntries((current) => current.filter((_, at) => at !== index));
  };

  const addEntry = (): void => {
    setEntries((current) =>
      current.length >= MAX_ENTRIES
        ? current
        : [...current, { text: '', source: 'manual' }]
    );
  };

  const save = async (): Promise<void> => {
    const cleaned = entries
      .map((entry) => ({ id: entry.id, text: entry.text.trim() }))
      .filter((entry) => entry.text.length > 0);
    if (cleaned.some((entry) => entry.text.length > MAX_TEXT_LEN)) {
      setError(`单条记忆不能超过 ${MAX_TEXT_LEN} 字`);
      return;
    }
    setBusy(true);
    setError('');
    setNote('');
    try {
      const memory = await saveMemory(enabled, cleaned);
      setEnabled(memory.enabled);
      setEntries(
        memory.entries.map((entry) => ({
          id: entry.id,
          text: entry.text,
          source: entry.source ?? 'manual',
        }))
      );
      setNote(`已保存并同步到网关（${memory.entries.length} 条）`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const clear = async (): Promise<void> => {
    if (!window.confirm('确定清空全部记忆？该操作会立即同步到网关。')) return;
    setBusy(true);
    setError('');
    setNote('');
    try {
      await clearMemory();
      setEntries([]);
      setNote('已清空并同步到网关');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  if (!loaded) {
    return <div className="inloe-ops">{error || '正在加载记忆…'}</div>;
  }

  return (
    <div className="inloe-memory">
      <p className="inloe-memory-desc">
        记忆按账号单独保存在网关（仅文本、不落凭据），对话开始前注入给模型；「自动汇总」条目由系统根据对话提炼维护。
      </p>
      <label className="inloe-check inloe-memory-toggle">
        <input
          type="checkbox"
          checked={enabled}
          disabled={busy}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        <span>
          启用上下文记忆
          <small>关闭后暂停注入，内容仍保留在网关。</small>
        </span>
      </label>
      {entries.map((entry, index) => (
        <div className="inloe-memory-entry" key={entry.id ?? `new-${index}`}>
          <textarea
            value={entry.text}
            rows={2}
            maxLength={MAX_TEXT_LEN}
            placeholder="例如：我偏好简洁的中文回答；我正在负责的项目是……"
            onChange={(event) => updateEntry(index, event.target.value)}
          />
          <div className="inloe-memory-entry-foot">
            <span>
              {entry.source === 'auto' ? (
                <em className="inloe-memory-auto">自动汇总</em>
              ) : null}
              {entry.text.length}/{MAX_TEXT_LEN}
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => removeEntry(index)}
            >
              删除
            </button>
          </div>
        </div>
      ))}
      <div className="inloe-memory-actions">
        <button
          type="button"
          className="inloe-memory-add"
          disabled={busy || entries.length >= MAX_ENTRIES}
          onClick={addEntry}
        >
          添加一条
        </button>
        <span className="inloe-memory-spacer" />
        <button
          type="button"
          disabled={busy || entries.length === 0}
          onClick={() => void clear()}
        >
          清空
        </button>
        <button
          type="button"
          className="inloe-save"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? '同步中…' : '保存并同步'}
        </button>
      </div>
      {note ? <div className="inloe-ops-note">{note}</div> : null}
      {error ? <div className="inloe-ops-note error">{error}</div> : null}
    </div>
  );
}
