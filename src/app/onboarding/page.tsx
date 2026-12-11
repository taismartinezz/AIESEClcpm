"use client";

import { useState, useEffect, useRef } from "react";
import { APP_NAME } from "@/lib/brand";
import { useRouter } from "next/navigation";
import { Users, BookOpen, Check, Search, Globe2 } from "lucide-react";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { ACTIVE_LC_STORAGE_KEY } from "@/context/ProjectContext";
import { searchInstitutions, type InstitutionResult } from "@/lib/institutions";
import { WorkingHoursEditor } from "@/components/ui/WorkingHoursEditor";
import { ACTIVE_PROMPT_IDS } from "@/lib/mock-data";
import CountryCombobox from "@/components/ui/CountryCombobox";
import { countryByCode } from "@/lib/aiesecCountries";
import { countryFromMc, isLcPresident, lcDisplayName, type ExpaProfile } from "@/lib/expa-profile";
import { lcNameKey } from "@/lib/lcNames";
import BrandLogo from "@/components/ui/BrandLogo";
import { isAppModerator } from "@/lib/postAuthRedirect";
import { authedPost } from "@/lib/api-client";

// ── Types ──────────────────────────────────────────────────────────────────────

type Role = "president" | "member";

// ── Constants ─────────────────────────────────────────────────────────────────

const CREATE_STEPS = 4;   // role, country, LC, time zone
const JOIN_STEPS = 3;     // role, country, EXPA


// ── Shared styles ─────────────────────────────────────────────────────────────

function inputStyle(large: boolean): React.CSSProperties {
  return {
    display: "block",
    width: "100%",
    height: large ? 52 : 44,
    border: "1px solid var(--color-border)",
    borderRadius: 8,
    padding: "0 14px",
    fontFamily: "var(--font-roboto)",
    fontWeight: 400,
    fontSize: large ? 15 : 14,
    color: "var(--color-body)",
    outline: "none",
    boxSizing: "border-box",
    backgroundColor: "var(--color-surface)",
  };
}

const PAGE_WRAP: React.CSSProperties = {
  minHeight: "100dvh",
  backgroundColor: "var(--color-canvas)",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  padding: "24px 16px",
  fontFamily: "var(--font-roboto)",
};

function cardStyle(large: boolean): React.CSSProperties {
  return {
    backgroundColor: "var(--color-surface)",
    border: "1px solid var(--color-border)",
    borderRadius: large ? 14 : 10,
    maxWidth: large ? 720 : 580,
    width: "100%",
    padding: large ? "56px 56px 60px" : "40px 40px 44px",
    boxShadow: "0 4px 24px rgba(2,99,196,0.08)",
  };
}

// ── Sub-components ─────────────────────────────────────────────────────────────

function StepDots({ current, total }: { current: number; total: number }) {
  return (
    <div
      role="progressbar"
      aria-valuenow={current}
      aria-valuemin={1}
      aria-valuemax={total}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        marginBottom: 32,
      }}
    >
      {Array.from({ length: total }).map((_, i) => {
        const num = i + 1;
        const done = num < current;
        const active = num === current;
        return (
          <div key={i} style={{ display: "flex", alignItems: "center" }}>
            {i > 0 && (
              <div style={{ width: 44, height: 1, backgroundColor: "var(--color-border)" }} />
            )}
            <div
              style={{
                width: 10,
                height: 10,
                borderRadius: "50%",
                backgroundColor: done || active ? "var(--color-navy)" : "var(--color-surface)",
                border: done || active ? "none" : "1px solid var(--color-border)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              {done && <Check size={6} color="#fff" strokeWidth={3} />}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 4,
        fontFamily: "var(--font-roboto)",
        fontWeight: 600,
        fontSize: 13,
        color: "var(--color-navy)",
        background: "none",
        border: "none",
        cursor: "pointer",
        padding: 0,
        marginBottom: 20,
      }}
      onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.opacity = "0.7"; }}
      onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.opacity = "1"; }}
    >
      ← Back
    </button>
  );
}

function NavButton({
  onClick,
  disabled,
  style: extraStyle,
  large,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  style?: React.CSSProperties;
  large?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        width: "100%",
        height: large ? 52 : 44,
        backgroundColor: disabled ? "var(--color-border)" : "var(--color-navy)",
        color: "#fff",
        border: "none",
        borderRadius: 8,
        fontFamily: "var(--font-roboto)",
        fontWeight: 700,
        fontSize: large ? 15 : 14,
        cursor: disabled ? "not-allowed" : "pointer",
        transition: "background-color 150ms ease",
        marginTop: large ? 28 : 24,
        ...extraStyle,
      }}
      onMouseEnter={(e) => {
        if (!disabled) (e.currentTarget as HTMLElement).style.backgroundColor = "var(--color-navy-hover)";
      }}
      onMouseLeave={(e) => {
        if (!disabled) (e.currentTarget as HTMLElement).style.backgroundColor = disabled ? "var(--color-border)" : "var(--color-navy)";
      }}
    >
      {children}
    </button>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <p
      style={{
        fontFamily: "var(--font-roboto)",
        fontWeight: 600,
        fontSize: 13,
        color: "var(--color-body)",
        margin: "0 0 6px",
      }}
    >
      {children}
    </p>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <FieldLabel>{label}</FieldLabel>
      {children}
    </div>
  );
}

