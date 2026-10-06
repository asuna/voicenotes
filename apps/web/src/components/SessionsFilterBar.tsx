import { getDictionary } from '@/lib/prefs';
import type { Dictionary } from '@/lib/i18n';

/**
 * Server-rendered GET form: search box, tag filter, and date range — every
 * control is keyboard-operable and the submit works without JavaScript.
 */
export async function SessionsFilterBar({
  dict,
  tags,
  current,
}: {
  dict: Dictionary;
  tags: Array<{ id: string; name: string }>;
  current: { q?: string; tagId?: string; dateFrom?: string; dateTo?: string };
}) {
  const { getLocale } = await import('@/lib/prefs');
  const locale = await getLocale();
  void dict;
  const labels = locale === 'zh' ? zhLabels : enLabels;

  return (
    <form method="get" action="/sessions" className="session-filter" style={{ marginBottom: '1rem' }}>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          type="search"
          name="q"
          defaultValue={current.q ?? ''}
          placeholder={labels.search}
          aria-label={labels.search}
          style={{ flex: '1 1 12rem', maxWidth: '22rem' }}
        />
        <select name="tagId" defaultValue={current.tagId ?? ''} aria-label={labels.tag}>
          <option value="">{labels.allTags}</option>
          {tags.map((tag) => (
            <option key={tag.id} value={tag.id}>
              {tag.name}
            </option>
          ))}
        </select>
        <input
          type="date"
          name="dateFrom"
          defaultValue={current.dateFrom ?? ''}
          aria-label={labels.from}
        />
        <input type="date" name="dateTo" defaultValue={current.dateTo ?? ''} aria-label={labels.to} />
        <button type="submit" className="btn btn-primary">
          {labels.apply}
        </button>
      </div>
    </form>
  );
}

const zhLabels = {
  search: '搜索标题、转录或纪要',
  tag: '按标签',
  allTags: '全部标签',
  from: '开始日期',
  to: '结束日期',
  apply: '筛选',
};

const enLabels = {
  search: 'Search title, transcript, or note',
  tag: 'By tag',
  allTags: 'All tags',
  from: 'From',
  to: 'To',
  apply: 'Filter',
};
