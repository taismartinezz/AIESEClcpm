"use client";

import { use, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import { ErrorText, Tabs } from "@/components/lc/ui";
import { NeedsDatabase } from "@/components/ui/TeachingEmpty";
import { isSupabaseConfigured } from "@/lib/supabase";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { APP_NAME } from "@/lib/brand";
import { kindLabel, statusLabel } from "@/lib/conferences";
import { useConference } from "@/components/conferences/useConference";
import OverviewTab from "@/components/conferences/OverviewTab";
import OcTab from "@/components/conferences/OcTab";
import TimelineTab from "@/components/conferences/TimelineTab";
import AgendaTab from "@/components/conferences/AgendaTab";
import SessionsTab from "@/components/conferences/SessionsTab";
import RegistrationTab from "@/components/conferences/RegistrationTab";

type Tab = "overview" | "oc" | "timeline" | "agenda" | "sessions" | "registration";

export default function ConferencePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [version, setVersion] = useState(0);
  const state = useConference(id, version);
  const { conference: c, access } = state;
  const [tab, setTab] = useState<Tab>("overview");
  useDocumentTitle(`${c?.name ?? "Conference"} · ${APP_NAME}`);
  const reload = () => setVersion((v) => v + 1);

  const tabs: { id: Tab; label: string }[] = [
    { id: "overview", label: "Overview" },
    { id: "oc", label: "OC" },
    // The prep plan is the OC's working space.
    ...(access.admin || access.member ? [
      { id: "timeline" as const, label: "Timeline" },
      { id: "agenda" as const, label: "Agenda" },
      { id: "sessions" as const, label: "Sessions" },
      { id: "registration" as const, label: "Registration" },
    ] : []),
  ];

  return (
    <div className="flex flex-col h-full">
      <PageHeader
        title={c?.name ?? "Conference"}
        subtitle={c ? `${kindLabel(c.kind)} · ${c.edition_year} · ${statusLabel(c.status)}` : undefined}
      />
      <div className="flex-1 overflow-auto" style={{ padding: "12px clamp(16px, 3vw, 28px) 28px", maxWidth: 1200, width: "100%" }}>
        {!isSupabaseConfigured ? (
          <NeedsDatabase what="Conferences">Run FallCo, WNCo, SpringCo and the Summer LCP Conference with your OC.</NeedsDatabase>
        ) : !state.loaded ? (
          <div className="animate-pulse" style={{ height: 200, borderRadius: 10, backgroundColor: "var(--color-dimmed-bg)" }} />
        ) : !c ? (
          <>
            <ErrorText>{state.error}</ErrorText>
            <p style={{ fontSize: 14, color: "var(--color-secondary)" }}>This conference doesn&apos;t exist, or it isn&apos;t shared with you.</p>
          </>
        ) : (
          <>
            <Tabs value={tab} onChange={setTab} tabs={tabs} />
            <div style={{ marginTop: 16 }}>
              {tab === "overview" && <OverviewTab state={state} onChanged={reload} />}
              {tab === "oc" && <OcTab state={state} onChanged={reload} />}
              {tab === "timeline" && (access.admin || access.member) && <TimelineTab state={state} />}
              {tab === "agenda" && (access.admin || access.member) && <AgendaTab state={state} />}
              {tab === "sessions" && (access.admin || access.member) && <SessionsTab state={state} />}
              {tab === "registration" && (access.admin || access.member) && <RegistrationTab state={state} onChanged={reload} />}
            </div>
            {!access.admin && !access.member && (
              <p style={{ fontSize: 12, color: "var(--color-secondary)", marginTop: 16 }}>
                You see what&apos;s public about this conference. Apply for the OC or register from Conferences in your LC.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
