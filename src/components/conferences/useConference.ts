"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { ConferenceKind, ConferenceStatus } from "@/lib/conferences";

export interface Conference {
  id: string; mc_id: string; kind: ConferenceKind; name: string; edition_year: number;
  starts_on: string | null; ends_on: string | null; venue: string | null; project_id: string | null; status: ConferenceStatus;
  // Identity (phase 2)
  main_message?: string | null; audience_insight?: string | null;
  objective_operational?: string | null; objective_educational?: string | null; objective_cultural?: string | null;
  // Registration settings (phase 4)
  fee_amount?: number | null; fee_currency?: string | null; service_charge_pct?: number | null;
  payment_deadline?: string | null; registration_open?: boolean | null;
}

export interface OcRole { id: string; key: string | null; title: string; description: string | null; seats: number; sort_order: number }
export interface Person { user_id: string; name: string | null; avatar_initials: string | null; avatar_color: string | null; role: "ocp" | "oc" | "facilitator"; oc_role_id: string | null; oc_role: string | null; lc_name: string | null }

export interface ConferenceAccess {
  /** MC member of its MC, or its OCP. */
  admin: boolean;
  /** On its OC or a facilitator. */
  member: boolean;
  /** Their OC role's key (agenda, finance…). */
  roleKey: string | null;
  userId: string | null;
}

export interface ConferenceState {
  conference: Conference | null;
  roles: OcRole[];
  people: Person[];
  access: ConferenceAccess;
  loaded: boolean;
  error: string | null;
}

/** A conference, its OC roles and people, and what the viewer may do. Bump `version` to reload. */
export function useConference(id: string, version = 0): ConferenceState {
  const [state, setState] = useState<ConferenceState>({
    conference: null, roles: [], people: [], loaded: false, error: null,
    access: { admin: false, member: false, roleKey: null, userId: null },
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const [conf, roles, admin, member, key, people] = await Promise.all([
        supabase.from("conferences").select("*").eq("id", id).maybeSingle(),
        supabase.from("conference_oc_roles").select("id, key, title, description, seats, sort_order").eq("conference_id", id).order("sort_order"),
        supabase.rpc("is_conference_admin", { p_conference_id: id }),
        supabase.rpc("is_conference_member", { p_conference_id: id }),
        supabase.rpc("conference_role_key", { p_conference_id: id }),
        supabase.rpc("conference_people", { p_conference_id: id }),
      ]);
      if (cancelled) return;
      setState({
        conference: (conf.data as Conference | null) ?? null,
        roles: (roles.data ?? []) as OcRole[],
        people: (Array.isArray(people.data) ? people.data : []) as Person[],
        access: {
          admin: admin.data === true, member: member.data === true,
          roleKey: typeof key.data === "string" ? key.data : null, userId: session?.user?.id ?? null,
        },
        loaded: true,
        error: conf.error?.message ?? null,
      });
    })();
    return () => { cancelled = true; };
  }, [id, version]);

  return state;
}
