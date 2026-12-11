import { requireAuth } from "@/lib/api-auth";
import { serviceClient } from "@/lib/server-db";
import { APP_URL, baseHtml, btn, escapeHtml, p, sendEmail } from "@/lib/email";

// POST /api/conferences/application-email { applicationId }: emails an OC
// applicant the decision that was just recorded (decide_oc_application()
// already left them an in-app notification). Only an admin of that conference
// (its MC, or its OCP) may trigger it, and only once a decision exists.
export async function POST(request: Request) {
  const userId = await requireAuth(request);
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const db = serviceClient();
  if (!db) return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY is not set on the server" }, { status: 503 });

  const { applicationId } = await request.json().catch(() => ({})) as { applicationId?: unknown };
  if (typeof applicationId !== "string" || !/^[0-9a-f-]{36}$/i.test(applicationId)) {
    return Response.json({ error: "applicationId is required" }, { status: 400 });
  }

  const { data: app } = await db.from("conference_oc_applications")
    .select("id, conference_id, user_id, status, oc_role_id, decided_at").eq("id", applicationId).maybeSingle();
  if (!app || !app.decided_at) return Response.json({ error: "Not found" }, { status: 404 });
  const { data: conf } = await db.from("conferences").select("id, name, mc_id").eq("id", app.conference_id).maybeSingle();
  if (!conf) return Response.json({ error: "Not found" }, { status: 404 });

  const [{ data: onMc }, { data: ocp }] = await Promise.all([
    db.from("mc_members").select("user_id").eq("mc_id", conf.mc_id).eq("user_id", userId).maybeSingle(),
    db.from("conference_members").select("user_id").eq("conference_id", conf.id).eq("user_id", userId).eq("role", "ocp").maybeSingle(),
  ]);
  if (!onMc && !ocp) return Response.json({ error: "Forbidden" }, { status: 403 });

  const [{ data: role }, { data: who }] = await Promise.all([
    db.from("conference_oc_roles").select("title").eq("id", app.oc_role_id).maybeSingle(),
    db.auth.admin.getUserById(app.user_id as string),
  ]);
  const to = who?.user?.email;
  if (!to) return Response.json({ sent: 0 });

  const title = String(role?.title ?? "the OC");
  const name = String(conf.name);
  const line = {
    accepted: `You were accepted for ${title}. Welcome to the OC!`,
    rejected: `Thank you for applying for ${title}. You weren't selected this time.`,
    interview: `The OC would like to interview you for ${title}.`,
    shortlisted: `Your application for ${title} is shortlisted.`,
  }[app.status as string];
  if (!line) return Response.json({ sent: 0 });

  const link = `${APP_URL}/conferences`;
  const result = await sendEmail({
    to,
    subject: `${name}: your OC application`,
    html: baseHtml(p(escapeHtml(line)) + btn("See your applications", link)),
    text: `${line}\n\n${link}`,
  });
  return Response.json({ sent: result.ok ? 1 : 0 });
}
