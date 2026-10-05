import { getDictionary } from '@/lib/prefs';

export const metadata = { title: 'Action Items' };

export default async function TodosPage() {
  const dict = await getDictionary();
  return (
    <>
      <h1 className="page-title">{dict.todos.title}</h1>
      <p className="empty-state">{dict.todos.empty}</p>
    </>
  );
}
