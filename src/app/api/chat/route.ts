import { convertToModelMessages, stepCountIs, streamText, type UIMessage } from "ai";
import { getUserFromRequest } from "@/lib/domain/auth";
import { makeTools, model, systemPrompt } from "@/lib/agent";

export const maxDuration = 60;

export async function POST(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { messages }: { messages: UIMessage[] } = await req.json();
  const last = [...messages].reverse().find((m) => m.role === "user");
  const lastText = (last?.parts ?? [])
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join(" ");

  const result = streamText({
    model: model(),
    system: systemPrompt(user),
    messages: await convertToModelMessages(messages),
    tools: makeTools(user, { previewed: new Set(), lastUserText: () => lastText }),
    stopWhen: stepCountIs(6),
  });
  return result.toUIMessageStreamResponse();
}