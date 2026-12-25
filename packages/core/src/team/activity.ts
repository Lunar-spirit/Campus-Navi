// activity.ts — the change history in words. The database writes one line per action (kind + details).
import { guidanceChangeText } from '../guidance/settings';
import { viewerInterfaceChangeText } from '../design/viewerInterface';
import { viewerThemesChangeText } from '../design/viewerThemes';
export interface ActivityEntry {
  id: number;
  at: string; // ISO time
  email: string | null; // null: the account no longer exists
  kind: string;
  details: Record<string, unknown>;
}

const text = (v: unknown) => (typeof v === 'string' ? v : '');
const note = (d: Record<string, unknown>) => (text(d.note) ? `: “${text(d.note)}”` : '');

/** "changed Floor 2 (version 12)". Goes after the person's name. */
export function activityText({ kind, details: d }: Pick<ActivityEntry, 'kind' | 'details'>): string {
  switch (kind) {
    case 'create':
      return 'created this campus';
    case 'save': {
      const floors = Array.isArray(d.floors) ? (d.floors as Array<{ id: string; label?: string; change?: string }>) : [];
      const part = (change: string, verb: string) => {
        const names = floors.filter((f) => f.change === change).map((f) => f.label || f.id);
        return names.length ? [`${verb} ${names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ')}`] : [];
      };
      const parts = [...part('changed', 'changed'), ...part('added', 'added'), ...part('removed', 'deleted'), ...(d.campus ? ['changed campus settings'] : [])];
      return `${parts.length ? parts.join(', ') : 'saved without changes'} (version ${d.version})`;
    }
    case 'submit':
      return `sent version ${d.version} for review${note(d)}`;
    case 'approve':
      return `approved version ${d.version}${note(d)}`;
    case 'request_changes':
      return `asked for changes to version ${d.version}${note(d)}`;
    case 'withdraw':
      return 'withdrew a review';
    case 'publish':
      return `published map version ${d.version} to phones${note(d)}`;
    case 'rollback':
      return `made map version ${d.version} live again`;
    case 'unlock':
      return `freed ${d.floorId} (${text(d.email)} was editing it)`;
    case 'invite':
      return `invited ${text(d.email)} as ${d.role}`;
    case 'join':
      return `joined as ${d.role}`;
    case 'role':
      return `made ${text(d.email)} ${d.role}`;
    case 'remove':
      return `removed ${text(d.email) || 'someone'} from the team`;
    case 'guidance':
      return guidanceChangeText(d.before as never, d.after as never);
    case 'viewer_themes':
      return viewerThemesChangeText(d.before as never, d.after as never, (d.custom as never) ?? []);
    case 'viewer_interface':
      return viewerInterfaceChangeText(d.before as never, d.after as never);
    case 'student_data':
      return d.allowed ? 'allowed student data for this campus' : 'turned student data off for this campus';
    default:
      return kind.replace(/_/g, ' ');
  }
}
