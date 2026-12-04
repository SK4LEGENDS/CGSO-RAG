import { ChatWorkspace } from "@/components/chat/chat-workspace";

export default async function ChatConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ChatWorkspace initialId={id} />;
}