function TextInput({
  value,
  onChange,
  placeholder,
  type = "text",
  onKeyDown,
  large,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  large?: boolean;
}) {
  return (
    <input
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      style={inputStyle(large ?? false)}
      onKeyDown={onKeyDown}
      onFocus={(e) => { e.currentTarget.style.borderColor = "var(--color-navy)"; }}
      onBlur={(e) => { e.currentTarget.style.borderColor = "var(--color-border)"; }}
    />
  );
}

function SectionTitle({ title, subtitle, large }: { title: string; subtitle?: string; large?: boolean }) {
  return (
    <div style={{ marginBottom: large ? 28 : 24 }}>
      <h2
        style={{
          fontFamily: "var(--font-lora)",
          fontWeight: 700,
          fontSize: large ? 26 : 20,
          color: "var(--color-navy)",
          margin: 0,
          lineHeight: 1.25,
        }}
      >
        {title}
      </h2>
      {subtitle && (
        <p
          style={{
            fontFamily: "var(--font-roboto)",
            fontWeight: 400,
            fontSize: large ? 14 : 13,
            color: "var(--color-secondary)",
            marginTop: 6,
            marginBottom: 0,
            lineHeight: 1.5,
          }}
        >
          {subtitle}
        </p>
      )}
    </div>
  );
}

// ── Supabase sync ─────────────────────────────────────────────────────────────
// Creating an LC: insert the project (DB triggers seed the President/VP/Member
// roles), then join it as president. The president creates departments later.
// Joining an LC: save the profile, then call join_lc_with_code(), which checks the
// code server-side and assigns the invite's role: never a client-chosen one.

