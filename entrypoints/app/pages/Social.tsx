/**
 * Social: a feed of short posts from people who use Flora. "For you" is
 * everyone, "Friends" is you and your Roblox friends. Posts can be replied
 * to, reposted and liked. New posts arrive over Flora's live connection,
 * so the feed never polls: it offers "Show new posts" instead.
 */
import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { FloraError, isStaff, outranks, refreshMe, type Rank } from '@/utils/flora';
import { getHeadshots, getUsers, type UserSummary } from '@/utils/roblox';
import {
  acceptRules,
  createPost,
  deletePost,
  editBlockedWords,
  getBlockedWords,
  getFeed,
  getNotifications,
  getQuotes,
  getReports,
  getTagPosts,
  getThread,
  getTrending,
  getUserPosts,
  hideTrend,
  MAX_ATTACHMENTS,
  MAX_POST,
  REPORT_REASONS,
  reportPost,
  resolveReports,
  searchPosts,
  setLike,
  setRepost,
  type Attachment,
  type BlockKind,
  type FeedItem,
  type FeedKind,
  type FeedPage,
  type FloraNotification,
  type Post,
  type PostAuthor,
  type QuotedPost,
  type ReportGroup,
  type ReportReason,
  type Thread,
  type Trend,
} from '@/utils/social';
import { Avatar } from '../components/Avatar';
import { SignInPanel } from '../components/FloraSignIn';
import { Icon } from '../components/Icon';
import { Mentions } from '../components/Mentions';
import { AttachDialog, Attachments } from '../components/PostAttachments';
import { Skeleton } from '../components/States';
import { FloraBadge, useFlora } from '../flora';
import { useFriends } from '../friends';
import { formatDate, formatNumber } from '../format';
import { useAsync, useTitle } from '../hooks';
import {
  MUTED_PATH,
  NOTIFICATIONS_PATH,
  postPath,
  profilePath,
  quotesPath,
  RULES_PATH,
  SOCIAL_PATH,
  STAFF_PATH,
  socialSearchPath,
  socialUserPath,
  tagPath,
  to,
  type SocialView,
} from '../router';
import { useSocialWatch } from '../socialWatch';
import { blockOf, changeBlock, useBlocks } from '../blocks';

/** You, as the feed needs you. */
interface Me {
  id: number;
  displayName: string;
  rank?: Rank;
  /** When you may post again, if you're banned. */
  bannedUntil?: number | null;
  /** The rules version you agreed to. */
  rulesVersion: number;
}

/** Matches the server: bump both when the rules change enough to ask again. */
const RULES_VERSION = 1;

const meFrom = (user: {
  id: number;
  displayName: string;
  rank?: Rank;
  postingBannedUntil?: number | null;
  rulesVersion?: number;
}): Me => ({
  id: user.id,
  displayName: user.displayName,
  rank: user.rank,
  bannedUntil: user.postingBannedUntil ?? null,
  rulesVersion: user.rulesVersion ?? 0,
});

const errorText = (err: unknown) =>
  err instanceof FloraError || err instanceof Error ? err.message : 'Something went wrong. Try again.';

/** "now", "5m", "3h", "2d", then the date: the way feeds put it. */
function shortAgo(ms: number): string {
  const mins = Math.floor((Date.now() - ms) / 60_000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return formatDate(new Date(ms).toISOString());
}

const fullTime = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/* ---------- Text ---------- */

/** Same as the server: # at the start of a word, 2–30 letters, digits or _, not all digits. */
const TAG = /(^|[^\p{L}\p{N}_&#])#([\p{L}\p{N}_]{2,30})(?![\p{L}\p{N}_])/gu;

/** Post text with #hashtags linking to their page and @mentions as chips. */
function RichText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TAG)) {
    if (/^\d+$/.test(m[2])) continue;
    const at = m.index! + m[1].length;
    if (at > last) parts.push(<Mentions text={text.slice(last, at)} />);
    parts.push(
      <a className="hashtag" href={to(tagPath(m[2]))}>
        #{m[2]}
      </a>,
    );
    last = at + 1 + m[2].length;
  }
  if (last < text.length) parts.push(<Mentions text={text.slice(last)} />);
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>{p}</Fragment>
      ))}
    </>
  );
}

/* ---------- Headshots ---------- */

