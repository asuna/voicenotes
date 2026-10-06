import { apiFetch } from '@/lib/api-server';
import { getDictionary } from '@/lib/prefs';
import { TodosView } from '@/components/TodosView';

export const metadata = { title: 'Action Items' };

export default async function TodosPage() {
  const dict = await getDictionary();
  const response = await apiFetch('/api/action-items');
  const items = response?.ok
    ? ((await response.json()) as {
        items: Array<{
          id: string;
          voiceSessionId: string;
          text: string;
          dueDate: string;
          completed: boolean;
          assigneeName: string | null;
          sessionTitle: string;
        }>;
      }).items
    : [];

  return <TodosView dict={dict} initial={items} />;
}
