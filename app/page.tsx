import { Suspense } from "react";
import { ChatScreen } from "@/components/team/chat";

/** The chat: conversations, the open conversation (`?c=<id>`), and the run inspector. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <ChatScreen />
    </Suspense>
  );
}
