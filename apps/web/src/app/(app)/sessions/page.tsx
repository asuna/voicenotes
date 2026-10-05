import { getDictionary } from '@/lib/prefs';

export const metadata = { title: 'Voice Sessions' };

export default async function SessionsPage() {
  const dict = await getDictionary();
  return (
    <>
      <h1 className="page-title">{dict.sessions.title}</h1>
      <p className="empty-state">{dict.sessions.empty}</p>
    </>
  );
}
