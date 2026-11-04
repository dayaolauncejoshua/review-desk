import { requireChatGPTUser } from '../chatgpt-auth';
import ReviewDesk from '../review-desk';

export const dynamic = 'force-dynamic';

export default async function DemoPage() {
  const user = await requireChatGPTUser('/demo');
  return <ReviewDesk viewer={{ name: user.displayName, email: user.email }} demoMode />;
}
