import type { Dictionary } from '@/lib/i18n';
import { SelectCombobox } from '@/components/ui/select-combobox';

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
    <form method="get" action="/sessions" className="session-filter">
      <div className="filter-fields">
        <div className="field filter-search">
          <label htmlFor="session-search">{labels.search}</label>
          <input id="session-search" type="search" name="q" defaultValue={current.q ?? ''} placeholder={labels.search} />
        </div>
        <div className="field">
          <label htmlFor="session-tag">{labels.tag}</label>
          <SelectCombobox
            id="session-tag"
            name="tagId"
            defaultValue={current.tagId ?? ''}
            ariaLabel={labels.tag}
            testId="session-tag"
            options={[
              { value: '', label: labels.allTags },
              ...tags.map((tag) => ({ value: tag.id, label: tag.name })),
            ]}
          />
        </div>
        <div className="field">
          <label htmlFor="session-from">{labels.from}</label>
          <input id="session-from" type="date" name="dateFrom" defaultValue={current.dateFrom ?? ''} />
        </div>
        <div className="field">
          <label htmlFor="session-to">{labels.to}</label>
          <input id="session-to" type="date" name="dateTo" defaultValue={current.dateTo ?? ''} />
        </div>
        <button type="submit" className="btn btn-primary">{labels.apply}</button>
      </div>
    </form>
  );
}

const zhLabels = {
  search: '搜索标题、转录或摘要',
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
