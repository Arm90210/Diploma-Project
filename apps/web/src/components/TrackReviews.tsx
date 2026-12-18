import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, type User } from '../lib/api';
import { personHref, timeAgo } from '../lib/social';
import { Icon } from './Icon';

// Step 3.4: ratings and reviews on a track page. One review per person and track, private
// unless its author makes it public. The average counts public ratings only.
type MyReview = { rating: number; body: string; isPublic: boolean; createdAt: string; updatedAt: string };
type PublicReview = { author: { username: string; displayName: string }; rating: number; body: string; createdAt: string; mine: boolean };
type TrackReviewsData = { summary: { count: number; average: number | null; distribution: number[] }; mine: MyReview | null; reviews: PublicReview[] };
const MAX = 1000;

export const Stars = ({ rating, size = 15 }: { rating: number; size?: number }) =>
  <span className="stars" role="img" aria-label={`${rating} out of 5 stars`} style={{ fontSize: size }}>
    {[1, 2, 3, 4, 5].map(value => <span key={value} aria-hidden="true" className={value <= Math.round(rating) ? 'on' : ''}>★</span>)}
  </span>;

export function TrackReviews({ trackId, user, signIn, notify }: { trackId: string; user: User | null; signIn: () => void; notify: (message: string) => void }) {
  const [data, setData] = useState<TrackReviewsData | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState(false);
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    api<TrackReviewsData>(`/reviews/tracks/${trackId}`)
      .then(result => { if (!cancelled) { setData(result); setEditing(false); } })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [trackId, user?.id, version]);

  const startEditing = () => {
    setRating(data?.mine?.rating ?? 0); setBody(data?.mine?.body ?? ''); setIsPublic(data?.mine?.isPublic ?? false); setEditing(true);
  };
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!rating) { notify('Choose a rating from 1 to 5 stars.'); return; }
    setSaving(true);
    try { await api(`/reviews/tracks/${trackId}`, 'PUT', { rating, body, isPublic }); notify(isPublic ? 'Your review is public.' : 'Saved. Only you can see this review.'); setVersion(value => value + 1); }
    catch (error) { notify(error instanceof ApiError && error.status !== 0 && error.status < 500 ? error.message : 'Couldn’t save your review. Please try again.'); }
    finally { setSaving(false); }
  }
  async function remove() {
    if (!window.confirm('Delete your rating and review for this track?')) return;
    try { await api(`/reviews/tracks/${trackId}`, 'DELETE'); notify('Your review is deleted.'); setVersion(value => value + 1); }
    catch { notify('Couldn’t delete your review. Please try again.'); }
  }

  if (failed) return <section className="panel reviews"><h2>Ratings and reviews</h2><p className="muted small" role="alert">Reviews are unavailable right now.</p><button className="text-button" onClick={() => setVersion(value => value + 1)}>Try again</button></section>;
  if (!data) return <section className="panel reviews"><h2>Ratings and reviews</h2><p className="muted small" role="status">Loading reviews…</p></section>;
  const { summary, mine, reviews } = data;
  const top = Math.max(1, ...summary.distribution);
  return <section className="panel reviews" aria-labelledby="reviews-heading">
    <div className="reviews-head">
      <div>
        <p className="eyebrow">WHAT LISTENERS THINK</p>
        <h2 id="reviews-heading">Ratings and reviews</h2>
        {summary.average === null
          ? <p className="muted small">No public ratings yet.</p>
          : <div className="rating-summary"><strong>{summary.average.toFixed(1)}</strong><div><Stars rating={summary.average} size={17} /><small>{summary.count} public {summary.count === 1 ? 'rating' : 'ratings'}</small></div></div>}
      </div>
      {summary.count > 0 && <ol className="rating-bars" aria-label="Public ratings by stars">
        {[5, 4, 3, 2, 1].map(stars => <li key={stars}><span>{stars}★</span><i><b style={{ width: `${(summary.distribution[stars - 1]! / top) * 100}%` }} /></i><span>{summary.distribution[stars - 1]}</span></li>)}
      </ol>}
    </div>

    {!user ? <p className="muted small">Ratings count only when they are public. <button className="text-button" onClick={signIn}>Sign in to rate this track</button></p>
      : editing ? <form className="review-form" onSubmit={save}>
        <fieldset className="star-input"><legend>Your rating</legend>
          {[1, 2, 3, 4, 5].map(value => <label key={value} className={value <= rating ? 'on' : ''}>
            <input type="radio" name="rating" value={value} checked={rating === value} onChange={() => setRating(value)} /><span aria-hidden="true">★</span><span className="sr-only">{value} {value === 1 ? 'star' : 'stars'}</span>
          </label>)}
        </fieldset>
        <label className="review-text"><span>Your review <small>(optional)</small></span>
          <textarea value={body} maxLength={MAX} rows={4} placeholder="What stayed with you?" onChange={event => setBody(event.target.value)} />
          <small className="muted">{[...body].length} / {MAX}</small>
        </label>
        <label className="switch-row"><input type="checkbox" role="switch" checked={isPublic} onChange={event => setIsPublic(event.target.checked)} />
          <span><strong>Public review</strong><small>{isPublic ? 'Shown on this track with your display name, counted in the average, and shown to your followers.' : 'Only you can see it. It isn’t counted in the average.'}</small></span></label>
        <div className="review-actions">
          <button className="primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
          <button type="button" className="text-button" onClick={() => setEditing(false)}>Cancel</button>
        </div>
      </form>
      : mine ? <div className="my-review">
        <div><p className="eyebrow">{mine.isPublic ? 'YOUR PUBLIC REVIEW' : 'YOUR PRIVATE REVIEW · ONLY YOU CAN SEE IT'}</p><Stars rating={mine.rating} />{mine.body && <p>{mine.body}</p>}</div>
        <div className="review-actions"><button className="secondary" onClick={startEditing}>Edit</button><button className="text-button" onClick={() => void remove()}>Delete<Icon name="close" size={13} /></button></div>
      </div>
      : <button className="secondary" onClick={startEditing}><Icon name="plus" size={16} />Rate this track</button>}

    {reviews.length > 0 && <ul className="review-list">
      {reviews.map(review => <li key={review.author.username}>
        <div className="review-meta"><a href={personHref(review.author.username)}><strong>{review.author.displayName}</strong></a>{review.mine && <span className="tag">You</span>}<Stars rating={review.rating} /><small>{timeAgo(review.createdAt)}</small></div>
        {review.body && <p>{review.body}</p>}
      </li>)}
    </ul>}
  </section>;
}
