import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import {
  REACTIONS, REACTION_LABEL, REACTION_NAME, REPORT_REASONS, REPORT_REASON_LABEL, communityHref, initial, personHref, timeAgo, trackHref,
  type Comment, type Person, type Post, type Reaction, type ReportReason, type Thread,
} from '../lib/social';
import { Icon } from './Icon';
import { Modal } from './Modal';

type Props = {
  post: Post;
  // Members write; owners and moderators also see Remove (the API applies the rank rule).
  canWrite: boolean;
  canModerate: boolean;
  showCommunity?: boolean;
  changed: (post: Post | null) => void;
  notify: (message: string) => void;
};

const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.';

export function PostCard({ post, canWrite, canModerate, showCommunity = false, changed, notify }: Props) {
  const [open, setOpen] = useState(false);
  const [thread, setThread] = useState<Thread[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [reporting, setReporting] = useState<{ kind: 'posts' | 'comments'; id: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadThread() {
    try { setThread((await api<{ comments: Thread[] }>(`/posts/${post.id}/comments`)).comments); }
    catch (error) { notify(message(error)); }
  }
  async function refresh() {
    try { changed((await api<{ post: Post }>(`/posts/${post.id}`)).post); } catch { changed(null); }
  }
  async function toggleThread() {
    if (!open && thread === null) await loadThread();
    setOpen(!open);
  }
  async function react(type: Reaction) {
    if (busy) return;
    setBusy(true);
    try {
      if (post.myReaction === type) await api(`/posts/${post.id}/reaction`, 'DELETE');
      else await api(`/posts/${post.id}/reaction`, 'PUT', { type });
      await refresh();
    } catch (error) { notify(message(error)); } finally { setBusy(false); }
  }
  async function remove() {
    if (!window.confirm(post.mine ? 'Delete this post? Its comments go with it.' : 'Remove this post for everyone? Its comments go with it.')) return;
    try { await api(`/posts/${post.id}`, 'DELETE'); changed(null); notify(post.mine ? 'Post deleted.' : 'Post removed.'); }
    catch (error) { notify(message(error)); }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = String(new FormData(event.currentTarget).get('body') ?? '');
    try { changed((await api<{ post: Post }>(`/posts/${post.id}`, 'PATCH', { body })).post); setEditing(false); }
    catch (error) { notify(message(error)); }
  }
  async function afterComment() { await loadThread(); await refresh(); }

  const total = REACTIONS.reduce((sum, type) => sum + post.reactions[type], 0);
  return <article className="social-post">
    <header className="post-author">
      <a className="avatar" href={personHref(post.author.username)} aria-hidden="true" tabIndex={-1}>{initial(post.author)}</a>
      <a href={personHref(post.author.username)}><strong>{post.author.displayName}</strong></a>
      <small>@{post.author.username} · {timeAgo(post.createdAt)}{post.editedAt ? ' · edited' : ''}{showCommunity && <> · in <a href={communityHref(post.community.slug)}>{post.community.name}</a></>}</small>
      <PostMenu mine={post.mine} canModerate={canModerate} edit={() => setEditing(true)} remove={remove} report={() => setReporting({ kind: 'posts', id: post.id })} />
    </header>
    {editing
      ? <form className="post-form" onSubmit={save}><label className="sr-only" htmlFor={`edit-${post.id}`}>Edit post</label><textarea id={`edit-${post.id}`} name="body" defaultValue={post.body} required maxLength={2000} /><div className="row-actions"><button type="button" className="text-button" onClick={() => setEditing(false)}>Cancel</button><button className="secondary">Save</button></div></form>
      : <p className="post-body">{post.body}</p>}
    {post.track && <a className="post-track" href={trackHref(post.track.slug)}><Icon name="note" size={16} /><span><strong>{post.track.title}</strong><small>{post.track.artist}</small></span><Icon name="arrow" size={14} /></a>}
    <footer className="post-actions">
      <div className="reactions" role="group" aria-label="Reactions">
        {REACTIONS.map(type => <button key={type} className={post.myReaction === type ? 'reaction active' : 'reaction'} disabled={!canWrite || busy} onClick={() => react(type)} aria-pressed={post.myReaction === type} aria-label={`${REACTION_NAME[type]}, ${post.reactions[type]}`} title={canWrite ? REACTION_NAME[type] : 'Join to react'}>
          <span aria-hidden="true">{REACTION_LABEL[type]}</span>{post.reactions[type] > 0 && <small>{post.reactions[type]}</small>}
        </button>)}
        {total === 0 && !canWrite && <small className="muted">No reactions yet</small>}
      </div>
      <button className="text-button" onClick={toggleThread} aria-expanded={open}>{post.commentCount === 0 ? 'Comment' : `${post.commentCount} comment${post.commentCount === 1 ? '' : 's'}`}</button>
    </footer>
    {open && <section className="comments" aria-label="Comments">
      {thread?.length === 0 && <p className="muted small">No comments yet.</p>}
      {thread?.map(top => <div key={top.id} className="comment-thread">
        <CommentView comment={top} canModerate={canModerate} changed={loadThread} report={() => setReporting({ kind: 'comments', id: top.id })} notify={notify} />
        {top.replies.map(reply => <div key={reply.id} className="comment-reply"><CommentView comment={reply} canModerate={canModerate} changed={loadThread} report={() => setReporting({ kind: 'comments', id: reply.id })} notify={notify} /></div>)}
        {canWrite && !top.deleted && <CommentForm postId={post.id} parentId={top.id} placeholder="Reply…" done={afterComment} notify={notify} compact />}
      </div>)}
      {canWrite ? <CommentForm postId={post.id} placeholder="Add a comment…" done={afterComment} notify={notify} /> : <p className="muted small">Join the community to comment.</p>}
    </section>}
    {reporting && <ReportDialog target={reporting} close={() => setReporting(null)} notify={notify} />}
  </article>;
}

function PostMenu({ mine, canModerate, edit, remove, report }: { mine: boolean; canModerate: boolean; edit?: () => void; remove: () => void; report: () => void }) {
  return <div className="post-menu">
    {mine && edit && <button className="text-button" onClick={edit}>Edit</button>}
    {(mine || canModerate) && <button className="text-button danger" onClick={remove}>{mine ? 'Delete' : 'Remove'}</button>}
    {!mine && <button className="text-button" onClick={report}>Report</button>}
  </div>;
}

function CommentView({ comment, canModerate, changed, report, notify }: { comment: Comment; canModerate: boolean; changed: () => void; report: () => void; notify: (message: string) => void }) {
  const [editing, setEditing] = useState(false);
  if (comment.deleted) return <p className="comment deleted">{comment.removed ? 'Removed by a moderator.' : 'Comment deleted.'}</p>;
  const author = comment.author as Person;
  async function remove() {
    if (!window.confirm(comment.mine ? 'Delete this comment?' : 'Remove this comment for everyone?')) return;
    try { await api(`/comments/${comment.id}`, 'DELETE'); changed(); } catch (error) { notify(message(error)); }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try { await api(`/comments/${comment.id}`, 'PATCH', { body: String(new FormData(event.currentTarget).get('body') ?? '') }); setEditing(false); changed(); }
    catch (error) { notify(message(error)); }
  }
  return <div className="comment">
    <div className="post-author"><a className="avatar small-avatar" href={personHref(author.username)} aria-hidden="true" tabIndex={-1}>{initial(author)}</a><a href={personHref(author.username)}><strong>{author.displayName}</strong></a><small>{timeAgo(comment.createdAt)}{comment.editedAt ? ' · edited' : ''}</small>
      <PostMenu mine={comment.mine} canModerate={canModerate} edit={() => setEditing(true)} remove={remove} report={report} /></div>
    {editing
      ? <form className="comment-form" onSubmit={save}><input name="body" defaultValue={comment.body ?? ''} required maxLength={1000} aria-label="Edit comment" /><button type="button" className="text-button" onClick={() => setEditing(false)}>Cancel</button><button className="secondary">Save</button></form>
      : <p>{comment.body}</p>}
  </div>;
}

function CommentForm({ postId, parentId, placeholder, done, notify, compact = false }: { postId: string; parentId?: string; placeholder: string; done: () => Promise<void>; notify: (message: string) => void; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = String(new FormData(form).get('body') ?? '').trim();
    if (!body) return;
    setBusy(true);
    try { await api(`/posts/${postId}/comments`, 'POST', parentId ? { body, parentId } : { body }); form.reset(); await done(); }
    catch (error) { notify(message(error)); } finally { setBusy(false); }
  }
  return <form className={compact ? 'comment-form reply-form' : 'comment-form'} onSubmit={submit}>
    <input name="body" placeholder={placeholder} required maxLength={1000} aria-label={placeholder.replace('…', '')} />
    <button className="secondary" disabled={busy}>{parentId ? 'Reply' : 'Comment'}</button>
  </form>;
}

function ReportDialog({ target, close, notify }: { target: { kind: 'posts' | 'comments'; id: string }; close: () => void; notify: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      await api(`/${target.kind}/${target.id}/report`, 'POST', { reason: values.get('reason') as ReportReason, note: String(values.get('note') ?? '').trim() });
      notify('Thanks. The community’s moderators will take a look.');
      close();
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  return <Modal title="Report" close={close}>
    <p className="eyebrow">KEEP IT KIND</p><h2>What’s wrong with this {target.kind === 'posts' ? 'post' : 'comment'}?</h2>
    <p className="muted">Reports go to this community’s owner and moderators. The author isn’t told who reported it.</p>
    <form className="form-stack" onSubmit={submit}>
      <fieldset className="choice-list"><legend className="sr-only">Reason</legend>{REPORT_REASONS.map((reason, index) => <label key={reason}><input type="radio" name="reason" value={reason} defaultChecked={index === 0} />{REPORT_REASON_LABEL[reason]}</label>)}</fieldset>
      <label>Anything to add? (optional)<textarea name="note" maxLength={300} rows={3} /></label>
      {error && <p className="error-message" role="alert">{error}</p>}
      <button className="primary wide" disabled={busy}>{busy ? 'Sending…' : 'Send report'}</button>
    </form>
  </Modal>;
}
