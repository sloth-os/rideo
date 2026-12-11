import {
  type ProjectDocs,
  type PublicLink,
  type PublicLinkTarget,
  publicLinkActive,
  publicLinkFile,
} from '@rideo/shared';
import { Copy, Link2, Link2Off } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, Dialog, Field, Input, Select } from '../../components/ui';
import { api } from '../../lib/api';
import { useProjectRole } from '../../lib/auth';
import { useProject } from '../../store/project';
import { reportError, useUi } from '../../store/ui';

/** How long a share lasts (docs/design/public-links.md#lifetime-and-permissions); 0 is until revoked. */
const VALID_FOR = [
  { days: 1, label: '1 day' },
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 0, label: 'Until revoked' },
] as const;

function sameTarget(a: PublicLinkTarget, b: PublicLinkTarget): boolean {
  if (a.kind === 'take' && b.kind === 'take') return a.takeId === b.takeId;
  if (a.kind === 'resource' && b.kind === 'resource') return a.resourceId === b.resourceId;
  return a.kind === 'export' && b.kind === 'export' && a.exportId === b.exportId;
}

/** The links of a project that still open, newest first. */
function activeLinks(docs: ProjectDocs): PublicLink[] {
  return Object.values(docs.links ?? {})
    .filter((l) => publicLinkActive(l))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function expiry(link: PublicLink): string {
  return link.expiresAt ? `until ${new Date(link.expiresAt).toLocaleString()}` : 'until revoked';
}

function RevokeButton({ projectId, link }: { projectId: string; link: PublicLink }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-7 shrink-0"
      loading={busy}
      icon={<Link2Off className="size-3.5" />}
      onClick={() => {
        setBusy(true);
        api
          .revokeLink(projectId, link.id)
          .then(() => useUi.getState().toast('Link revoked', 'success'))
          .catch(reportError)
          .finally(() => setBusy(false));
      }}
      data-testid="link-revoke"
    >
      Revoke
    </Button>
  );
}

/**
 * **Link** on a take tile, a resource card or an export card (docs/design/public-links.md#surfaces): a public link to
 * the file, for directors.
 */
export function PublicLinkButton({ target }: { target: PublicLinkTarget }) {
  const { docs, projectId } = useProject();
  const { can } = useProjectRole(docs?.project);
  const [open, setOpen] = useState(false);
  if (!docs || !projectId || !can('project.manage') || !publicLinkFile(docs, target)) return null;
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="h-7"
        icon={<Link2 className="size-3.5" />}
        onClick={() => setOpen(true)}
        data-testid="link-open"
      >
        Link
      </Button>
      {open ? (
        <PublicLinkDialog docs={docs} projectId={projectId} target={target} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

function PublicLinkDialog({
  docs,
  projectId,
  target,
  onClose,
}: {
  docs: ProjectDocs;
  projectId: string;
  target: PublicLinkTarget;
  onClose: () => void;
}) {
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const existing = activeLinks(docs).filter((l) => sameTarget(l.target, target));
  const create = () => {
    setBusy(true);
    api
      .createLink(projectId, { target, ...(days ? { expiresInDays: days } : {}) })
      .then((r) => setUrl(r.url))
      .catch(reportError)
      .finally(() => setBusy(false));
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Public link"
      footer={
        url ? (
          <Button variant="primary" onClick={onClose} data-testid="link-done">
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} onClick={create} data-testid="link-create">
              Create
            </Button>
          </>
        )
      }
    >
      <div className="space-y-3">
        <p className="text-[13px] text-muted">
          Anyone with the link can download this file, without an account, until it expires or is revoked. A
          model that reads videos from a URL takes it as a reference video.
        </p>
        {url ? (
          <div className="space-y-1.5">
            <div className="flex gap-2">
              <Input readOnly value={url} onFocus={(e) => e.target.select()} data-testid="link-url" />
              <Button
                aria-label="Copy link"
                icon={<Copy className="size-4" />}
                onClick={() =>
                  navigator.clipboard
                    ?.writeText(url)
                    .then(() => useUi.getState().toast('Copied', 'success'))
                    .catch(reportError)
                }
                data-testid="link-copy"
              />
            </div>
            <p className="text-[12px] text-muted">It is shown once: copy it now.</p>
          </div>
        ) : (
          <Field label="Valid for">
            <Select value={days} onChange={(e) => setDays(Number(e.target.value))} data-testid="link-expiry">
              {VALID_FOR.map((v) => (
                <option key={v.days} value={v.days}>
                  {v.label}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {existing.length ? (
          <div className="space-y-1.5">
            <div className="text-[12px] font-medium text-muted">Links to this file that still open</div>
            <ul className="space-y-1.5">
              {existing.map((l) => (
                <li
                  key={l.id}
                  className="flex items-center gap-2 rounded-[var(--radius-control)] border border-border bg-surface-2 px-2.5 py-1.5 text-[12px]"
                  data-testid="link-existing"
                >
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    {l.purpose === 'model' ? 'for a model' : 'shared'} · {expiry(l)}
                  </span>
                  <RevokeButton projectId={projectId} link={l} />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

/** The Overview's **Public links** (docs/design/public-links.md#surfaces): every link that still opens. */
export function PublicLinksCard({ docs }: { docs: ProjectDocs }) {
  const { can } = useProjectRole(docs.project);
  const links = activeLinks(docs);
  return (
    <Card className="p-4" data-testid="public-links-card">
      <div className="mb-2 flex items-center gap-2 font-medium">
        <Link2 className="size-4 text-muted" /> Public links
      </div>
      {links.length === 0 ? (
        <p className="text-[13px] text-muted">
          A take, a resource or an export can be shared by a link that works without an account; the links
          that still open are listed here.
        </p>
      ) : (
        <ul className="space-y-2">
          {links.map((l) => (
            <li
              key={l.id}
              className="flex flex-wrap items-center gap-2 rounded-[var(--radius-control)] border border-border bg-surface-2 p-2.5 text-[13px]"
              data-testid="public-link-row"
            >
              <div className="min-w-0 flex-1">
                <div className="font-medium wrap-anywhere">{l.name}</div>
                <div className="text-[11px] text-muted wrap-anywhere">
                  {l.purpose === 'model'
                    ? `for a model (${l.jobId ?? 'a job'})`
                    : `shared by ${l.createdBy.name}`}{' '}
                  · {expiry(l)}
                </div>
              </div>
              <Badge tone={l.purpose === 'model' ? 'info' : 'neutral'}>
                {l.purpose === 'model' ? 'model' : 'share'}
              </Badge>
              {can('project.manage') ? <RevokeButton projectId={docs.project.id} link={l} /> : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
