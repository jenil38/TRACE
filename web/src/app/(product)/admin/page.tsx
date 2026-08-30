"use client";

import * as React from "react";
import Link from "next/link";
import {
  Check,
  KeyRound,
  Lock,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
  UserPlus,
} from "lucide-react";
import {
  api,
  type AdminUserDto,
  type OrgSettingsDto,
  type PromptVersionDto,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime, formatPercent, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/primitives/badge";
import { Button } from "@/components/primitives/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/primitives/dialog";
import { Field, Input, Segmented, Switch, Textarea } from "@/components/primitives/controls";
import { Tooltip } from "@/components/primitives/tooltip";
import { useToast } from "@/components/primitives/toast";
import { Panel, SectionHeading } from "@/components/data/panel";
import { PageTransition } from "@/components/motion/primitives";
import { EmptyState, ErrorState, SkeletonRows } from "@/components/feedback/states";
import { useAction, useResource } from "@/hooks/use-resource";

type Tab = "users" | "roles" | "prompts" | "settings" | "retention";

const TABS: { value: Tab; label: string }[] = [
  { value: "users", label: "Users" },
  { value: "roles", label: "Roles" },
  { value: "prompts", label: "Prompts" },
  { value: "settings", label: "Settings" },
  { value: "retention", label: "Retention" },
];

const ROLES = ["ADMIN", "REVIEWER", "ANALYST", "READ_ONLY"] as const;

export default function AdminPage() {
  const { can } = useAuth();
  const [tab, setTab] = React.useState<Tab>("users");

  const allowed = can("org:manage_users") || can("org:manage_settings");

  if (!allowed) {
    return (
      <PageTransition className="h-full overflow-y-auto">
        <div className="mx-auto max-w-3xl p-6">
          <Panel flush>
            <EmptyState
              icon={Lock}
              title="Administration not available"
              description="These controls change what everyone else in the organisation can do, so they are restricted to admins."
              action={
                <Button asChild size="sm" variant="secondary">
                  <Link href="/command-center">Back to command center</Link>
                </Button>
              }
            />
          </Panel>
        </div>
      </PageTransition>
    );
  }

  return (
    <PageTransition className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[90rem] space-y-4 p-4 lg:p-6">
        <SectionHeading
          level={1}
          eyebrow="Organisation"
          title="Administration"
          description="Every change here is written to the security log with the value before and after."
          actions={
            <Segmented label="Admin section" value={tab} onChange={setTab} options={TABS} />
          }
        />

        {tab === "users" && <UsersSection />}
        {tab === "roles" && <RolesSection />}
        {tab === "prompts" && <PromptsSection />}
        {tab === "settings" && <SettingsSection />}
        {tab === "retention" && <RetentionSection />}
      </div>
    </PageTransition>
  );
}

/* ------------------------------------------------------------------ users -- */

function UsersSection() {
  const users = useResource(() => api.adminUsers(), []);
  const { toast } = useToast();

  return (
    <Panel
      eyebrow="Access"
      title={`Users · ${(users.data ?? []).length}`}
      description="Role decides permissions; authority limit caps the settlement value a reviewer can commit."
      actions={<CreateUserDialog onCreated={users.reload} />}
      flush
    >
      {users.error ? (
        <div className="p-3.5">
          <ErrorState
            title="Could not load users"
            description={users.error.message}
            onRetry={users.reload}
          />
        </div>
      ) : users.initial ? (
        <div className="p-3.5">
          <SkeletonRows rows={4} height="h-14" />
        </div>
      ) : (
        <ul className="divide-y divide-line-subtle">
          {users.data!.map((u) => (
            <li key={u.id}>
              <UserRow
                user={u}
                onChanged={users.reload}
                onError={(m) =>
                  toast({ tone: "warning", title: "Refused", description: m })
                }
              />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function UserRow({
  user,
  onChanged,
  onError,
}: {
  user: AdminUserDto;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const { toast } = useToast();
  const [limit, setLimit] = React.useState(String(user.authorityLimit));
  const dirty = Number(limit) !== user.authorityLimit;

  const update = useAction(
    (payload: Record<string, unknown>) => api.updateUser(user.id, payload),
    {
      onSuccess: () => {
        toast({ tone: "success", title: `${user.name} updated` });
        onChanged();
      },
      onError: (e) => onError(e.message),
    },
  );

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-2.5">
      <span
        className="flex size-7 shrink-0 items-center justify-center rounded-sm border border-line bg-surface-3 font-mono text-2xs text-ink-secondary"
        aria-hidden
      >
        {user.initials}
      </span>

      <div className="min-w-[12rem] flex-1">
        <p className="flex items-center gap-2 text-sm text-ink">
          {user.name}
          {!user.isActive && <Badge tone="critical">disabled</Badge>}
        </p>
        <p className="truncate font-mono text-2xs text-ink-tertiary">
          {user.email}
          {user.lastLoginAt
            ? ` · last seen ${relativeTime(user.lastLoginAt, new Date())}`
            : " · never signed in"}
        </p>
      </div>

      <div
        role="radiogroup"
        aria-label={`Role for ${user.name}`}
        className="flex flex-wrap gap-1"
      >
        {ROLES.map((r) => (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={user.role === r}
            disabled={update.pending}
            onClick={() => user.role !== r && update.run({ role: r })}
            className={cn(
              "rounded-xs border px-1.5 py-0.5 font-mono text-2xs uppercase transition-colors",
              user.role === r
                ? "border-accent/50 bg-accent/[0.08] text-ink"
                : "border-line bg-surface-2 text-ink-tertiary hover:text-ink",
            )}
          >
            {r.replace("_", " ")}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-1.5">
        <Tooltip content="Maximum settlement value this user may commit">
          <Input
            mono
            inputMode="decimal"
            className="h-7 w-28 text-xs"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            aria-label={`Authority limit for ${user.name}`}
          />
        </Tooltip>
        {dirty && (
          <Button
            size="icon-sm"
            variant="primary"
            aria-label="Save authority limit"
            disabled={update.pending}
            onClick={() => update.run({ authorityLimit: Number(limit) })}
          >
            <Save />
          </Button>
        )}
        <Button
          size="xs"
          variant="ghost"
          disabled={update.pending}
          onClick={() => update.run({ isActive: !user.isActive })}
        >
          {user.isActive ? "Disable" : "Enable"}
        </Button>
      </div>
    </div>
  );
}

function CreateUserDialog({ onCreated }: { onCreated: () => void }) {
  const { toast } = useToast();
  const [open, setOpen] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [name, setName] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [role, setRole] = React.useState<string>("ANALYST");

  const create = useAction(
    () =>
      api.createUser({
        email: email.trim().toLowerCase(),
        displayName: name.trim(),
        password,
        role,
      }),
    {
      onSuccess: (u) => {
        toast({ tone: "success", title: `${u.name} added`, description: u.email });
        setOpen(false);
        setEmail("");
        setName("");
        setPassword("");
        onCreated();
      },
      onError: (e) =>
        toast({ tone: "warning", title: "Could not create user", description: e.message }),
    },
  );

  const invalid =
    !email.includes("@") || name.trim().length < 1 || password.length < 10;

  return (
    <>
      <Button size="xs" variant="secondary" onClick={() => setOpen(true)}>
        <UserPlus />
        Add user
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add a user</DialogTitle>
            <DialogDescription>
              The account is created active with the role you pick. Passwords are
              hashed with argon2id and never stored or logged in the clear.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-4 py-3">
            <Field label="Name" htmlFor="new-name" required>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Email" htmlFor="new-email" required>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Field
              label="Initial password"
              htmlFor="new-password"
              required
              hint="At least 10 characters."
            >
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <div className="space-y-1.5">
              <span className="label-micro" id="new-user-role">Role</span>
              <div
                role="radiogroup"
                aria-labelledby="new-user-role"
                className="flex flex-wrap gap-1.5"
              >
                {ROLES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="radio"
                    aria-checked={role === r}
                    onClick={() => setRole(r)}
                    className={cn(
                      "rounded-xs border px-2 py-1 text-xs transition-colors",
                      role === r
                        ? "border-accent/50 bg-accent/[0.08] text-ink"
                        : "border-line bg-surface-2 text-ink-secondary hover:text-ink",
                    )}
                  >
                    {r.replace("_", " ").toLowerCase()}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button size="sm" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button
              size="sm"
              variant="primary"
              disabled={invalid || create.pending}
              onClick={() => create.run()}
            >
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/* ------------------------------------------------------------------ roles -- */

function RolesSection() {
  const roles = useResource(() => api.adminRoles(), []);
  const permissions = useResource(() => api.adminPermissions(), []);

  if (roles.initial || permissions.initial) return <SkeletonRows rows={5} height="h-12" />;
  if (roles.error) {
    return (
      <ErrorState
        title="Could not load the role matrix"
        description={roles.error.message}
        onRetry={roles.reload}
      />
    );
  }

  const domains = permissions.data?.domains ?? {};
  const ordered = [...(roles.data ?? [])].sort((a, b) => a.permissions.length - b.permissions.length);

  return (
    <div className="space-y-4">
      <Panel
        eyebrow="Enforced, not documented"
        title="Role → permission matrix"
        description="Read from the same table the route guards use. A hand-maintained copy would drift from what is actually enforced."
        flush
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className="label-micro px-3.5 py-2 text-left font-normal">
                  Permission
                </th>
                {ordered.map((r) => (
                  <th
                    key={r.role}
                    scope="col"
                    className="label-micro px-2 py-2 text-center font-normal"
                  >
                    {r.role.replace("_", " ")}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Object.entries(domains).map(([domain, perms]) => (
                <React.Fragment key={domain}>
                  <tr className="bg-surface-2">
                    <td
                      colSpan={ordered.length + 1}
                      className="px-3.5 py-1 font-mono text-2xs uppercase tracking-[0.1em] text-ink-tertiary"
                    >
                      {domain}
                    </td>
                  </tr>
                  {perms.map((p) => (
                    <tr key={p} className="border-b border-line-subtle last:border-b-0">
                      <td className="px-3.5 py-1.5 font-mono text-xs text-ink-secondary">
                        {p}
                      </td>
                      {ordered.map((r) => (
                        <td key={r.role} className="px-2 py-1.5 text-center">
                          {r.permissions.includes(p) ? (
                            <Check
                              className="mx-auto size-3.5 text-status-stable"
                              aria-label="granted"
                            />
                          ) : (
                            <span className="text-ink-disabled" aria-label="not granted">
                              ·
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <p className="text-xs leading-relaxed text-ink-tertiary">
        Roles are fixed in code rather than editable at runtime. A permission set an
        administrator can widen at will is not a control — and every guard in the API
        resolves against this table at request time.
      </p>
    </div>
  );
}

/* ---------------------------------------------------------------- prompts -- */

function PromptsSection() {
  const prompts = useResource(() => api.adminPrompts(), []);
  const { toast } = useToast();
  const [open, setOpen] = React.useState(false);
  const [key, setKey] = React.useState("copilot-system");
  const [version, setVersion] = React.useState("");
  const [body, setBody] = React.useState("");
  const [activate, setActivate] = React.useState(true);

  const create = useAction(
    () => api.createPrompt({ key, version: version.trim(), body, activate }),
    {
      onSuccess: () => {
        toast({ tone: "success", title: `Prompt ${key} ${version} stored` });
        setOpen(false);
        setVersion("");
        setBody("");
        prompts.reload();
      },
      onError: (e) =>
        toast({ tone: "warning", title: "Rejected", description: e.message }),
    },
  );

  const activateOne = useAction((id: string) => api.activatePrompt(id), {
    onSuccess: () => {
      toast({ tone: "info", title: "Active version changed" });
      prompts.reload();
    },
  });

  const grouped = (prompts.data ?? []).reduce<Record<string, PromptVersionDto[]>>(
    (acc, p) => {
      (acc[p.key] ??= []).push(p);
      return acc;
    },
    {},
  );

  return (
    <>
      <Panel
        eyebrow="Versioned"
        title="Prompts"
        description="A stored version is immutable. Changing behaviour means publishing a new version, so an answer can always be traced to the exact text that produced it."
        actions={
          <Button size="xs" variant="secondary" onClick={() => setOpen(true)}>
            <KeyRound />
            New version
          </Button>
        }
        flush
      >
        {prompts.initial ? (
          <div className="p-3.5">
            <SkeletonRows rows={3} height="h-12" />
          </div>
        ) : Object.keys(grouped).length === 0 ? (
          <EmptyState
            compact
            icon={KeyRound}
            title="No prompt version stored"
            description="The system prompt currently comes from application defaults. Publishing a version pins it and makes the choice auditable."
          />
        ) : (
          <ul className="divide-y divide-line-subtle">
            {Object.entries(grouped).map(([k, versions]) => (
              <li key={k} className="px-3.5 py-2.5">
                <p className="font-mono text-xs text-ink">{k}</p>
                <ul className="mt-1.5 space-y-1">
                  {versions.map((v) => (
                    <li
                      key={v.id}
                      className={cn(
                        "rounded-sm border px-2.5 py-1.5",
                        v.isActive
                          ? "border-accent/40 bg-accent/[0.06]"
                          : "border-line-subtle bg-surface-2",
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs text-ink">v{v.version}</span>
                        {v.isActive && <Badge tone="accent">active</Badge>}
                        <span className="ml-auto font-mono text-2xs text-ink-tertiary">
                          {formatDateTime(v.createdAt)}
                        </span>
                        {!v.isActive && (
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={activateOne.pending}
                            onClick={() => activateOne.run(v.id)}
                          >
                            Activate
                          </Button>
                        )}
                      </div>
                      <p className="mt-1 line-clamp-2 font-mono text-2xs leading-relaxed text-ink-tertiary">
                        {v.body}
                      </p>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Publish a prompt version</DialogTitle>
            <DialogDescription>
              Versions cannot be edited after they are stored. Re-using an existing
              key and version is refused rather than silently overwriting the text an
              earlier answer was generated from.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-4 py-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Key" htmlFor="prompt-key" required>
                <Input mono value={key} onChange={(e) => setKey(e.target.value)} />
              </Field>
              <Field label="Version" htmlFor="prompt-version" required>
                <Input
                  mono
                  value={version}
                  onChange={(e) => setVersion(e.target.value)}
                  placeholder="2026.2"
                />
              </Field>
            </div>
            <Field label="Body" htmlFor="prompt-body" required>
              <Textarea
                rows={8}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="font-mono text-xs"
              />
            </Field>
            <label className="flex items-center justify-between gap-3 rounded-sm border border-line bg-surface-2 px-2.5 py-2">
              <span className="text-xs text-ink-secondary">
                Make active immediately
              </span>
              <Switch checked={activate} onCheckedChange={setActivate} />
            </label>
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button size="sm" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button
              size="sm"
              variant="primary"
              disabled={version.trim().length === 0 || body.trim().length === 0 || create.pending}
              onClick={() => create.run()}
            >
              Publish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/* --------------------------------------------------------------- settings -- */

const WEIGHT_LABELS: Record<string, string> = {
  evidenceIntegrity: "Evidence integrity",
  behavioural: "Behavioural",
  financial: "Financial exposure",
  policyAlignment: "Policy alignment",
};

function SettingsSection() {
  const settings = useResource(() => api.orgSettings(), []);
  const { toast } = useToast();
  const [draft, setDraft] = React.useState<Record<string, number> | null>(null);

  React.useEffect(() => {
    if (settings.data) setDraft(settings.data.riskWeights);
  }, [settings.data]);

  const save = useAction(
    (payload: Record<string, unknown>) => api.updateOrgSettings(payload),
    {
      onSuccess: (next) => {
        toast({ tone: "success", title: "Settings saved" });
        settings.setData(next);
        setDraft(next.riskWeights);
      },
      onError: (e) =>
        toast({ tone: "warning", title: "Refused", description: e.message }),
    },
  );

  if (settings.initial || !settings.data || !draft) {
    return <SkeletonRows rows={5} height="h-16" />;
  }

  const s: OrgSettingsDto = settings.data;
  const total = Object.values(draft).reduce((a, b) => a + b, 0);
  const dirty = Object.keys(draft).some(
    (k) => Math.abs(draft[k] - s.riskWeights[k]) > 1e-6,
  );

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel
        eyebrow="Risk engine"
        title="Component weights"
        description="The composite is a weighted mean of four measured components. Weights are renormalised on save, so setting everything to 1.0 cannot push scores above 100."
        actions={
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="ghost"
              disabled={!dirty}
              onClick={() => setDraft(s.riskWeights)}
            >
              <RotateCcw />
              Revert
            </Button>
            <Button
              size="xs"
              variant="secondary"
              onClick={() => setDraft(s.riskWeightDefaults)}
            >
              Defaults
            </Button>
            <Button
              size="xs"
              variant="primary"
              disabled={!dirty || save.pending}
              onClick={() => save.run({ riskWeights: draft })}
            >
              <Save />
              Save
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {Object.entries(draft).map(([key, value]) => (
            <div key={key} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2">
                <label htmlFor={`w-${key}`} className="text-xs text-ink-secondary">
                  {WEIGHT_LABELS[key] ?? key}
                </label>
                <span className="font-mono text-xs tabular text-ink">
                  {formatPercent(total > 0 ? value / total : 0, 1)}
                  <span className="ml-1.5 text-ink-tertiary">
                    ({value.toFixed(2)})
                  </span>
                </span>
              </div>
              <input
                id={`w-${key}`}
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={value}
                onChange={(e) =>
                  setDraft((d) => ({ ...d!, [key]: Number(e.target.value) }))
                }
                className="h-1 w-full cursor-pointer appearance-none rounded-full bg-surface-3 accent-[hsl(var(--accent))]"
              />
            </div>
          ))}
          <p className="text-2xs leading-relaxed text-ink-tertiary">
            Percentages are what the engine will actually use after renormalisation;
            the raw value is shown beside it so the slider position stays meaningful.
          </p>
        </div>
      </Panel>

      <div className="space-y-4">
        <Panel
          eyebrow="Confidence"
          title="Thresholds"
          description="τ_auto accepts a finding without a human; τ_review escalates below it; τ_retrieval is the floor a chunk must clear to enter an answer."
        >
          <ThresholdRow
            label="τ_auto"
            value={s.thresholds.tauAuto}
            onSave={(v) => save.run({ tauAuto: v })}
            pending={save.pending}
          />
          <ThresholdRow
            label="τ_review"
            value={s.thresholds.tauReview}
            onSave={(v) => save.run({ tauReview: v })}
            pending={save.pending}
          />
          <ThresholdRow
            label="τ_retrieval"
            value={s.thresholds.tauRetrieval}
            onSave={(v) => save.run({ tauRetrieval: v })}
            pending={save.pending}
          />
        </Panel>

        <Panel eyebrow="Read only" title="Model stack">
          <dl className="space-y-1.5 text-xs">
            <ConfigRow label="Embedding" value={`${s.models.embeddingProvider} · ${s.models.embeddingModel}`} />
            <ConfigRow label="Dimensions" value={String(s.models.embeddingDim)} />
            <ConfigRow label="Generator" value={`${s.models.generatorProvider} · ${s.models.generatorModel}`} />
            <ConfigRow label="Chunking" value={`${s.ingestion.chunkStrategy} · ${s.ingestion.chunkTargetTokens} tokens`} />
            <ConfigRow label="OCR engine" value={s.ingestion.ocrEngine} />
            <ConfigRow label="Text-layer floor" value={s.ingestion.textLayerFloor.toFixed(2)} />
          </dl>
          <p className="mt-2.5 text-2xs leading-relaxed text-ink-tertiary">{s.note}</p>
        </Panel>
      </div>
    </div>
  );
}

function ThresholdRow({
  label,
  value,
  onSave,
  pending,
}: {
  label: string;
  value: number;
  onSave: (v: number) => void;
  pending: boolean;
}) {
  const [draft, setDraft] = React.useState(String(value));
  React.useEffect(() => setDraft(String(value)), [value]);
  const parsed = Number(draft);
  const valid = Number.isFinite(parsed) && parsed >= 0 && parsed <= 1;
  const dirty = valid && Math.abs(parsed - value) > 1e-9;

  return (
    <div className="flex items-center gap-2 border-b border-line-subtle py-2 last:border-b-0">
      <span className="flex-1 font-mono text-xs text-ink-secondary">{label}</span>
      <Input
        mono
        className="h-7 w-20 text-xs"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        aria-label={label}
        aria-invalid={!valid}
      />
      <Button
        size="icon-sm"
        variant={dirty ? "primary" : "ghost"}
        disabled={!dirty || pending}
        aria-label={`Save ${label}`}
        onClick={() => onSave(parsed)}
      >
        <Save />
      </Button>
    </div>
  );
}

function ConfigRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-ink-tertiary">{label}</dt>
      <dd className="truncate font-mono text-ink">{value}</dd>
    </div>
  );
}

/* -------------------------------------------------------------- retention -- */

function RetentionSection() {
  const preview = useResource(() => api.retentionPreview(), []);

  if (preview.initial) return <SkeletonRows rows={3} height="h-16" />;
  if (preview.error) {
    return (
      <ErrorState
        title="Could not compute the preview"
        description={preview.error.message}
        onRetry={preview.reload}
      />
    );
  }

  const p = preview.data!;

  return (
    <Panel
      eyebrow="Preview only"
      title="Retention"
      description={`Cases decided before ${formatDateTime(p.cutoff)} — ${p.retentionDays} days.`}
    >
      <div className="flex items-start gap-2.5 rounded-sm border border-status-elevated/30 bg-status-elevated/[0.06] px-3 py-2.5">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-status-elevated" />
        <div>
          <p className="text-xs font-medium text-ink">Nothing has been deleted</p>
          <p className="mt-0.5 text-2xs leading-relaxed text-ink-secondary">
            This endpoint reports what a retention run would remove and never
            executes it. Destructive expiry is an operational job with its own
            approval, not a button on an admin page.
          </p>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <div className="rounded-sm border border-line-subtle bg-surface-2 px-3 py-2.5">
          <p className="label-micro">Eligible cases</p>
          <p className="mt-1 font-mono text-xl font-medium tabular text-ink">
            {p.eligibleCaseCount}
          </p>
        </div>
        <div className="rounded-sm border border-line-subtle bg-surface-2 px-3 py-2.5">
          <p className="label-micro">Documents affected</p>
          <p className="mt-1 font-mono text-xl font-medium tabular text-ink">
            {p.documentCount}
          </p>
        </div>
      </div>

      <p className="mt-3 flex items-start gap-2 text-2xs leading-relaxed text-ink-tertiary">
        <Trash2 className="mt-px size-3 shrink-0" />
        {p.policy}
      </p>

      {p.eligibleCases.length > 0 && (
        <ul className="mt-3 space-y-1">
          {p.eligibleCases.map((c) => (
            <li
              key={c.id}
              className="flex items-center justify-between gap-2 rounded-sm border border-line-subtle bg-surface-2 px-2.5 py-1.5"
            >
              <Link
                href={`/cases/${c.id}`}
                className="font-mono text-xs text-ink transition-colors hover:text-accent"
              >
                {c.caseNumber}
              </Link>
              <span className="font-mono text-2xs text-ink-tertiary">
                decided {c.decidedAt ? formatDateTime(c.decidedAt) : "—"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
