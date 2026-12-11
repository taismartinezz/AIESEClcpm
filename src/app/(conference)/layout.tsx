import type { Metadata } from "next";
import ConferenceShell from "@/components/conferences/ConferenceShell";
import { ThemeProvider } from "@/context/ThemeContext";

export const metadata: Metadata = { title: "Conference" };

// A conference has its own space: its OC comes from several LCs and the MC.
export default function ConferenceLayout({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <ConferenceShell>{children}</ConferenceShell>
    </ThemeProvider>
  );
}
