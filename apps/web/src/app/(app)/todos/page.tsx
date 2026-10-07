import { redirect } from 'next/navigation';

/** Action items belong to their source transcript, not a standalone todo tool. */
export default function TodosPage() {
  redirect('/sessions');
}