async function syncOnboardingToSupabase({
  projectName, institution,
  userName, userRole, inviteCode, enteredInviteCode, bio, inviteEmails,
  timezone, workingHours,
  activePromptIds, customPrompts, countryCode, avatarUrl,
}: {
  projectName: string; institution: string;
  userName: string; userRole: "president" | "member"; inviteCode?: string;
  enteredInviteCode?: string; bio?: string;
  inviteEmails?: { email: string; code: string; roleName?: string }[];
  timezone?: string; workingHours?: Record<string, { start: string; end: string } | null>;
  activePromptIds?: string[]; customPrompts?: { id: string; text: string }[];
  countryCode?: string; avatarUrl?: string | null;
}): Promise<string | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user ?? null;
    if (!user) return null;

    const nameParts = userName.trim().split(/\s+/).filter(Boolean);
    const avatarInitials = nameParts.length === 0 ? "??"
      : nameParts.length === 1 ? nameParts[0][0].toUpperCase()
      : (nameParts[0][0] + nameParts[nameParts.length - 1][0]).toUpperCase();

    // 1. Profile first: joining an LC requires it to exist.
    const profilePayload: Record<string, string> = {
      id: user.id, name: userName, avatar_initials: avatarInitials, avatar_color: "#B4D4E3",
    };
    if (bio) profilePayload.bio = bio;
    if (countryCode) profilePayload.country_code = countryCode;
    if (avatarUrl) profilePayload.avatar_url = avatarUrl;
    if (userRole === "president" && institution) profilePayload.institution = institution;
    const { error: profileError } = await supabase
      .from("user_profiles")
      .upsert(profilePayload, { onConflict: "id" });
    if (profileError) return `Profile save failed: ${profileError.message}`;

    let projectId: string;

    if (userRole === "president") {
      const { data: created, error: createErr } = await supabase
        .from("projects")
        .insert({
          name: projectName, institution, owner_id: user.id, country_code: countryCode || null,
          active_prompt_ids: activePromptIds ?? ACTIVE_PROMPT_IDS,
          custom_prompts: customPrompts ?? [],
        })
        .select("id")
        .single();
      if (createErr || !created) return `Creating the Local Committee failed: ${createErr?.message ?? "unknown error"}`;
      projectId = created.id as string;

      const { data: allRoles, error: rolesErr } = await supabase
        .from("lab_roles").select("id, name, permission_level").eq("project_id", projectId);
      if (rolesErr) return `Loading LC roles failed: ${rolesErr.message}`;
      const roleIdByLevel: Record<string, string> = {};
      const roleIdByName: Record<string, string> = {};
      for (const r of allRoles ?? []) {
        const row = r as { id: string; name: string; permission_level: string };
        if (!roleIdByLevel[row.permission_level]) roleIdByLevel[row.permission_level] = row.id;
        roleIdByName[row.name] = row.id;
      }

      const { error: memberErr } = await supabase
        .from("team_members")
        .insert({ project_id: projectId, user_id: user.id, role: "president", lab_role_id: roleIdByName["President"] ?? null });
      if (memberErr && memberErr.code !== "23505") return `Joining your new LC failed: ${memberErr.message}`;

      // Generic shareable code (joins as Member)
      if (inviteCode) {
        const { error: codeErr } = await supabase.from("invite_codes").insert({
          code: inviteCode, project_id: projectId, created_by: user.id,
          lab_role_id: roleIdByName["Member"] ?? roleIdByLevel["member"] ?? null,
        });
        if (codeErr) console.error("[Sync] generic invite_code insert error:", codeErr.message, codeErr.code);
      }
      // One personal code per invited email, with the role picked for that person
      for (const { email, code, roleName } of inviteEmails ?? []) {
        const resolvedRoleId = (roleName ? roleIdByName[roleName] : null) ?? roleIdByLevel["member"] ?? null;
        const { error: emailCodeErr } = await supabase.from("invite_codes").insert({
          code, project_id: projectId, created_by: user.id, invited_email: email,
          lab_role_id: resolvedRoleId,
        });
        if (emailCodeErr) console.error("[Sync] invite_code insert error:", emailCodeErr.message, emailCodeErr.code);
      }
    } else if (enteredInviteCode) {
      const { data: joined, error: joinErr } = await supabase
        .rpc("join_lc_with_code", { p_code: enteredInviteCode.trim().toUpperCase() });
      if (joinErr || !joined) {
        return `That invite code didn't work: ${joinErr?.message ?? "unknown error"}. Ask your LCP for a new link.`;
      }
      projectId = joined as string;
      if (typeof window !== "undefined") localStorage.removeItem("pendingInviteCode");
    } else {
      return "No invite code provided. Ask your LCP for an invite link.";
    }

    // Open the app on the LC that was just created or joined.
    try { localStorage.setItem(ACTIVE_LC_STORAGE_KEY, projectId); } catch { /* ignore */ }

    // Save timezone + working hours if provided
    if (timezone) {
      await supabase.from("user_settings").upsert(
        { user_id: user.id, timezone, working_hours: workingHours ?? null, updated_at: new Date().toISOString() },
        { onConflict: "user_id" }
      );
    }

    return null;
  } catch (err) {
    console.error("[syncOnboardingToSupabase] unexpected error:", err instanceof Error ? err.message : String(err));
    return `Unexpected error: ${err instanceof Error ? err.message : String(err)}`;
  }
}

// ── Main page ──────────────────────────────────────────────────────────────────

