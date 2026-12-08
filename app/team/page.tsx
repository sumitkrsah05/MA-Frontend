import type { Metadata } from "next";
import { TeamPage } from "@/components/team/pages";

export const metadata: Metadata = { title: "Team" };

export default function Page() {
  return <TeamPage />;
}