/** Headshots for everyone on screen, fetched in one go and remembered. */
function useHeadshots(ids: number[]) {
  const [faces, setFaces] = useState<ReadonlyMap<number, string>>(new Map());
  const asked = useRef(new Set<number>());
  const key = [...new Set(ids)].sort().join(',');
  useEffect(() => {
    const missing = [...new Set(ids)].filter((id) => !asked.current.has(id));
    if (!missing.length) return;
    missing.forEach((id) => asked.current.add(id));
    void getHeadshots(missing, '150x150')
      .then((got) => setFaces((prev) => new Map([...prev, ...got])))
      .catch(() => missing.forEach((id) => asked.current.delete(id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return faces;
}

/* ---------- Composer ---------- */

function Composer({
  me,
  face,
  replyTo,
  quote,
  placeholder = "What's happening?",
  onPosted,
  autoFocus,
}: {
  me: Me;
  face?: string;
  replyTo?: number;
  /** Quoting this post: it shows under what you write. */
  quote?: Post;
  placeholder?: string;
  onPosted: (post: Post) => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attaching, setAttaching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const length = [...text.trim()].length;
  const over = length > MAX_POST;
  const left = MAX_POST - length;

  // Grows with what you write, up to a point.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
  }, [text]);

  const empty = !length && !attachments.length;
  const submit = async () => {
    if (empty || over || busy) return;
    setBusy(true);
    setError(null);
    try {
      const post = await createPost(text, { replyTo, quoteOf: quote?.id, attachments });
      setText('');
      setAttachments([]);
      onPosted(post);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (me.bannedUntil && me.bannedUntil > Date.now())
    return (
      <p className="composer-banned">
        {me.bannedUntil > Date.now() + 50 * 365 * 24 * 60 * 60 * 1000
          ? "You've been banned from posting on Flora."
          : `You've been banned from posting until ${fullTime(me.bannedUntil)}.`}{' '}
        You can still read, like and look around.
      </p>
    );

  if (me.rulesVersion < RULES_VERSION) return <RulesGate compact={!!replyTo} />;

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    }
  };

  return (
    <div className="composer">
      <Avatar src={face} name={me.displayName} size={44} />
      <div className="composer-body">
        <textarea
          ref={box}
          className="composer-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          placeholder={placeholder}
          aria-label={replyTo ? 'Your reply' : quote ? 'Your quote' : 'New post'}
          rows={replyTo ? 1 : 2}
          autoFocus={autoFocus}
        />
        <Attachments items={attachments} onRemove={(a) => setAttachments((l) => l.filter((x) => x !== a))} />
        {quote && <QuoteEmbed quote={quote} myId={me.id} myRank={me.rank} static />}
        {error && (
          <p className="composer-error" role="alert">
            {error}
          </p>
        )}
        <div className="composer-foot">
          <button
            type="button"
            className="composer-attach"
            onClick={() => setAttaching(true)}
            disabled={attachments.length >= MAX_ATTACHMENTS}
            aria-label="Attach a picture, game, badge or item from Roblox"
            title="Attach from Roblox: pictures, games, badges, items and more"
          >
            <Icon name="image" size={19} />
          </button>
          <span className="composer-hint">
            Everyone on Flora can see this. Follow the <a href={to(RULES_PATH)}>rules</a>.
          </span>
          {length > 0 && (
            <span className={`composer-count${over ? ' is-over' : left <= 20 ? ' is-near' : ''}`}>
              {left}
            </span>
          )}
          <button
            className="button button-accent button-small"
            disabled={empty || over || busy}
            onClick={submit}
            title="Ctrl+Enter"
          >
            {busy ? 'Posting…' : replyTo ? 'Reply' : quote ? 'Quote' : 'Post'}
          </button>
        </div>
      </div>
      {attaching && (
        <AttachDialog
          userId={me.id}
          value={attachments}
          onChange={setAttachments}
          onClose={() => setAttaching(false)}
        />
      )}
    </div>
  );
}

/* ---------- Rules ---------- */

/** The Social rules, in full. Shown on the rules page and when you agree to them. */
const RULES: { title: string; body: string }[] = [
  {
    title: 'Keep it fine for anyone to see',
    body: 'Lots of people on Roblox are young. Only post what you would be fine with anyone reading or seeing.',
  },
  {
    title: 'No sexual content',
    body: 'No porn, nudity, sexual jokes or roleplay, suggestive pictures or outfits, "condo" games, or asking anyone for any of it. Dating and asking people out is not allowed either.',
  },
  {
    title: 'No gore or violence',
    body: 'No blood and gore, real violence, animal cruelty, threats against anyone, or praise for people who hurt others.',
  },
  {
    title: 'No hate',
    body: 'Nothing that attacks people for their race, ethnicity, nationality, religion, gender, sexuality, disability or age. That includes slurs, "jokes", dog whistles and hate symbols.',
  },
  {
    title: 'No bullying or harassment',
    body: "Don't insult, pile on, stalk, or keep tagging someone who doesn't want it. Don't post about someone to get others to go after them.",
  },
  {
    title: 'No self-harm content',
    body: "Don't encourage or show self-harm, suicide or eating disorders. If you're struggling, talk to someone you trust or a helpline where you live.",
  },
  {
    title: 'No spam or self-promotion',
    body: 'No ads, repeated posts, follow-for-follow, chain posts, or posting your own game, group, channel or server over and over. Sharing something you made now and then is fine.',
  },
  {
    title: 'No scams',
    body: 'No fake giveaways, "free Robux", phishing, selling accounts or items for real money, trade scams, or begging for Robux and items.',
  },
  {
    title: 'No personal information',
    body: "Don't share anyone's real name, address, school, phone number, socials, passwords, photos of them or other private details. That includes your own.",
  },
  {
    title: "Don't pretend to be someone else",
    body: "Don't pose as other players, Roblox staff, Flora staff or famous people, or claim a Flora rank you don't have.",
  },
  {
    title: 'No cheating or exploits',
    body: "Don't share exploits, cheats, hacked clients, or ways around Roblox's rules or bans.",
  },
  {
    title: 'No illegal or dangerous things',
    body: 'No drugs, alcohol, vaping, weapons sales, gambling, or dangerous challenges.',
  },
  {
    title: 'Keep politics and real-world tragedies out',
    body: 'Social is for Roblox and hanging out. Arguments about politics, wars and tragedies go elsewhere.',
  },
  {
    title: 'Follow the Roblox rules',
    body: "Flora is part of Roblox, so the Roblox Terms of Use and Community Standards apply here too. Anything you attach has to be on Roblox, and must have passed Roblox's moderation.",
  },
  {
    title: "Report, don't fight",
    body: "If a post breaks these rules, report it and move on. Staff look at every report. Reporting things that don't break the rules, again and again, is against the rules too.",
  },
];

const CONSEQUENCES =
  'Staff can remove posts and ban people from posting for a day, a few days, a week, a month or for good. Serious things like threats, sexual content or sharing personal information can get a permanent ban straight away.';

function RulesList() {
  return (
    <ol className="rules-list">
      {RULES.map((r) => (
        <li key={r.title}>
          <h3>{r.title}</h3>
          <p>{r.body}</p>
        </li>
      ))}
    </ol>
  );
}

/** Before your first post: read the rules and agree to them. */
function RulesGate({ compact }: { compact?: boolean }) {
  const [open, setOpen] = useState(!compact);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const agree = async () => {
    setBusy(true);
    setError(null);
    try {
      await acceptRules(RULES_VERSION);
      // Saving the new session re-renders Social with the composer.
      await refreshMe();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return (
    <section className="rules-gate" aria-labelledby="rules-gate-title">
      <h2 id="rules-gate-title">Before you post</h2>
      <p>
        Social is for everyone on Flora, so there are a few rules. Read them, then agree to start posting.
      </p>
      {open ? (
        <>
          <RulesList />
          <p className="muted small">{CONSEQUENCES}</p>
        </>
      ) : (
        <button type="button" className="button button-quiet button-small" onClick={() => setOpen(true)}>
          Read the rules
        </button>
      )}
      {error && (
        <p className="composer-error" role="alert">
          {error}
        </p>
      )}
      <div className="rules-gate-actions">
        <button className="button button-accent" onClick={agree} disabled={busy}>
          {busy ? 'Saving…' : 'I agree to the rules'}
        </button>
      </div>
    </section>
  );
}

function RulesPage() {
  useTitle('Social rules');
  return (
    <div className="social-page">
      <p className="social-intro">
        These keep Social a good place to hang out. They cover posts, replies, hashtags and anything you
        attach.
      </p>
      <RulesList />
      <h2 className="social-subhead">If someone breaks them</h2>
      <p>{CONSEQUENCES}</p>
      <p className="muted small">
        A post that several people report is covered until staff look at it. If staff decide it's fine,
        reports can't cover it again.
      </p>
    </div>
  );
}

/* ---------- Reporting ---------- */

function ReportDialog({ post, onClose }: { post: Post; onClose: () => void }) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const send = async () => {
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      await reportPost(post.id, reason, note.trim() || undefined);
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dialog-scrim" onMouseDown={onClose}>
      <div
        className="dialog report-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="staff-head">
          <h2 id="report-title">
            {done ? 'Thanks for telling us' : `Report @${post.author.username}'s post`}
          </h2>
          <button ref={closeRef} className="signin-banner-close" onClick={onClose} aria-label="Close">
            <Icon name="close" size={16} />
          </button>
        </div>
        {done ? (
          <>
            <p>Flora staff will look at it. When enough people report a post, it's covered until they do.</p>
            <div className="dialog-actions">
              <button className="button button-accent" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <fieldset className="report-reasons">
              <legend>What's wrong with it?</legend>
              {REPORT_REASONS.map((r) => (
                <label key={r.id} className="report-reason">
                  <input
                    type="radio"
                    name="report-reason"
                    checked={reason === r.id}
                    onChange={() => setReason(r.id)}
                  />
                  {r.label}
                </label>
              ))}
            </fieldset>
            <label className="report-note">
              <span>Anything staff should know? (optional)</span>
              <textarea
                className="field"
                value={note}
                maxLength={500}
                rows={3}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            {error && (
              <p className="setting-error" role="alert">
                {error}
              </p>
            )}
            <div className="dialog-actions">
              <button className="button button-quiet" onClick={onClose}>
                Cancel
              </button>
              <button className="button button-danger" onClick={send} disabled={!reason || busy}>
                {busy ? 'Sending…' : 'Report'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ---------- One post ---------- */

type Change = (post: Post) => void;

/** You, for the parts of a post that need more than your id (quoting, muting). */
const MeCtx = createContext<Me | null>(null);

/** A small popup menu under a button. Closes on a click outside or Escape. */
function Menu({
  label,
  icon,
  className = '',
  children,
}: {
  label: string;
  icon: ReactNode;
  className?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: globalThis.MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <span className="post-menu-wrap" ref={root}>
      <button
        className={`post-action ${className}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
      >
        {icon}
      </button>
      {open && (
        <div className="post-menu" role="menu">
          {children(() => setOpen(false))}
        </div>
      )}
    </span>
  );
}

/** A post shown inside another: the one being quoted. */
function QuoteEmbed({
  quote,
  myId,
  myRank,
  static: still = false,
}: {
  quote: QuotedPost | null;
  myId: number;
  myRank?: Rank;
  /** In the composer: no link. */
  static?: boolean;
}) {
  if (!quote)
    return (
      <div className="quote-embed is-gone">
        This post is unavailable. It was deleted, or you can't see it.
      </div>
    );
  const a = quote.author;
  const covered = !!quote.hidden && a.id !== myId && !isStaff(myRank);
  const open = (e: MouseEvent) => {
    if (still || (e.target as HTMLElement).closest('a, button')) return;
    e.stopPropagation();
    location.hash = postPath(quote.id);
  };
  return (
    <div className={`quote-embed${still ? '' : ' is-link'}`} onClick={open}>
      <div className="quote-head">
        <strong>{a.displayName}</strong>
        <FloraBadge userId={a.id} size={12} rank={a.rank} showUsers />
        <span className="post-handle">@{a.username}</span>
        <span className="post-dot" aria-hidden="true">
          ·
        </span>
        <span className="post-handle" title={fullTime(quote.createdAt)}>
          {shortAgo(quote.createdAt)}
        </span>
      </div>
      {covered ? (
        <p className="quote-text muted">Covered while Flora staff look at reports.</p>
      ) : (
        <>
          {quote.text && (
            <p className="quote-text">
              <RichText text={quote.text} />
            </p>
          )}
          <Attachments items={quote.attachments ?? []} />
        </>
      )}
    </div>
  );
}

function QuoteDialog({ post, onClose }: { post: Post; onClose: () => void }) {
  const me = useContext(MeCtx);
  const faces = useHeadshots(me ? [me.id] : []);
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  if (!me) return null;
  return (
    <div className="dialog-scrim" onMouseDown={onClose}>
      <div
        className="dialog dialog-wide quote-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quote-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="staff-head">
          <h2 id="quote-title">Quote @{post.author.username}</h2>
          <button className="signin-banner-close" onClick={onClose} aria-label="Close">
            <Icon name="close" size={16} />
          </button>
        </div>
        <Composer
          me={me}
          face={faces.get(me.id)}
          quote={post}
          placeholder="Add your take"
          autoFocus
          onPosted={(p) => {
            onClose();
            location.hash = postPath(p.id);
          }}
        />
      </div>
    </div>
  );
}

/** Mute or block someone, from a menu. Blocking asks first. */
function BlockItems({ user, close }: { user: PostAuthor; close: () => void }) {
  const blocks = useBlocks(true);
  const kind = blockOf(blocks, user.id);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (next: BlockKind | null) => {
    try {
      await changeBlock(user, next);
      close();
    } catch (err) {
      setError(errorText(err));
    }
  };
  if (asking)
    return (
      <div className="post-menu-confirm">
        <p>
          Block @{user.username}? You won't see each other's posts, and neither of you can reply to, quote or
          like the other's.
        </p>
        <div className="post-menu-buttons">
          <button className="button button-quiet button-xs" onClick={() => setAsking(false)}>
            Cancel
          </button>
          <button className="button button-danger button-xs" onClick={() => void run('block')}>
            Block
          </button>
        </div>
        {error && <p className="post-error">{error}</p>}
      </div>
    );
  return (
    <>
      <button
        role="menuitem"
        className="post-menu-item"
        onClick={() => void run(kind === 'mute' ? null : 'mute')}
      >
        <Icon name="mute" size={16} />
        {kind === 'mute' ? `Unmute @${user.username}` : `Mute @${user.username}`}
      </button>
      <button
        role="menuitem"
        className="post-menu-item is-danger"
        onClick={() => (kind === 'block' ? void run(null) : setAsking(true))}
      >
        <Icon name="block" size={16} />
        {kind === 'block' ? `Unblock @${user.username}` : `Block @${user.username}`}
      </button>
      {error && <p className="post-error">{error}</p>}
    </>
  );
}

function PostActions({
  post,
  canDelete,
  canReport,
  byStaff,
  onChange,
  onDelete,
}: {
  post: Post;
  canDelete: boolean;
  canReport: boolean;
  /** Deleting someone else's post, as staff. */
  byStaff: boolean;
  onChange: Change;
  onDelete: (id: number) => void;
}) {
  const me = useContext(MeCtx);
  const [confirm, setConfirm] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mine = post.author.id === me?.id;

  // Optimistic: flip it now, settle the numbers when the server answers.
  const toggle = async (kind: 'like' | 'repost') => {
    setError(null);
    const on = kind === 'like' ? !post.liked : !post.reposted;
    const step = on ? 1 : -1;
    const before = post;
    onChange(
      kind === 'like'
        ? { ...post, liked: on, likes: Math.max(0, post.likes + step) }
        : { ...post, reposted: on, reposts: Math.max(0, post.reposts + step) },
    );
    try {
      const r = await (kind === 'like' ? setLike(post.id, on) : setRepost(post.id, on));
      onChange({
        ...before,
        ...(kind === 'like' ? { liked: on } : { reposted: on }),
        likes: r.likes,
        reposts: r.reposts,
      });
    } catch (err) {
      onChange(before);
      setError(errorText(err));
    }
  };

  const remove = async () => {
    try {
      await deletePost(post.id);
      onDelete(post.id);
    } catch (err) {
      setConfirm(false);
      setError(errorText(err));
    }
  };

  const count = (n: number) => (n ? formatNumber(n) : '');
  const shares = post.reposts + (post.quotes ?? 0);

  return (
    <>
      <div className="post-actions">
        <a
          className="post-action"
          href={to(postPath(post.id))}
          aria-label={`Reply${post.replies ? `, ${post.replies} replies` : ''}`}
          title="Reply"
        >
          <Icon name="reply" size={18} />
          <span>{count(post.replies)}</span>
        </a>
        <Menu
          label={`Repost or quote${shares ? `, ${post.reposts} reposts and ${post.quotes ?? 0} quotes` : ''}`}
          className={`post-action-repost${post.reposted ? ' is-on' : ''}`}
          icon={
            <>
              <Icon name="repost" size={18} />
              <span>{count(shares)}</span>
            </>
          }
        >
          {(close) => (
            <>
              <button
                role="menuitem"
                className="post-menu-item"
                onClick={() => {
                  close();
                  void toggle('repost');
                }}
              >
                <Icon name="repost" size={16} />
                {post.reposted ? 'Undo repost' : 'Repost'}
              </button>
              <button
                role="menuitem"
                className="post-menu-item"
                onClick={() => {
                  close();
                  setQuoting(true);
                }}
              >
                <Icon name="quote" size={16} />
                Quote
              </button>
            </>
          )}
        </Menu>
        <button
          className={`post-action post-action-like${post.liked ? ' is-on' : ''}`}
          onClick={() => toggle('like')}
          aria-pressed={post.liked}
          aria-label={`Like${post.likes ? `, ${post.likes} likes` : ''}`}
          title={post.liked ? 'Unlike' : 'Like'}
        >
          <Icon name="heart" size={18} />
          <span>{count(post.likes)}</span>
        </button>
        {confirm ? (
          <span className="post-confirm">
            {byStaff ? `Remove @${post.author.username}'s post?` : 'Delete this post?'}
            <button className="button button-danger button-xs" onClick={remove}>
              Delete
            </button>
            <button className="button button-quiet button-xs" onClick={() => setConfirm(false)}>
              Keep
            </button>
          </span>
        ) : (
          (canDelete || canReport || !mine) && (
            <Menu label="More" className="post-action-more" icon={<Icon name="more" size={18} />}>
              {(close) => (
                <>
                  {canReport && (
                    <button
                      role="menuitem"
                      className="post-menu-item"
                      onClick={() => {
                        close();
                        setReporting(true);
                      }}
                    >
                      <Icon name="flag" size={16} />
                      Report post
                    </button>
                  )}
                  {!mine && <BlockItems user={post.author} close={close} />}
                  {canDelete && (
                    <button
                      role="menuitem"
                      className="post-menu-item is-danger"
                      onClick={() => {
                        close();
                        setConfirm(true);
                      }}
                    >
                      <Icon name="trash" size={16} />
                      {byStaff ? 'Remove post (staff)' : 'Delete post'}
                    </button>
                  )}
                </>
              )}
            </Menu>
          )
        )}
      </div>
      {error && (
        <p className="post-error" role="alert">
          {error}
        </p>
      )}
      {reporting && <ReportDialog post={post} onClose={() => setReporting(false)} />}
      {quoting && <QuoteDialog post={post} onClose={() => setQuoting(false)} />}
    </>
  );
}

function PostCard({
  post,
  repostedBy,
  face,
  myId,
  myRank,
  onChange,
  onDelete,
  big = false,
  threadLine = false,
}: {
  post: Post;
  repostedBy?: FeedItem['repostedBy'];
  face?: string;
  myId: number;
  myRank?: Rank;
  onChange: Change;
  onDelete: (id: number) => void;
  /** The post a thread page is about: larger text and the full time. */
  big?: boolean;
  /** Draw the line down to the next post in a thread. */
  threadLine?: boolean;
}) {
  const a = post.author;
  // The server already blanked it for us; staff and the author still get the text.
  const covered = !!post.hidden && a.id !== myId && !isStaff(myRank);
  // The whole card opens the post, except where you clicked a link or button.
  const open = (e: MouseEvent) => {
    if (
      big ||
      (e.target as HTMLElement).closest('a, button, textarea, input, label, .dialog-scrim, .post-menu')
    )
      return;
    if (window.getSelection()?.toString()) return;
    location.hash = postPath(post.id);
  };

  return (
    <article
      className={`post${big ? ' post-big' : ''}${threadLine ? ' has-thread-line' : ''}`}
      onClick={open}
    >
      {repostedBy && (
        <div className="post-repost-note">
          <Icon name="repost" size={14} />
          <a href={to(profilePath(repostedBy.id, 'social'))}>
            {repostedBy.id === myId ? 'You' : repostedBy.displayName} reposted
          </a>
        </div>
      )}
      <div className="post-row">
        <div className="post-side">
          <a className="post-face" href={to(profilePath(a.id, 'social'))} aria-label={a.displayName}>
            <Avatar src={face} name={a.displayName} size={big ? 48 : 42} />
          </a>
          {threadLine && <span className="thread-line" aria-hidden="true" />}
        </div>
        <div className="post-main">
          <div className="post-head">
            <a className="post-name" href={to(profilePath(a.id, 'social'))}>
              {a.displayName}
            </a>
            <FloraBadge userId={a.id} size={14} rank={a.rank} showUsers />
            <span className="post-handle">@{a.username}</span>
            {!big && (
              <>
                <span className="post-dot" aria-hidden="true">
                  ·
                </span>
                <a className="post-time" href={to(postPath(post.id))} title={fullTime(post.createdAt)}>
                  <time dateTime={new Date(post.createdAt).toISOString()}>{shortAgo(post.createdAt)}</time>
                </a>
              </>
            )}
          </div>
          {post.replyTo !== null && (
            <div className="post-replying">
              Replying to{' '}
              {post.replyingTo ? (
                <a href={to(postPath(post.replyTo))}>@{post.replyingTo}</a>
              ) : (
                'a deleted post'
              )}
            </div>
          )}
          {covered ? (
            <p className="post-covered">
              People reported this post, so it's covered while Flora staff look at it.
            </p>
          ) : (
            <>
              {post.hidden && (
                <p className="post-covered-note">
                  {a.id === myId
                    ? "People reported this post. Others can't see it while staff look at it."
                    : 'Covered for others after reports. Staff can review it.'}
                </p>
              )}
              {post.text && (
                <p className="post-text">
                  <RichText text={post.text} />
                </p>
              )}
              <Attachments items={post.attachments ?? []} />
              {post.quote !== undefined && <QuoteEmbed quote={post.quote} myId={myId} myRank={myRank} />}
            </>
          )}
          {big && (
            <div className="post-when">
              <time dateTime={new Date(post.createdAt).toISOString()}>{fullTime(post.createdAt)}</time>
              {post.quotes > 0 && (
                <>
                  <span aria-hidden="true"> · </span>
                  <a href={to(quotesPath(post.id))}>
                    {formatNumber(post.quotes)} {post.quotes === 1 ? 'quote' : 'quotes'}
                  </a>
                </>
              )}
            </div>
          )}
          <PostActions
            post={post}
            canDelete={a.id === myId || outranks(myRank, a.rank)}
            canReport={a.id !== myId && !covered}
            byStaff={a.id !== myId}
            onChange={onChange}
            onDelete={onDelete}
          />
        </div>
      </div>
    </article>
  );
}

/* ---------- Lists ---------- */

/** Applies a changed post everywhere it shows in a list (a post and its reposts). */
const replacePost = (items: FeedItem[], post: Post) =>
  items.map((it) => (it.post.id === post.id ? { ...it, post } : it));

/** A paged feed (everyone, friends, or one person) with live "new posts" and infinite scroll. */
function FeedList({
  load,
  me,
  myFace,
  composer,
  isRelevant,
  empty,
  keepAuthor,
}: {
  load: (before?: number | null) => Promise<FeedPage>;
  /** On someone's own page their posts show even if you muted them. */
  keepAuthor?: number;
  me: Me;
  myFace?: string;
  composer: boolean;
  /** Should a newly announced post bump the "new posts" count here? */
  isRelevant: (userId: number) => boolean;
  empty: string;
}) {
  const [items, setItems] = useState<FeedItem[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [fresh, setFresh] = useState(0);
  const sentinel = useRef<HTMLDivElement>(null);
  const { onPost } = useFlora();
  const blocks = useBlocks(true);
  const relevant = useRef(isRelevant);
  relevant.current = isRelevant;
  const hiddenIds = useRef(new Set<number>());
  hiddenIds.current = new Set((blocks ?? []).map((b) => b.user.id));

  const reload = useCallback(async () => {
    setError(null);
    try {
      const page = await load();
      setItems(page.items);
      setNext(page.next);
      setFresh(0);
    } catch (err) {
      setError(errorText(err));
    }
  }, [load]);

  useEffect(() => {
    setItems(null);
    void reload();
  }, [reload]);

  // Top-level posts by someone else, while you're looking at this feed.
  useEffect(
    () =>
      onPost((p) => {
        if (
          p.replyTo === null &&
          p.userId !== me.id &&
          !hiddenIds.current.has(p.userId) &&
          relevant.current(p.userId)
        )
          setFresh((n) => n + 1);
      }),
    [onPost, me.id],
  );

  const more = useCallback(async () => {
    if (!next || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await load(next);
      setItems((prev) => {
        const seen = new Set((prev ?? []).map((i) => i.key));
        return [...(prev ?? []), ...page.items.filter((i) => !seen.has(i.key))];
      });
      setNext(page.next);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoadingMore(false);
    }
  }, [next, loadingMore, load]);

  // Loads the next page as you near the bottom.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !next) return;
    const io = new IntersectionObserver((entries) => entries[0].isIntersecting && void more(), {
      rootMargin: '600px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [next, more]);

  const ids = useMemo(
    () => (items ?? []).flatMap((i) => [i.post.author.id, ...(i.repostedBy ? [i.repostedBy.id] : [])]),
    [items],
  );
  const faces = useHeadshots([me.id, ...ids]);

  const change = (post: Post) => setItems((prev) => prev && replacePost(prev, post));
  const remove = (id: number) => setItems((prev) => prev && prev.filter((i) => i.post.id !== id));

  return (
    <>
      {composer && (
        <Composer
          me={me}
          face={myFace ?? faces.get(me.id)}
          onPosted={(post) =>
            setItems((prev) => [{ key: post.id, post }, ...(prev ?? []).filter((i) => i.key !== post.id)])
          }
        />
      )}
      {fresh > 0 && (
        <button className="feed-fresh" onClick={() => void reload().then(() => window.scrollTo(0, 0))}>
          Show {fresh === 1 ? '1 new post' : `${formatNumber(fresh)} new posts`}
        </button>
      )}
      {error && (
        <div className="feed-error" role="alert">
          <p>{error}</p>
          <button className="button button-small" onClick={() => void reload()}>
            Try again
          </button>
        </div>
      )}
      {!items && !error && (
        <div className="feed-loading" aria-label="Loading posts">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={96} />
          ))}
        </div>
      )}
      {items && !items.length && <p className="feed-empty">{empty}</p>}
      {items
        ?.filter(
          // Someone's own page still shows their posts; elsewhere, muted and blocked people disappear.
          (it) =>
            it.post.author.id === keepAuthor ||
            !(
              hiddenIds.current.has(it.post.author.id) ||
              (it.repostedBy && hiddenIds.current.has(it.repostedBy.id))
            ),
        )
        .map((it) => (
          <PostCard
            key={it.key}
            post={it.post}
            repostedBy={it.repostedBy}
            face={faces.get(it.post.author.id)}
            myId={me.id}
            myRank={me.rank}
            onChange={change}
            onDelete={remove}
          />
        ))}
      <div ref={sentinel} />
      {loadingMore && <p className="feed-more">Loading more…</p>}
      {items && items.length > 0 && !next && <p className="feed-end">You're all caught up.</p>}
    </>
  );
}

/* ---------- Thread ---------- */

function ThreadView({ id, me }: { id: number; me: Me }) {
  const [thread, setThread] = useState<Thread | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState(0);
  const { onPost } = useFlora();

  const reload = useCallback(async () => {
    try {
      setThread(await getThread(id));
      setFresh(0);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  }, [id]);

  useEffect(() => {
    setThread(null);
    void reload();
  }, [reload]);

  useEffect(
    () => onPost((p) => p.replyTo === id && p.userId !== me.id && setFresh((n) => n + 1)),
    [onPost, id, me.id],
  );

  const all = thread ? [...thread.parents, thread.post, ...thread.replies] : [];
  const faces = useHeadshots([me.id, ...all.map((p) => p.author.id)]);
  useTitle(thread ? `${thread.post.author.displayName} on Social` : 'Post');

  const change = (post: Post) =>
    setThread(
      (t) =>
        t && {
          ...t,
          parents: t.parents.map((p) => (p.id === post.id ? post : p)),
          post: t.post.id === post.id ? post : t.post,
          replies: t.replies.map((p) => (p.id === post.id ? post : p)),
        },
    );
  const remove = (gone: number) => {
    if (thread && gone === thread.post.id) {
      location.hash = SOCIAL_PATH;
      return;
    }
    setThread(
      (t) =>
        t && {
          ...t,
          parents: t.parents.filter((p) => p.id !== gone),
          replies: t.replies.filter((p) => p.id !== gone),
          post: t.replies.some((p) => p.id === gone)
            ? { ...t.post, replies: Math.max(0, t.post.replies - 1) }
            : t.post,
        },
    );
  };

  if (error)
    return (
      <div className="feed-error" role="alert">
        <p>{error}</p>
        <a className="button button-small" href={to(SOCIAL_PATH)}>
          Back to Social
        </a>
      </div>
    );
  if (!thread)
    return (
      <div className="feed-loading" aria-label="Loading post">
        <Skeleton height={160} />
      </div>
    );

  return (
    <>
      {thread.parentMissing && <p className="post-missing">The post this replies to was deleted.</p>}
      {thread.parents.map((p) => (
        <PostCard
          key={p.id}
          post={p}
          face={faces.get(p.author.id)}
          myId={me.id}
          myRank={me.rank}
          onChange={change}
          onDelete={remove}
          threadLine
        />
      ))}
      <PostCard
        post={thread.post}
        face={faces.get(thread.post.author.id)}
        myId={me.id}
        myRank={me.rank}
        onChange={change}
        onDelete={remove}
        big
      />
      <Composer
        me={me}
        face={faces.get(me.id)}
        replyTo={thread.post.id}
        placeholder={`Reply to @${thread.post.author.username}`}
        onPosted={(post) =>
          setThread(
            (t) =>
              t && { ...t, post: { ...t.post, replies: t.post.replies + 1 }, replies: [...t.replies, post] },
          )
        }
      />
      {fresh > 0 && (
        <button className="feed-fresh" onClick={() => void reload()}>
          Show {fresh === 1 ? '1 new reply' : `${formatNumber(fresh)} new replies`}
        </button>
      )}
      {thread.replies.map((p) => (
        <PostCard
          key={p.id}
          post={p}
          face={faces.get(p.author.id)}
          myId={me.id}
          myRank={me.rank}
          onChange={change}
          onDelete={remove}
        />
      ))}
      {!thread.replies.length && <p className="feed-empty">No replies yet.</p>}
    </>
  );
}

/* ---------- Page ---------- */

function UserHeader({ user, face, myId }: { user: UserSummary; face?: string; myId: number }) {
  return (
    <div className="social-user">
      <Avatar src={face} name={user.displayName} size={64} />
      <div className="social-user-text">
        <h2>
          {user.displayName} <FloraBadge userId={user.id} size={18} />
        </h2>
        <span className="post-handle">@{user.name}</span>
      </div>
      {user.id !== myId && (
        <BlockButtons user={{ id: user.id, username: user.name, displayName: user.displayName }} />
      )}
      <a className="button button-quiet button-small" href={to(`/users/${user.id}/profile`)}>
        {user.id === myId ? 'Your profile' : 'View profile'}
      </a>
    </div>
  );
}

function UserPosts({ userId, me }: { userId: number; me: Me }) {
  const user = useAsync(async () => (await getUsers([userId]))[0] ?? null, [userId]);
  const faces = useHeadshots([userId]);
  useTitle(user.data ? `${user.data.displayName} on Social` : 'Social');
  const load = useCallback((before?: number | null) => getUserPosts(userId, before), [userId]);
  return (
    <>
      {user.data && <UserHeader user={user.data} face={faces.get(userId)} myId={me.id} />}
      <FeedList
        load={load}
        me={me}
        composer={userId === me.id}
        keepAuthor={userId}
        isRelevant={(id) => id === userId}
        empty={userId === me.id ? "You haven't posted yet." : "They haven't posted on Flora yet."}
      />
    </>
  );
}

/** The Social tab on a profile: that person's posts, replies and reposts. */
export function ProfileSocial({ userId, usesFlora }: { userId: number; usesFlora: unknown }) {
  const { session } = useFlora();
  const load = useCallback((before?: number | null) => getUserPosts(userId, before), [userId]);
  if (session === undefined || usesFlora === undefined) return <Skeleton height={120} />;
  if (!usesFlora) return <p className="tab-note">They don't use Flora, so they have no Social posts.</p>;
  if (!session)
    return (
      <SignInPanel title="Social posts">
        Sign in to Flora with Roblox to see their posts, and to post, reply and like.
      </SignInPanel>
    );
  const me = meFrom(session.user);
  return (
    <MeCtx.Provider value={me}>
      <div className="social social-embed">
        <FeedList
          load={load}
          me={me}
          keepAuthor={userId}
          composer={userId === me.id}
          isRelevant={(id) => id === userId}
          empty={userId === me.id ? "You haven't posted yet." : "They haven't posted yet."}
        />
      </div>
    </MeCtx.Provider>
  );
}

const FEEDS: { id: FeedKind; label: string }[] = [
  { id: 'everyone', label: 'For you' },
  { id: 'friends', label: 'Friends' },
];
const FEED_KEY = 'flora.socialFeed';

function Feeds({ me }: { me: Me }) {
  const [feed, setFeed] = useState<FeedKind>(() => {
    try {
      return localStorage.getItem(FEED_KEY) === 'friends' ? 'friends' : 'everyone';
    } catch {
      return 'everyone';
    }
  });
  const friends = useFriends();
  const friendIds = useMemo(() => new Set((friends.data ?? []).map((f) => f.id)), [friends.data]);
  const load = useCallback((before?: number | null) => getFeed(feed, before), [feed]);

  const pick = (id: FeedKind) => {
    setFeed(id);
    try {
      localStorage.setItem(FEED_KEY, id);
    } catch {
      // Not remembered; fine.
    }
  };

  return (
    <>
      <div className="tabs social-tabs" role="tablist" aria-label="Feeds">
        {FEEDS.map((f) => (
          <button
            key={f.id}
            role="tab"
            className="tab"
            aria-selected={feed === f.id}
            onClick={() => pick(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>
      <FeedList
        key={feed}
        load={load}
        me={me}
        composer
        isRelevant={(id) => feed === 'everyone' || friendIds.has(id)}
        empty={
          feed === 'friends'
            ? 'Nothing from your friends yet. Invite them to Flora, or check For you.'
            : 'No posts yet. Be the first.'
        }
      />
    </>
  );
}

/* ---------- Hashtags and Trending ---------- */

function TagPosts({ tag, me }: { tag: string; me: Me }) {
  useTitle(`#${tag} on Social`);
  const load = useCallback((before?: number | null) => getTagPosts(tag, before), [tag]);
  return (
    <FeedList
      load={load}
      me={me}
      composer={false}
      isRelevant={() => false}
      empty={`No posts with #${tag} yet.`}
    />
  );
}

/** Hashtags the most different people used in the last two days. Loaded once per visit. */
function TrendingPanel({ me }: { me: Me }) {
  const [tags, setTags] = useState<Trend[] | null>(null);
  const [failed, setFailed] = useState(false);
  const staff = isStaff(me.rank);
  useEffect(() => {
    getTrending().then(setTags, () => setFailed(true));
  }, []);

  const hide = async (tag: string) => {
    try {
      await hideTrend(tag);
      setTags((t) => t && t.filter((x) => x.tag !== tag));
    } catch {
      // Stays listed; staff can try again.
    }
  };

  return (
    <section className="trending" aria-labelledby="trending-title">
      <h2 id="trending-title">Trending</h2>
      {failed && <p className="muted small">Couldn't load Trending.</p>}
      {!tags && !failed && (
        <>
          <Skeleton height={36} />
          <Skeleton height={36} />
          <Skeleton height={36} />
        </>
      )}
      {tags && !tags.length && (
        <p className="muted small">Nothing yet. Hashtags trend once a few different people use them.</p>
      )}
      {tags && tags.length > 0 && (
        <ol className="trending-list">
          {tags.map((t, i) => (
            <li key={t.tag} className="trending-row">
              <a href={to(tagPath(t.tag))}>
                <span className="trending-rank">{i + 1}</span>
                <span className="trending-text">
                  <span className="trending-tag">#{t.tag}</span>
                  <span className="muted small">
                    {formatNumber(t.posts)} {t.posts === 1 ? 'post' : 'posts'} · {formatNumber(t.people)}{' '}
                    people
                  </span>
                </span>
              </a>
              {staff && (
                <button
                  className="post-action"
                  onClick={() => void hide(t.tag)}
                  aria-label={`Take #${t.tag} out of Trending`}
                  title="Take out of Trending (staff)"
                >
                  <Icon name="close" size={15} />
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      <nav className="social-links" aria-label="Social">
        <a href={to(RULES_PATH)}>Rules</a>
        <a href={to(MUTED_PATH)}>Muted and blocked</a>
        {staff && <a href={to(STAFF_PATH)}>Staff: reports and words</a>}
      </nav>
    </section>
  );
}

/* ---------- Notifications ---------- */

function NotificationsPage({ me }: { me: Me }) {
  useTitle('Notifications');
  const { clear } = useSocialWatch();
  const { onNotify } = useFlora();
  const [items, setItems] = useState<FloraNotification[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const page = await getNotifications();
      setItems(page.items);
      setNext(page.next);
      clear();
    } catch (err) {
      setError(errorText(err));
    }
  }, [clear]);

  useEffect(() => void load(), [load]);
  useEffect(() => onNotify(() => void load()), [onNotify, load]);

  const more = async () => {
    if (!next) return;
    try {
      const page = await getNotifications(next);
      setItems((prev) => [...(prev ?? []), ...page.items]);
      setNext(page.next);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const faces = useHeadshots([me.id, ...(items ?? []).map((n) => n.actor.id)]);

  if (error)
    return (
      <div className="feed-error" role="alert">
        <p>{error}</p>
      </div>
    );
  if (!items)
    return (
      <div className="feed-loading" aria-label="Loading notifications">
        <Skeleton height={72} />
        <Skeleton height={72} />
      </div>
    );
  if (!items.length)
    return (
      <p className="feed-empty">
        When someone @mentions you, or replies to or quotes one of your posts, it shows here.
      </p>
    );

  return (
    <>
      <ul className="notifications">
        {items.map((n) => (
          <li key={n.id} className={`notification${n.seen ? '' : ' is-new'}`}>
            <a className="notification-main" href={to(postPath(n.postId))}>
              <span className="notification-icon" aria-hidden="true">
                <Icon name={n.kind === 'reply' ? 'reply' : n.kind === 'quote' ? 'quote' : 'bell'} size={18} />
              </span>
              <Avatar src={faces.get(n.actor.id)} name={n.actor.displayName} size={36} />
              <span className="notification-text">
                <span>
                  <strong>{n.actor.displayName}</strong>{' '}
                  {n.kind === 'reply'
                    ? 'replied to your post'
                    : n.kind === 'quote'
                      ? 'quoted your post'
                      : 'mentioned you'}
                  <span className="muted"> · {shortAgo(n.at)}</span>
                </span>
                {n.text ? (
                  <span className="notification-post">{n.text}</span>
                ) : (
                  <span className="muted small">This post is covered while staff look at reports.</span>
                )}
              </span>
            </a>
          </li>
        ))}
      </ul>
      {next && (
        <button className="feed-fresh" onClick={() => void more()}>
          Show older
        </button>
      )}
    </>
  );
}

/* ---------- Staff ---------- */

const REASON_LABEL = Object.fromEntries(REPORT_REASONS.map((r) => [r.id, r.label])) as Record<
  ReportReason,
  string
>;

function ReportRow({ group, me, onDone }: { group: ReportGroup; me: Me; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const counts = new Map<string, number>();
  for (const r of group.reasons) counts.set(r, (counts.get(r) ?? 0) + 1);
  const canAct = group.author.id !== me.id && (outranks(me.rank, group.author.rank) || !group.live);

  const act = async (action: 'dismiss' | 'remove') => {
    setBusy(true);
    setError(null);
    try {
      await resolveReports(group.postId, action);
      onDone();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <li className="report-row">
      <div className="report-row-head">
        <a href={to(profilePath(group.author.id, 'social'))}>
          <strong>{group.author.displayName}</strong>{' '}
          <span className="post-handle">@{group.author.username}</span>
        </a>
        <span className="muted small">
          {formatNumber(group.reports)} {group.reports === 1 ? 'report' : 'reports'} · first{' '}
          {shortAgo(group.firstAt)}
          {group.hidden ? ' · covered' : ''}
          {!group.live ? ' · already deleted' : ''}
        </span>
      </div>
      <p className="report-row-text">
        {group.text || <span className="muted">(No text: attachments only)</span>}
      </p>
      <ul className="report-row-reasons">
        {[...counts].map(([r, n]) => (
          <li key={r}>
            {REASON_LABEL[r as ReportReason] ?? r}
            {n > 1 ? ` ×${n}` : ''}
          </li>
        ))}
      </ul>
      {group.notes.length > 0 && (
        <details className="report-row-notes">
          <summary>
            {group.notes.length} {group.notes.length === 1 ? 'note' : 'notes'} from reporters
          </summary>
          <ul>
            {group.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </details>
      )}
      {error && (
        <p className="setting-error" role="alert">
          {error}
        </p>
      )}
      <div className="report-row-actions">
        {group.live && (
          <a className="button button-quiet button-small" href={to(postPath(group.postId))}>
            Open post
          </a>
        )}
        {canAct ? (
          <>
            <button className="button button-small" disabled={busy} onClick={() => void act('dismiss')}>
              {group.live ? "It's fine" : 'Close'}
            </button>
            {group.live && (
              <button
                className="button button-danger button-small"
                disabled={busy}
                onClick={() => void act('remove')}
              >
                Remove post
              </button>
            )}
          </>
        ) : (
          <span className="muted small">Ranked at or above you: someone higher handles this one.</span>
        )}
      </div>
    </li>
  );
}

function BlockedWords() {
  const [words, setWords] = useState<string[] | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getBlockedWords().then(setWords, (err) => setError(errorText(err)));
  }, []);

  const save = async (add: string[], remove: string[]) => {
    setBusy(true);
    setError(null);
    try {
      setWords(await editBlockedWords(add, remove));
      setDraft('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const adding = draft
    .split(/[,\n]/)
    .map((w) => w.trim())
    .filter(Boolean);

  return (
    <section className="staff-section" aria-labelledby="words-title">
      <h2 id="words-title">Blocked words</h2>
      <p className="muted small">
        Posts with these can't be sent. Matching ignores case, spacing, dots and look-alike letters (like 0
        for o), and repeated letters. Short words only match as whole words, so "ass" won't block "class".
      </p>
      <div className="attach-link-row">
        <input
          className="field"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && adding.length && void save(adding, [])}
          placeholder="Add words, separated by commas"
          aria-label="Words to block"
        />
        <button
          className="button button-small"
          disabled={!adding.length || busy}
          onClick={() => void save(adding, [])}
        >
          Add
        </button>
      </div>
      {error && (
        <p className="setting-error" role="alert">
          {error}
        </p>
      )}
      {words && !words.length && <p className="muted small">No words blocked yet.</p>}
      {words && words.length > 0 && (
        <ul className="word-list">
          {words.map((w) => (
            <li key={w} className="word-chip">
              <span>{w}</span>
              <button
                className="attach-remove"
                disabled={busy}
                onClick={() => void save([], [w])}
                aria-label={`Unblock ${w}`}
                title="Unblock"
              >
                <Icon name="close" size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function StaffPage({ me }: { me: Me }) {
  useTitle('Social staff');
  const [groups, setGroups] = useState<ReportGroup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    getReports().then(setGroups, (err) => setError(errorText(err)));
  }, []);
  useEffect(load, [load]);

  if (!isStaff(me.rank)) return <p className="feed-empty">Only Flora staff can see this page.</p>;
  const canEditWords = me.rank === 'owner' || me.rank === 'admin';

  return (
    <div className="social-page">
      <section className="staff-section" aria-labelledby="reports-title">
        <h2 id="reports-title">Reports</h2>
        <p className="muted small">
          Most reported first. "It's fine" uncovers the post and stops reports from covering it again.
          Removing deletes it and is logged.
        </p>
        {error && (
          <p className="setting-error" role="alert">
            {error}
          </p>
        )}
        {!groups && !error && <Skeleton height={120} />}
        {groups && !groups.length && <p className="feed-empty">No open reports. Nice.</p>}
        {groups && groups.length > 0 && (
          <ul className="report-rows">
            {groups.map((g) => (
              <ReportRow
                key={g.postId}
                group={g}
                me={me}
                onDone={() => setGroups((l) => l && l.filter((x) => x.postId !== g.postId))}
              />
            ))}
          </ul>
        )}
      </section>
      {canEditWords && <BlockedWords />}
    </div>
  );
}

/* ---------- Page ---------- */

const TITLES: Record<SocialView['page'], string> = {
  feed: 'Social',
  post: 'Post',
  user: 'Social',
  tag: 'Social',
  notifications: 'Notifications',
  rules: 'Rules',
  staff: 'Staff',
  quotes: 'Quotes',
  search: 'Search',
  muted: 'Muted and blocked',
};

export function Social({ view }: { view: SocialView }) {
  // The other views name themselves.
  useTitle(view.page === 'feed' ? 'Social' : undefined);
  const { session } = useFlora();

  if (session === undefined)
    return (
      <div className="social">
        <Skeleton height={120} />
      </div>
    );
  if (!session)
    return (
      <div className="social">
        {view.page === 'rules' ? (
          <RulesPage />
        ) : (
          <SignInPanel title="Social">
            See what people on Flora are up to, post your own updates, and reply, repost and like. Sign in to
            Flora with your Roblox account to join in.
          </SignInPanel>
        )}
      </div>
    );

  const me = meFrom(session.user);
  const sub = view.page !== 'feed';
  return (
    <MeCtx.Provider value={me}>
      <div className="social-layout">
        <div className="social">
          <header className="social-head">
            {sub && (
              <button className="social-back" onClick={() => history.back()} aria-label="Back">
                <Icon name="back" size={20} />
              </button>
            )}
            <h1>{view.page === 'tag' ? `#${view.tag}` : TITLES[view.page]}</h1>
            {view.page !== 'search' && (
              <nav className="social-head-links" aria-label="Social">
                <a className="social-head-link" href={to(socialSearchPath())} title="Search posts">
                  <Icon name="search" size={18} />
                  <span>Search</span>
                </a>
                {view.page !== 'notifications' && (
                  <a className="social-head-link" href={to(NOTIFICATIONS_PATH)} title="Notifications">
                    <Icon name="bell" size={18} />
                    <span>Notifications</span>
                  </a>
                )}
                {isStaff(me.rank) && view.page !== 'staff' && (
                  <a className="social-head-link" href={to(STAFF_PATH)} title="Reports and blocked words">
                    <Icon name="shield" size={18} />
                    <span>Staff</span>
                  </a>
                )}
              </nav>
            )}
          </header>
          {view.page === 'post' ? (
            <ThreadView key={view.id} id={view.id} me={me} />
          ) : view.page === 'quotes' ? (
            <QuotesPage key={view.id} id={view.id} me={me} />
          ) : view.page === 'search' ? (
            <SearchPage key={view.q} q={view.q} me={me} />
          ) : view.page === 'muted' ? (
            <MutedPage />
          ) : view.page === 'user' ? (
            <UserPosts key={view.id} userId={view.id} me={me} />
          ) : view.page === 'tag' ? (
            <TagPosts key={view.tag} tag={view.tag} me={me} />
          ) : view.page === 'notifications' ? (
            <NotificationsPage me={me} />
          ) : view.page === 'rules' ? (
            <RulesPage />
          ) : view.page === 'staff' ? (
            <StaffPage me={me} />
          ) : (
            <Feeds me={me} />
          )}
        </div>
        <aside className="social-aside">
          {view.page !== 'search' && <SearchField />}
          <TrendingPanel me={me} />
        </aside>
      </div>
    </MeCtx.Provider>
  );
}

/* ---------- Search ---------- */

/** A search box that opens the search page (or a hashtag's page for "#tag"). */
function SearchField({ initial = '', autoFocus = false }: { initial?: string; autoFocus?: boolean }) {
  const [q, setQ] = useState(initial);
  useEffect(() => setQ(initial), [initial]);
  const go = (e: FormEvent) => {
    e.preventDefault();
    const t = q.trim();
    if (!t) return;
    const tag = t.match(/^#([\p{L}\p{N}_]{2,30})$/u);
    location.hash = tag ? tagPath(tag[1]) : socialSearchPath(t);
  };
  return (
    <form className="social-search" role="search" onSubmit={go}>
      <Icon name="search" size={17} />
      <input
        className="social-search-input"
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search posts and people"
        aria-label="Search Social"
        maxLength={200}
        autoFocus={autoFocus}
      />
    </form>
  );
}

function SearchPage({ q, me }: { q: string; me: Me }) {
  useTitle(q ? `${q} · Search` : 'Search');
  const [people, setPeople] = useState<PostAuthor[]>([]);
  const load = useCallback(
    async (before?: number | null) => {
      const page = await searchPosts(q, before);
      if (!before) setPeople(page.people ?? []);
      return page;
    },
    [q],
  );
  const faces = useHeadshots(people.map((p) => p.id));
  return (
    <>
      <div className="social-search-bar">
        <SearchField initial={q} autoFocus={!q} />
      </div>
      {!q ? (
        <p className="feed-empty">
          Search for words in posts, or for people by name. Words match from the start, so "flor" finds
          "Flora". Start with # to go to a hashtag.
        </p>
      ) : (
        <>
          {people.length > 0 && (
            <section className="search-people" aria-label="People">
              {people.map((p) => (
                <a key={p.id} className="search-person" href={to(socialUserPath(p.id))}>
                  <Avatar src={faces.get(p.id)} name={p.displayName} size={40} />
                  <span className="search-person-text">
                    <span className="post-name">
                      {p.displayName} <FloraBadge userId={p.id} size={13} rank={p.rank} showUsers />
                    </span>
                    <span className="post-handle">@{p.username}</span>
                  </span>
                </a>
              ))}
            </section>
          )}
          <FeedList
            load={load}
            me={me}
            composer={false}
            isRelevant={() => false}
            empty={`No posts match "${q}".`}
          />
        </>
      )}
    </>
  );
}

/* ---------- Quotes ---------- */

function QuotesPage({ id, me }: { id: number; me: Me }) {
  useTitle('Quotes');
  const load = useCallback((before?: number | null) => getQuotes(id, before), [id]);
  return (
    <>
      <a className="social-crumb" href={to(postPath(id))}>
        Back to the post
      </a>
      <FeedList
        load={load}
        me={me}
        composer={false}
        isRelevant={() => false}
        empty="Nobody has quoted this yet."
      />
    </>
  );
}

/* ---------- Muting and blocking ---------- */

/** Mute and Block buttons, for a person's Social page. */
function BlockButtons({
  user,
}: {
  user: PostAuthor | { id: number; username: string; displayName: string };
}) {
  const blocks = useBlocks(true);
  const kind = blockOf(blocks, user.id);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (next: BlockKind | null) => {
    setBusy(true);
    setError(null);
    try {
      await changeBlock(user, next);
      setAsking(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  if (asking)
    return (
      <span className="block-ask">
        Block @{user.username}?
        <button className="button button-danger button-xs" disabled={busy} onClick={() => void run('block')}>
          Block
        </button>
        <button className="button button-quiet button-xs" onClick={() => setAsking(false)}>
          Cancel
        </button>
      </span>
    );
  return (
    <span className="block-buttons">
      <button
        className="button button-quiet button-small"
        disabled={busy || kind === 'block'}
        onClick={() => void run(kind === 'mute' ? null : 'mute')}
      >
        {kind === 'mute' ? 'Unmute' : 'Mute'}
      </button>
      <button
        className="button button-quiet button-small"
        disabled={busy}
        onClick={() => (kind === 'block' ? void run(null) : setAsking(true))}
      >
        {kind === 'block' ? 'Unblock' : 'Block'}
      </button>
      {error && <span className="post-error">{error}</span>}
    </span>
  );
}

function MutedPage() {
  useTitle('Muted and blocked');
  const blocks = useBlocks(true);
  const faces = useHeadshots((blocks ?? []).map((b) => b.user.id));
  const [error, setError] = useState<string | null>(null);
  const undo = async (b: NonNullable<typeof blocks>[number]) => {
    try {
      await changeBlock(
        { id: b.user.id, username: b.user.username ?? '', displayName: b.user.displayName ?? '' },
        null,
      );
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <div className="social-page">
      <p className="muted small">
        Muted people's posts and notifications are hidden from you; they aren't told. Blocking also hides your
        posts from them, and stops either of you replying to, quoting, liking or reposting the other.
      </p>
      {error && (
        <p className="setting-error" role="alert">
          {error}
        </p>
      )}
      {!blocks && <Skeleton height={64} />}
      {blocks && !blocks.length && <p className="feed-empty">You haven't muted or blocked anyone.</p>}
      {blocks && blocks.length > 0 && (
        <ul className="blocked-list">
          {blocks.map((b) => (
            <li key={b.user.id} className="blocked-row">
              <a className="blocked-person" href={to(socialUserPath(b.user.id))}>
                <Avatar src={faces.get(b.user.id)} name={b.user.displayName ?? '?'} size={40} />
                <span className="search-person-text">
                  <span className="post-name">{b.user.displayName ?? 'Deleted account'}</span>
                  <span className="post-handle">
                    {b.user.username ? `@${b.user.username}` : ''} ·{' '}
                    {b.kind === 'block' ? 'Blocked' : 'Muted'}
                  </span>
                </span>
              </a>
              <button className="button button-quiet button-small" onClick={() => void undo(b)}>
                {b.kind === 'block' ? 'Unblock' : 'Unmute'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
