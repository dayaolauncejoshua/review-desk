import { requireChatGPTUser } from './chatgpt-auth';
import ReviewDesk from './review-desk';
export const dynamic = 'force-dynamic';
export default async function Home() {
  const user = await requireChatGPTUser('/');
  return <ReviewDesk viewer={{ name: user.displayName, email: user.email }} />;
}
