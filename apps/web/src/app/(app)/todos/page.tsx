import { redirect } from 'next/navigation';

/**
 * The standalone action-items page was folded into the sessions workspace
 * (reading pane → 待办 tab). This route only forwards.
 */
export default function LegacyTodosPage() {
  redirect('/sessions');
}
