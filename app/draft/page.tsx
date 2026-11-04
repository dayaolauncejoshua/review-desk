import { requireChatGPTUser } from '../chatgpt-auth';
import ReviewDesk from '../review-desk';

export const dynamic = 'force-dynamic';

export default async function DraftTestingPage() {
  const user = await requireChatGPTUser('/draft');
  return <ReviewDesk viewer={{ name: user.displayName, email: user.email }} draftMode />;
}
