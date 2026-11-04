import { requireChatGPTUser } from '../chatgpt-auth';
import ReviewDesk from '../review-desk';

export const dynamic = 'force-dynamic';

export default async function ManualPage() {
  const user = await requireChatGPTUser('/manual');
  return <ReviewDesk viewer={{ name: user.displayName, email: user.email }} initialView="manual" />;
}