export default function OnboardingPage() {
  const router = useRouter();

  const [step, setStep] = useState(1);
  // Country comes right after choosing create / join (a gate before that path's first screen).
  const [countryCode, setCountryCode] = useState("");
  const [countryConfirmed, setCountryConfirmed] = useState(false);
  const [countryLcs, setCountryLcs] = useState<{ id: string; name: string }[]>([]);
  const [role, setRole] = useState<Role | null>(null);
  // "I'm on the national team (MC)": not an LC role; Continue goes to /mc.
  const [mcChosen, setMcChosen] = useState(false);
  // Details from the person's EXPA profile ("Continue with EXPA"), if any.
  const [expa, setExpa] = useState<ExpaProfile | null>(null);
  // Signed in with EXPA but their LC or MC isn't on the app yet (set by /auth/expa/finish).
  const [expaMissing, setExpaMissing] = useState<{ kind: "lc" | "mc"; name: string } | null>(null);

  // Create-LC step 2
  const [piProjectName, setPiProjectName] = useState("");
  const [piInstitution, setPiInstitution] = useState("");
  const [piUserName, setPiUserName] = useState("");
  const piRoleTitle = "";

  // Join-LC step 2
  const [inviteCode, setInviteCode] = useState("");
  const [resUserName, setResUserName] = useState("");

  // Timezone state (auto-detect)
  const [piTimezone, setPiTimezone] = useState<string>(() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York"; } catch { return "America/New_York"; }
  });
  const [resTimezone] = useState<string>(() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York"; } catch { return "America/New_York"; }
  });

  // University search (create-LC step 2)
  const [institutionQuery, setInstitutionQuery] = useState("");
  const [institutionResults, setInstitutionResults] = useState<InstitutionResult[]>([]);
  const [institutionOpen, setInstitutionOpen] = useState(false);
  const institutionRef = useRef<HTMLDivElement>(null);
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Create-LC step 4 - invite team
  const inviteEmails: string[] = [];
  const emailCodes: Record<string, string> = {};
  const emailRoles: Record<string, string> = {};
  const generatedCode = "";

  // Join-LC step 3 - profile
  const profileNameInput: string | null = null;
  const profileName = profileNameInput ?? resUserName;
  const profileBio = "";

  const [submitting, setSubmitting] = useState(false);
  const [syncError, setSyncError] = useState("");
  const [sessionReady, setSessionReady] = useState(false);
  const checked = useRef(false);

  // Responsive breakpoint: true on screens ≥ 960px
  const [isLarge, setIsLarge] = useState(() => typeof window !== "undefined" && window.innerWidth >= 960);
  useEffect(() => {
    function check() { setIsLarge(window.innerWidth >= 960); }
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  // Guard: session check runs FIRST - nothing renders until this resolves
  useEffect(() => {
    if (checked.current) return;
    checked.current = true;

    async function init() {
      if (!isSupabaseConfigured) {
        if (!localStorage.getItem("aiesec_authed")) { router.replace("/login"); return; }
        const pendingInvite = localStorage.getItem("pendingInviteCode");
        if (pendingInvite) setInviteCode(pendingInvite);
        if (localStorage.getItem("aiesec_project")) { router.replace("/"); return; }
        const signupName = localStorage.getItem("aiesec_signup_name") ?? "";
        if (signupName) {
          setPiUserName(signupName);
          setResUserName(signupName);
          localStorage.removeItem("aiesec_signup_name");
        }
        setSessionReady(true);
        return;
      }

      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { router.push("/login"); return; }

      // Moderators need no LC: their home is /moderation (unless they chose to add an LC).
      if (!new URLSearchParams(window.location.search).has("add") && await isAppModerator()) {
        router.replace("/moderation");
        return;
      }

      // Pre-fill invite code if the member arrived via an invite link
      const pendingInvite = localStorage.getItem("pendingInviteCode");
      if (pendingInvite) {
        setInviteCode(pendingInvite);
        // Auto-detect the join path: skip the choice screen
        setRole("member");
        setStep(2);
      }

      // Pre-fill name from sign-up form, or from the existing profile when an
      // existing user is creating/joining another LC (/onboarding?add=1).
      const { data: existingProfile } = await supabase
        .from("user_profiles").select("name, country_code").eq("id", session.user.id).maybeSingle();
      // Someone adding another LC already told us their country.
      if (existingProfile?.country_code) { setCountryCode(existingProfile.country_code as string); setCountryConfirmed(true); }
      const signupName = localStorage.getItem("aiesec_signup_name") ?? (existingProfile?.name as string | undefined) ?? "";
      if (signupName) {
        setPiUserName(signupName);
        setResUserName(signupName);
        localStorage.removeItem("aiesec_signup_name");
      }

      // Signed up with EXPA: fill in what EXPA knows. (Missing before the EXPA
      // migration runs, or for people who didn't use EXPA: nothing happens.)
      const { data: expaData } = await supabase.rpc("expa_profile");
      const xp = expaData && typeof expaData === "object" && "positions" in expaData ? expaData as ExpaProfile : null;
      if (xp) {
        setExpa(xp);
        if (!signupName && xp.fullName) { setPiUserName(xp.fullName); setResUserName(xp.fullName); }
        const xpCountry = existingProfile?.country_code ? null : countryFromMc(xp.mcName);
        if (xpCountry) { setCountryCode(xpCountry); setCountryConfirmed(true); }
        if (xp.lcName) setPiProjectName(lcDisplayName(xp.lcName));
        if (!pendingInvite && isLcPresident(xp)) setRole("president");
        if (!pendingInvite && xp.placement?.kind === "mc") setMcChosen(true);
      }
      // Back from EXPA after "Continue with EXPA" failed: show why, on that step.
      const expaError = new URLSearchParams(window.location.search).get("expa_error");
      if (expaError) { setRole("member"); setStep(2); setSyncError(expaError); }
      try {
        const missing = sessionStorage.getItem("expa_missing");
        if (missing) { setExpaMissing(JSON.parse(missing)); sessionStorage.removeItem("expa_missing"); }
      } catch { /* storage blocked */ }

      setSessionReady(true);
    }

    init();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Handlers ──────────────────────────────────────────────────────────────

  // LCs already on the app in the chosen country: suggestions for the LC name, and a guard against duplicates.
  useEffect(() => {
    if (!countryCode || !isSupabaseConfigured) return;
    let cancelled = false;
    supabase.rpc("lcs_in_country", { p_country: countryCode })
      .then(({ data }) => { if (!cancelled) setCountryLcs(((data ?? []) as { id: string; name: string }[])); });
    return () => { cancelled = true; };
  }, [countryCode]);

  function handleStep1Continue() {
    if (mcChosen) { router.push("/mc"); return; }
    if (!role) return;
    setStep(2);
  }

  function handlePiStep2Continue() {
    setStep(3); // → timezone step
  }

  // Members join through EXPA: connect it, then /waiting runs join_from_expa().
  async function joinWithExpa() {
    if (submitting) return;
    setSubmitting(true);
    setSyncError("");
    try {
      const { url } = await authedPost<{ url: string }>("/api/expa/connect", { then: "join" });
      window.location.assign(url);
    } catch (e) {
      setSyncError(e instanceof Error ? e.message : String(e));
      setSubmitting(false);
    }
  }

  async function completeOnboarding() {
    if (submitting || !role) return;
    setSubmitting(true);

    let projectName: string;
    let institution: string;
    let userName: string;
    let userRole: "president" | "member";
    let userRoleTitle: string | undefined;

    if (role === "president") {
      projectName   = piProjectName;
      institution   = piInstitution;
      userName      = piUserName;
      userRole      = "president";
      userRoleTitle = piRoleTitle || undefined;
    } else {
      projectName   = "Local Committee";
      institution   = "";
      userName      = profileName || resUserName;
      userRole      = "member";
      userRoleTitle = undefined;
    }

    localStorage.setItem(
      "aiesec_project",
      JSON.stringify({
        id: crypto.randomUUID(),
        name: projectName,
        institution,
        createdAt: new Date().toISOString(),
      }),
    );

    const nameParts = userName.trim().split(/\s+/).filter(Boolean);
    const avatarInitials =
      nameParts.length === 0
        ? "??"
        : nameParts.length === 1
          ? nameParts[0][0].toUpperCase()
          : (nameParts[0][0] + nameParts[nameParts.length - 1][0]).toUpperCase();

    localStorage.setItem(
      "aiesec_user",
      JSON.stringify({
        id: crypto.randomUUID(),
        name: userName,
        role: userRole,
        roleTitle: userRoleTitle,
        institution: institution || undefined,
        avatarInitials,
      }),
    );

    if (role === "president" && generatedCode) {
      localStorage.setItem("aiesec_invite_code", generatedCode);
    }

    if (role === "president" && inviteEmails.length > 0) {
      localStorage.setItem(
        "aiesec_email_invites",
        JSON.stringify(inviteEmails.map((email) => ({ email, code: emailCodes[email] }))),
      );
    }

    // Await Supabase sync so the profile row exists before AppShell loads
    if (isSupabaseConfigured) {
      const syncErr = await syncOnboardingToSupabase({
        avatarUrl: expa?.photoUrl ?? null,
        projectName, institution,
        userName, userRole,
        inviteCode: role === "president" ? generatedCode : undefined,
        enteredInviteCode: role === "member" && inviteCode.length >= 6 ? inviteCode : undefined,
        bio: role === "member" ? profileBio : undefined,
        inviteEmails: role === "president"
          ? inviteEmails.map((email) => ({ email, code: emailCodes[email], roleName: emailRoles[email] ?? "Member" }))
          : undefined,
        timezone: role === "president" ? piTimezone : resTimezone,
        countryCode,
        // No working hours at sign-up: availability comes from Scheduling (and Google Calendar).
        workingHours: undefined,
      });
      if (syncErr) {
        setSyncError(syncErr);
        setSubmitting(false);
        return;
      }

      // Fire invite emails after creating an LC (best-effort)
      if (role === "president" && inviteEmails.length > 0) {
        const { data: { session: piSession } } = await supabase.auth.getSession();
        if (piSession?.access_token) {
          // Fetch the invite_codes we just created to get their IDs
          const { data: createdCodes } = await supabase
            .from("invite_codes")
            .select("id, invited_email")
            .eq("created_by", piSession.user.id)
            .not("invited_email", "is", null)
            .in("invited_email", inviteEmails)
            .is("used_by", null);
          if (createdCodes && createdCodes.length > 0) {
            fetch("/api/invite/send", {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${piSession.access_token}` },
              body: JSON.stringify({ inviteIds: createdCodes.map((c) => c.id) }),
            }).catch(() => {});
          }
        }
      }

      // After account is created, resolve any pending project invite.
      // External invitees get sub_project_members access only - no team_members row added here.
      const pendingToken = localStorage.getItem("pendingProjectInviteToken");
      if (pendingToken) {
        const { data: { session } } = await supabase.auth.getSession();
        const user = session?.user;
        if (user) {
          const { data: invite } = await supabase
            .from("sub_project_invite_codes")
            .select("id, sub_project_id, invited_email, invited_by, status")
            .eq("token", pendingToken)
            .eq("status", "pending")
            .maybeSingle();
          if (invite && (invite.invited_email as string).toLowerCase() === (user.email ?? "").toLowerCase()) {
            await supabase.from("sub_project_members").upsert(
              {
                sub_project_id: invite.sub_project_id as string,
                user_id: user.id,
                joined_at: new Date().toISOString(),
                invited_by: invite.invited_by as string,
              },
              { onConflict: "sub_project_id,user_id", ignoreDuplicates: true }
            );
            await supabase.from("sub_project_invite_codes").update({
              status: "accepted", used_by: user.id, used_at: new Date().toISOString(),
            }).eq("id", invite.id as string);
            localStorage.setItem("aiesec_active_group", invite.sub_project_id as string);
            localStorage.setItem("aiesec_scope_mode", "project");
          }
          localStorage.removeItem("pendingProjectInviteToken");
        }
      }
    }

    // "Go to my workspace": the LC's Dashboard.
    router.push("/");
  }

  if (!sessionReady) return null;

  // ── Step 1: Role selection ─────────────────────────────────────────────────

  if (step === 1) {
    return (
      <div style={PAGE_WRAP}>
        <div style={cardStyle(isLarge)}>
          <StepDots current={1} total={role === "president" ? CREATE_STEPS : JOIN_STEPS} />

          <div style={{ display: "flex", justifyContent: "center", marginBottom: 16 }}>
            <BrandLogo size={40} />
          </div>

          <h1
            style={{
              fontFamily: "var(--font-lora)",
              fontWeight: 700,
              fontSize: isLarge ? 30 : 22,
              color: "var(--color-navy)",
              textAlign: "center",
              margin: "16px 0 8px",
            }}
          >
            Welcome to {APP_NAME}
          </h1>
          <p
            style={{
              fontFamily: "var(--font-roboto)",
              fontWeight: 400,
              fontSize: isLarge ? 15 : 14,
              color: "var(--color-secondary)",
              textAlign: "center",
              margin: "0 0 32px",
            }}
          >
            How would you like to start?
          </p>
          {expa && (
            <p role="status" style={{ fontSize: 13, color: "var(--color-body)", backgroundColor: "var(--color-navy-dim)", borderRadius: 8, padding: "10px 12px", margin: "-16px 0 24px", textAlign: "center" }}>
              We filled in what we could from your EXPA profile{expa.lcName ? ` (${lcDisplayName(expa.lcName)})` : ""}. You can change anything.
            </p>
          )}
          {expaMissing && (
            <p role="status" style={{ fontSize: 13, color: "var(--color-body)", backgroundColor: "var(--color-navy-dim)", borderRadius: 8, padding: "10px 12px", margin: "-16px 0 24px", textAlign: "center" }}>
              {expaMissing.kind === "mc"
                ? `${expaMissing.name || "Your MC"} isn't on ${APP_NAME} yet. Once your MCP sets it up, sign in with EXPA again and you'll join it automatically.`
                : `${lcDisplayName(expaMissing.name) || "Your LC"} isn't on ${APP_NAME} yet. EXPA didn't say which LC it is, so your LCP needs to set it up first. Then sign in with EXPA again and you'll join it automatically.`}
            </p>
          )}

          {/* Role cards */}
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            {(["president", "member", "mc"] as const).map((r) => {
              const selected = r === "mc" ? mcChosen : !mcChosen && role === r;
              return (
                <button
                  key={r}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => { if (r === "mc") { setMcChosen(true); } else { setMcChosen(false); setRole(r); } }}
                  style={{
                    flex: "1 1 200px",
                    minHeight: 140,
                    padding: 24,
                    backgroundColor: selected ? "var(--color-navy-dim)" : "var(--color-surface)",
                    border: `${selected ? 2 : 1}px solid ${selected ? "var(--color-navy)" : "var(--color-border)"}`,
                    borderRadius: 10,
                    cursor: "pointer",
                    textAlign: "left",
                    display: "flex",
                    flexDirection: "column",
                    gap: 0,
                    transition: "border-color 150ms ease, background-color 150ms ease",
                  }}
                >
                  {r === "president" ? (
                    <Users size={28} color="var(--color-navy)" />
                  ) : r === "member" ? (
                    <BookOpen size={28} color="var(--color-navy)" />
                  ) : (
                    <Globe2 size={28} color="var(--color-navy)" />
                  )}
                  <span
                    style={{
                      fontFamily: "var(--font-lora)",
                      fontWeight: 600,
                      fontSize: 15,
                      color: "var(--color-navy)",
                      display: "block",
                      marginTop: 12,
                    }}
                  >
                    {r === "president" ? "Create a Local Committee" : r === "member" ? "Join an LC" : "I'm on the national team (MC)"}
                  </span>
                  <span
                    style={{
                      fontFamily: "var(--font-roboto)",
                      fontWeight: 400,
                      fontSize: 13,
                      color: "var(--color-secondary)",
                      lineHeight: 1.5,
                      display: "block",
                      marginTop: 6,
                    }}
                  >
                    {r === "president"
                      ? "I'm the LCP (or setting things up for them) and want a workspace for our LC."
                      : r === "member"
                        ? "I've got an invite link or code from my LCP."
                        : "See every LC's numbers side by side. Set up your MC, or join with a code from your MCP."}
                  </span>
                </button>
              );
            })}
          </div>

          <NavButton large={isLarge} onClick={handleStep1Continue} disabled={!role && !mcChosen}>
            Continue
          </NavButton>
        </div>
      </div>
    );
  }

  // ── Step 2A: President creates the LC ────────────────────────────────────────────

  if (step >= 2 && !countryConfirmed) {
    return (
      <div style={PAGE_WRAP}>
        <div style={cardStyle(isLarge)}>
          <BackButton onClick={() => setStep(1)} />
          <StepDots current={2} total={role === "president" ? CREATE_STEPS : JOIN_STEPS} />
          <SectionTitle
            large={isLarge}
            title="Where is your LC?"
            subtitle="Pick the country of your AIESEC entity. You can change it later in Settings."
          />
          <Field label="Country">
            <CountryCombobox value={countryCode} onChange={setCountryCode} large={isLarge} autoFocus />
          </Field>
          <NavButton large={isLarge} onClick={() => setCountryConfirmed(true)} disabled={!countryCode}>
            Continue
          </NavButton>
        </div>
      </div>
    );
  }

  if (step === 2 && role === "president") {
    const typed = piProjectName.trim().toLowerCase();
    // Same comparison as the database: case, accents and "AIESEC in" don't matter.
    const existingLc = (typed && countryLcs.find((l) => lcNameKey(l.name) === lcNameKey(typed) && lcNameKey(typed) !== "")) || null;
    const lcSuggestions = typed ? countryLcs.filter((l) => l.name.toLowerCase().includes(typed) && l !== existingLc).slice(0, 5) : countryLcs.slice(0, 5);
    const canContinue =
      piProjectName.trim().length > 0 &&
      piUserName.trim().length > 0 &&
      !existingLc;

    return (
      <div style={PAGE_WRAP}>
        <div style={cardStyle(isLarge)}>
          <BackButton onClick={() => setCountryConfirmed(false)} />
          <StepDots current={3} total={CREATE_STEPS} />
          <SectionTitle
            large={isLarge}
            title="Set up your Local Committee"
            subtitle="You can change these later in Settings."
          />

          <Field label="Local Committee name">
            <TextInput large={isLarge} value={piProjectName} onChange={setPiProjectName} placeholder="e.g. AIESEC in Lisbon" />
            {/* LCs already here in this country: pick one to join it instead of creating a copy. */}
            {!existingLc && lcSuggestions.length > 0 && (
              <div role="group" aria-label={`LCs already on ${APP_NAME}`} style={{ marginTop: 8 }}>
                <p style={{ fontSize: 12, color: "var(--color-secondary)", margin: "0 0 4px" }}>Already here in {countryByCode(countryCode)?.name}:</p>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {lcSuggestions.map((l) => (
                    <button key={l.id} type="button" onClick={() => setPiProjectName(l.name)}
                      style={{ fontSize: 12, padding: "4px 10px", borderRadius: 14, border: "1px solid var(--color-border)", background: "var(--color-surface)", color: "var(--color-navy)", cursor: "pointer" }}>
                      {l.name}
                    </button>
                  ))}
                </div>
                <p style={{ fontSize: 11, color: "var(--color-secondary)", margin: "6px 0 0" }}>Yours isn&apos;t listed? Type its name to add it.</p>
              </div>
            )}
            {existingLc && (
              <div role="status" style={{ marginTop: 8, padding: "10px 12px", borderRadius: 8, backgroundColor: "var(--color-navy-dim)", fontSize: 13, color: "var(--color-body)" }}>
                <strong>{existingLc.name}</strong> is already on {APP_NAME}. Ask its president for an invite link, or join with your code.
                <button type="button" onClick={() => setRole("member")}
                  style={{ display: "block", marginTop: 6, fontSize: 13, fontWeight: 600, color: "var(--color-navy)", background: "none", border: "none", padding: 0, cursor: "pointer", textDecoration: "underline" }}>
                  I have an invite code
                </button>
              </div>
            )}
          </Field>

          {/* Institution search */}
          <Field label="University (optional)">
            <div ref={institutionRef} style={{ position: "relative" }}>
              <div style={{ position: "relative" }}>
                <Search size={14} color="var(--color-secondary)" style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }} />
                <input
                  type="text"
                  value={institutionQuery || piInstitution}
                  onChange={(e) => {
                    const v = e.target.value;
                    setInstitutionQuery(v);
                    setPiInstitution(v);
                    setInstitutionOpen(true);
                    if (searchTimeout.current) clearTimeout(searchTimeout.current);
                    searchTimeout.current = setTimeout(async () => {
                      const results = await searchInstitutions(v);
                      setInstitutionResults(results);
                    }, 300);
                  }}
                  onFocus={() => { if (piInstitution) setInstitutionOpen(true); }}
                  placeholder="Search your university"
                  style={{ ...inputStyle(isLarge), paddingLeft: 34 }}
                  onBlur={() => setTimeout(() => setInstitutionOpen(false), 150)}
                />
              </div>
              {institutionOpen && institutionResults.length > 0 && (
                <div style={{
                  position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, zIndex: 50,
                  backgroundColor: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 8,
                  boxShadow: "0 4px 16px rgba(2,99,196,0.1)", maxHeight: 200, overflowY: "auto",
                }}>
                  {institutionResults.map((r) => (
                    <button
                      key={r.key}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setPiInstitution(r.name);
                        setInstitutionQuery("");
                        setInstitutionOpen(false);
                        setInstitutionResults([]);
                      }}
                      style={{
                        display: "flex", flexDirection: "column", width: "100%", padding: "10px 14px",
                        border: "none", backgroundColor: "transparent", textAlign: "left", cursor: "pointer",
                        borderBottom: "1px solid var(--color-border)",
                      }}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.backgroundColor = "var(--color-canvas)"; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"; }}
                    >
                      <span style={{ fontSize: 13, color: "var(--color-body)", fontFamily: "var(--font-roboto)" }}>{r.name}</span>
                      <span style={{ fontSize: 11, color: "var(--color-secondary)" }}>{r.country}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Field>

          <Field label="Your name">
            <TextInput large={isLarge} value={piUserName} onChange={setPiUserName} placeholder="Full name" />
          </Field>

          <NavButton large={isLarge} onClick={handlePiStep2Continue} disabled={!canContinue}>
            Continue
          </NavButton>
        </div>
      </div>
    );
  }

  // ── Step 3A: President time zone ────────────────────────────────────────────────────

  if (step === 3 && role === "president") {
    return (
      <div style={PAGE_WRAP}>
        <div style={cardStyle(isLarge)}>
          <BackButton onClick={() => setStep(2)} />
          <StepDots current={4} total={CREATE_STEPS} />
          <SectionTitle
            large={isLarge}
            title="Your time zone"
            subtitle="So reminders, the weekly email and tabling times show in your time. You can connect Google Calendar later in the Calendar."
          />
          <WorkingHoursEditor
            timezone={piTimezone}
            onTimezoneChange={setPiTimezone}
            showDetectedBanner
            hideWorkingHours
          />
          <NavButton large={isLarge} onClick={completeOnboarding} disabled={submitting}>
            {submitting ? "Setting up your LC…" : "Create my LC"}
          </NavButton>
          {syncError && <p role="alert">{syncError}</p>}
          <p style={{ fontFamily: "var(--font-roboto)", fontSize: 12, color: "var(--color-secondary)", margin: "12px 0 0" }}>
            Your team joins with Continue with EXPA: no invite codes. Each one lands in their department with their EXPA role.
          </p>
        </div>
      </div>
    );
  }

  // ── Step 2B: Member enters invite code ─────────────────────────────────

  if (step === 2 && role === "member") {
    return (
      <div style={PAGE_WRAP}>
        <div style={cardStyle(isLarge)}>
          <BackButton onClick={() => setCountryConfirmed(false)} />
          <StepDots current={3} total={JOIN_STEPS} />
          <SectionTitle
            large={isLarge}
            title="Join your LC with EXPA"
            subtitle="No codes: EXPA tells us your LC and your role. If EXPA shows no position for you, your LCP lets you in."
          />
          <NavButton large={isLarge} onClick={joinWithExpa} disabled={submitting}>
            {submitting ? "Opening EXPA…" : "Continue with EXPA"}
          </NavButton>
          {syncError && <p role="alert">{syncError}</p>}
        </div>
      </div>
    );
  }

  return null;
}
