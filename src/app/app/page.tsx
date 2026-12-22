import Workspace from "@/components/Workspace";
import Conversation from "@/components/Conversation";

export default async function AppPage({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  const { mode } = await searchParams;
  return mode ? <Workspace key={mode} /> : <Conversation />;
}
